import type { CalibrationZone, Rect } from '../domain/types';
import type { TrackedHand } from './continuity';
import type { Point } from './geometry';
import { DISPLAY_ASPECT, mapCameraToDisplay, zoneDistance } from './mapping';
import { MIN_TRACKING_QUALITY } from './quality';

export const EXIT_RADIUS_FACTOR = 1.15;

export type ZoneStatus = 'empty' | 'occupied' | 'grace';

export interface ZoneState {
	id: string;
	x: number;
	y: number;
	radius: number;
	status: ZoneStatus;
	occupied: boolean;
	inGrace: boolean;
	handId?: string;
	handPosition?: Point;
	distance?: number;
}

export interface ZoneSnapshot {
	zones: ZoneState[];
	allRequiredValid: boolean;
	anyGrace: boolean;
	validHandCount: number;
	/** Only occupied bindings are listed: trackerId -> zoneId. */
	handAssignments: Record<string, string>;
	/** Bindings released because tracking loss exceeded the grace period. */
	lostTrackerIds: string[];
}

export interface ZoneEngineConfig {
	interactionRect: Rect;
	zones: CalibrationZone[];
	graceMs: number;
	/** A hand is stale when now - lastSeenAt exceeds this value (2x inference interval). */
	staleAfterMs: number;
	minPalmSize: number;
	now: number;
	aspect?: number;
	minTrackingQuality?: number;
}

interface Binding {
	trackerId: string;
	lastSeenAt: number;
	lastPosition?: Point;
	status: 'occupied' | 'grace';
	distance?: number;
}

interface MappedHand {
	hand: TrackedHand;
	mapped: Point;
	fresh: boolean;
	inRect: boolean;
	eligible: boolean;
}

/**
 * One-to-one hand-to-zone assignment with enter/exit hysteresis and tracking-loss grace.
 * A bound hand cannot jump to another zone before leaving its exit radius.
 */
export class ZoneAssignmentEngine {
	private bindings = new Map<string, Binding>();

	reset(): void {
		this.bindings.clear();
	}

	update(hands: TrackedHand[], cfg: ZoneEngineConfig): ZoneSnapshot {
		const aspect = cfg.aspect ?? DISPLAY_ASPECT;
		const minQuality = cfg.minTrackingQuality ?? MIN_TRACKING_QUALITY;
		const zoneById = new Map(cfg.zones.map((zone) => [zone.id, zone]));
		const lostTrackerIds: string[] = [];

		for (const zoneId of this.bindings.keys()) {
			if (!zoneById.has(zoneId)) this.bindings.delete(zoneId);
		}

		const mappedHands: MappedHand[] = hands.map((hand) => {
			const mapped = mapCameraToDisplay(hand.palmCenter, cfg.interactionRect);
			const fresh = cfg.now - hand.lastSeenAt <= cfg.staleAfterMs;
			const r = cfg.interactionRect;
			const inRect =
				hand.palmCenter.x >= r.x &&
				hand.palmCenter.x <= r.x + r.w &&
				hand.palmCenter.y >= r.y &&
				hand.palmCenter.y <= r.y + r.h;
			const eligible =
				fresh &&
				hand.openPalm &&
				hand.palmSize >= cfg.minPalmSize &&
				hand.trackingQuality >= minQuality &&
				inRect;
			return { hand, mapped, fresh, inRect, eligible };
		});
		const mappedById = new Map(mappedHands.map((item) => [item.hand.trackerId, item]));

		// 1. Update existing bindings: keep incumbents within exit radius, handle grace.
		for (const [zoneId, binding] of [...this.bindings]) {
			const zone = zoneById.get(zoneId);
			if (!zone) continue;
			const item = mappedById.get(binding.trackerId);
			if (!item?.fresh) {
				const lastSeen = item
					? Math.max(binding.lastSeenAt, item.hand.lastSeenAt)
					: binding.lastSeenAt;
				binding.lastSeenAt = lastSeen;
				if (item) binding.lastPosition = item.mapped;
				const missingFor = cfg.now - lastSeen;
				if (missingFor <= cfg.graceMs) {
					binding.status = 'grace';
				} else {
					lostTrackerIds.push(binding.trackerId);
					this.bindings.delete(zoneId);
				}
				continue;
			}

			binding.lastSeenAt = item.hand.lastSeenAt;
			binding.lastPosition = item.mapped;
			const dist = zoneDistance(item.mapped, zone, aspect);
			binding.distance = dist;
			if (dist > zone.radius * EXIT_RADIUS_FACTOR || !item.eligible) {
				// Left the exit radius or gesture became invalid: release immediately.
				this.bindings.delete(zoneId);
				continue;
			}
			binding.status = 'occupied';
		}

		// 2. Bind currently unbound eligible hands to unbound zones within the enter radius.
		const boundTrackers = new Set<string>();
		for (const binding of this.bindings.values()) boundTrackers.add(binding.trackerId);
		const boundZones = new Set(this.bindings.keys());

		const candidatePairs: { trackerId: string; zoneId: string; distance: number }[] = [];
		for (const item of mappedHands) {
			if (!item.eligible || boundTrackers.has(item.hand.trackerId)) continue;
			for (const zone of cfg.zones) {
				if (boundZones.has(zone.id)) continue;
				const dist = zoneDistance(item.mapped, zone, aspect);
				if (dist <= zone.radius) {
					candidatePairs.push({ trackerId: item.hand.trackerId, zoneId: zone.id, distance: dist });
				}
			}
		}
		candidatePairs.sort(
			(a, b) =>
				a.distance - b.distance ||
				a.zoneId.localeCompare(b.zoneId) ||
				a.trackerId.localeCompare(b.trackerId)
		);
		for (const pair of candidatePairs) {
			if (boundTrackers.has(pair.trackerId) || boundZones.has(pair.zoneId)) continue;
			const item = mappedById.get(pair.trackerId);
			if (!item) continue;
			this.bindings.set(pair.zoneId, {
				trackerId: pair.trackerId,
				lastSeenAt: item.hand.lastSeenAt,
				lastPosition: item.mapped,
				status: 'occupied',
				distance: pair.distance
			});
			boundTrackers.add(pair.trackerId);
			boundZones.add(pair.zoneId);
		}

		// 3. Build snapshot in configured zone order.
		const handAssignments: Record<string, string> = {};
		let validHandCount = 0;
		const zones: ZoneState[] = cfg.zones.map((zone) => {
			const binding = this.bindings.get(zone.id);
			if (!binding) {
				return {
					id: zone.id,
					x: zone.x,
					y: zone.y,
					radius: zone.radius,
					status: 'empty',
					occupied: false,
					inGrace: false
				};
			}
			const item = mappedById.get(binding.trackerId);
			const position = item?.fresh ? item.mapped : binding.lastPosition;
			const occupied = binding.status === 'occupied';
			if (occupied) {
				validHandCount += 1;
				handAssignments[binding.trackerId] = zone.id;
			}
			return {
				id: zone.id,
				x: zone.x,
				y: zone.y,
				radius: zone.radius,
				status: binding.status,
				occupied,
				inGrace: binding.status === 'grace',
				handId: binding.trackerId,
				handPosition: position,
				distance: binding.distance
			};
		});

		const allRequiredValid = zones.length > 0 && zones.every((zone) => zone.occupied);
		const anyGrace = zones.some((zone) => zone.inGrace);

		return {
			zones,
			allRequiredValid,
			anyGrace,
			validHandCount,
			handAssignments,
			lostTrackerIds
		};
	}
}
