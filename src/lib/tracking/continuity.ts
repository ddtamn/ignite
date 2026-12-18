import type { Point } from './geometry';
import type { PalmAnalysis } from './gesture';
import { OneEuroFilter, oneEuroParams } from './one-euro';
import { computeTrackingQuality } from './quality';
import { OpenPalmStabilizer } from './stability';
import type { NormalizedLandmark, RawDetectedHand } from './types';

export interface EvaluatedHand {
	raw: RawDetectedHand;
	landmarks: NormalizedLandmark[];
	analysis: PalmAnalysis;
	aspect: number;
}

export interface TrackedHand {
	trackerId: string;
	/** 21 landmarks in processed camera coordinates. */
	landmarks: NormalizedLandmark[];
	/** Smoothed palm center in processed camera coordinates. */
	palmCenter: Point;
	/** Smoothed palm size in frame-height units. */
	palmSize: number;
	fingersExtended: [boolean, boolean, boolean, boolean, boolean];
	openPalm: boolean;
	openPalmGeometry: boolean;
	gestureStableMs: number;
	trackingQuality: number;
	handednessLabel?: string;
	/** Handedness label confidence only; never a detection/tracking confidence. */
	handednessScore: number;
	lastSeenAt: number;
	rejectReasons: string[];
}

interface TrackerState {
	id: string;
	lastCorrectedCenter: Point;
	lastSeenAt: number;
	fx: OneEuroFilter;
	fy: OneEuroFilter;
	fSize: OneEuroFilter;
	stabilizer: OpenPalmStabilizer;
	/** Last handedness label, used only as a small matching tie-breaker. */
	rawLabel?: string;
}

export const CONTINUITY_GATE = 0.12;
const HANDEDNESS_TIE_BREAK = 0.01;
export const DEFAULT_TRACKER_TIMEOUT_MS = 300;

/**
 * Assigns stable tracker IDs by nearest-neighbor matching of aspect-corrected palm centers.
 * Handedness affects cost only as a small tie-breaker; it never defines identity.
 */
export class HandTracker {
	private nextId = 1;
	private trackers = new Map<string, TrackerState>();
	private lastParams = oneEuroParams(0.5);

	reset(): void {
		this.trackers.clear();
		this.nextId = 1;
	}

	private makeTracker(hand: EvaluatedHand, timestampMs: number): TrackerState {
		const id = `hand-${this.nextId++}`;
		return {
			id,
			lastCorrectedCenter: {
				x: hand.analysis.palmCenter.x * hand.aspect,
				y: hand.analysis.palmCenter.y
			},
			lastSeenAt: timestampMs,
			fx: new OneEuroFilter(this.lastParams),
			fy: new OneEuroFilter(this.lastParams),
			fSize: new OneEuroFilter(this.lastParams),
			stabilizer: new OpenPalmStabilizer()
		};
	}

	update(
		hands: EvaluatedHand[],
		timestampMs: number,
		smoothing: number,
		trackerTimeoutMs = DEFAULT_TRACKER_TIMEOUT_MS
	): TrackedHand[] {
		this.lastParams = oneEuroParams(smoothing);
		const states = [...this.trackers.values()];
		const pairs: { stateIndex: number; handIndex: number; cost: number }[] = [];
		for (let si = 0; si < states.length; si++) {
			const state = states[si];
			for (let hi = 0; hi < hands.length; hi++) {
				const hand = hands[hi];
				const dx = hand.analysis.palmCenter.x * hand.aspect - state.lastCorrectedCenter.x;
				const dy = hand.analysis.palmCenter.y - state.lastCorrectedCenter.y;
				const dist = Math.hypot(dx, dy);
				if (dist > CONTINUITY_GATE) continue;
				const sameLabel =
					state.rawLabel !== undefined &&
					hand.raw.handednessLabel !== undefined &&
					state.rawLabel === hand.raw.handednessLabel;
				pairs.push({
					stateIndex: si,
					handIndex: hi,
					cost: dist - (sameLabel ? HANDEDNESS_TIE_BREAK : 0)
				});
			}
		}
		pairs.sort(
			(a, b) => a.cost - b.cost || a.stateIndex - b.stateIndex || a.handIndex - b.handIndex
		);

		const matchedStates = new Set<number>();
		const matchedHands = new Set<number>();
		const assignments: { state: TrackerState; hand: EvaluatedHand }[] = [];
		for (const pair of pairs) {
			if (matchedStates.has(pair.stateIndex) || matchedHands.has(pair.handIndex)) continue;
			matchedStates.add(pair.stateIndex);
			matchedHands.add(pair.handIndex);
			assignments.push({ state: states[pair.stateIndex], hand: hands[pair.handIndex] });
		}

		for (let hi = 0; hi < hands.length; hi++) {
			if (matchedHands.has(hi)) continue;
			const hand = hands[hi];
			const state = this.makeTracker(hand, timestampMs);
			this.trackers.set(state.id, state);
			assignments.push({ state, hand });
		}

		// Handedness label is stored on the state only for tie-breaking.
		for (const { state, hand } of assignments) {
			state.rawLabel = hand.raw.handednessLabel;
		}

		const results: TrackedHand[] = [];
		for (const { state, hand } of assignments) {
			state.lastCorrectedCenter = {
				x: hand.analysis.palmCenter.x * hand.aspect,
				y: hand.analysis.palmCenter.y
			};
			state.lastSeenAt = timestampMs;

			state.fx.setParams(this.lastParams);
			state.fy.setParams(this.lastParams);
			state.fSize.setParams(this.lastParams);
			const smoothX = state.fx.filter(hand.analysis.palmCenter.x, timestampMs);
			const smoothY = state.fy.filter(hand.analysis.palmCenter.y, timestampMs);
			const smoothSize = state.fSize.filter(hand.analysis.palmSize, timestampMs);

			const stability = state.stabilizer.update(hand.analysis.openPalmGeometry, timestampMs);
			const trackingQuality = computeTrackingQuality({
				landmarks: hand.landmarks,
				fingersExtended: hand.analysis.fingersExtended,
				gestureStableMs: stability.gestureStableMs,
				handednessScore: hand.raw.handednessScore
			});

			results.push({
				trackerId: state.id,
				landmarks: hand.landmarks,
				palmCenter: { x: smoothX, y: smoothY },
				palmSize: smoothSize,
				fingersExtended: hand.analysis.fingersExtended,
				openPalm: stability.openPalm,
				openPalmGeometry: hand.analysis.openPalmGeometry,
				gestureStableMs: stability.gestureStableMs,
				trackingQuality,
				handednessLabel: hand.raw.handednessLabel,
				handednessScore: hand.raw.handednessScore,
				lastSeenAt: timestampMs,
				rejectReasons: hand.analysis.rejectReasons
			});
		}

		// Drop trackers that have not been matched for longer than the timeout.
		for (const [id, state] of this.trackers) {
			if (timestampMs - state.lastSeenAt > trackerTimeoutMs) this.trackers.delete(id);
		}

		return results.sort((a, b) => {
			const na = Number(a.trackerId.split('-')[1] ?? 0);
			const nb = Number(b.trackerId.split('-')[1] ?? 0);
			return na - nb;
		});
	}
}
