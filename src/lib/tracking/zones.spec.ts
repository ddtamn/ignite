import { describe, expect, it } from 'vitest';
import { createDefaultCalibration } from '../domain/defaults';
import type { CalibrationProfile } from '../domain/types';
import type { TrackedHand } from './continuity';
import { displayToCameraPoint } from './mapping';
import { ZoneAssignmentEngine, type ZoneEngineConfig } from './zones';

const cal = createDefaultCalibration('evt_test', 2);
const rect = cal.interactionRect;

function handAt(
	trackerId: string,
	display: { x: number; y: number },
	overrides: Partial<TrackedHand> = {}
): TrackedHand {
	const cameraPoint = displayToCameraPoint(display, rect);
	return {
		trackerId,
		landmarks: [],
		palmCenter: cameraPoint,
		palmSize: 0.14,
		fingersExtended: [true, true, true, true, true],
		openPalm: true,
		openPalmGeometry: true,
		gestureStableMs: 300,
		trackingQuality: 0.9,
		handednessLabel: 'Left',
		handednessScore: 0.9,
		lastSeenAt: 1000,
		rejectReasons: [],
		...overrides
	};
}

function config(now: number, overrides: Partial<ZoneEngineConfig> = {}): ZoneEngineConfig {
	return {
		interactionRect: rect,
		zones: cal.zones,
		graceMs: 300,
		staleAfterMs: 100,
		minPalmSize: 0.05,
		now,
		minTrackingQuality: 0.5,
		...overrides
	};
}

function zoneStatuses(snapshot: ReturnType<ZoneAssignmentEngine['update']>) {
	return snapshot.zones.map((z) => `${z.id}:${z.status}:${z.handId ?? '-'}`);
}

describe('zone assignment', () => {
	it('binds one open hand inside a zone', () => {
		const engine = new ZoneAssignmentEngine();
		const snap = engine.update([handAt('hand-1', { x: 0.36, y: 0.56 })], config(1000));
		expect(zoneStatuses(snap)).toEqual(['zone-1:occupied:hand-1', 'zone-2:empty:-']);
		expect(snap.allRequiredValid).toBe(false);
		expect(snap.validHandCount).toBe(1);
		expect(snap.handAssignments).toEqual({ 'hand-1': 'zone-1' });
	});

	it('leaves a hand between two zones unassigned', () => {
		const engine = new ZoneAssignmentEngine();
		const snap = engine.update([handAt('hand-1', { x: 0.5, y: 0.56 })], config(1000));
		expect(zoneStatuses(snap)).toEqual(['zone-1:empty:-', 'zone-2:empty:-']);
		expect(snap.handAssignments).toEqual({});
	});

	it('binds two hands to two zones and requires all zones valid', () => {
		const engine = new ZoneAssignmentEngine();
		const snap = engine.update(
			[handAt('hand-1', { x: 0.36, y: 0.56 }), handAt('hand-2', { x: 0.64, y: 0.56 })],
			config(1000)
		);
		expect(snap.allRequiredValid).toBe(true);
		expect(snap.validHandCount).toBe(2);
		expect(snap.handAssignments).toEqual({ 'hand-1': 'zone-1', 'hand-2': 'zone-2' });
	});

	it('one hand cannot fill two zones even when the zones overlap', () => {
		const overlapping: CalibrationProfile['zones'] = [
			{ id: 'zone-1', x: 0.48, y: 0.56, radius: 0.15 },
			{ id: 'zone-2', x: 0.52, y: 0.56, radius: 0.15 }
		];
		const engine = new ZoneAssignmentEngine();
		const snap = engine.update(
			[handAt('hand-1', { x: 0.5, y: 0.56 })],
			config(1000, { zones: overlapping })
		);
		expect(snap.validHandCount).toBe(1);
		expect(Object.keys(snap.handAssignments)).toEqual(['hand-1']);
		expect(snap.allRequiredValid).toBe(false);
	});

	it('with two hands in one zone only the closer hand binds', () => {
		const engine = new ZoneAssignmentEngine();
		const snap = engine.update(
			[handAt('hand-1', { x: 0.34, y: 0.56 }), handAt('hand-2', { x: 0.36, y: 0.56 })],
			config(1000)
		);
		expect(snap.zones[0].handId).toBe('hand-2');
		expect(snap.zones[1].status).toBe('empty');
		expect(snap.validHandCount).toBe(1);
	});

	it('a third hand is ignored when only two zones exist', () => {
		const engine = new ZoneAssignmentEngine();
		const snap = engine.update(
			[
				handAt('hand-1', { x: 0.36, y: 0.56 }),
				handAt('hand-2', { x: 0.64, y: 0.56 }),
				handAt('hand-3', { x: 0.64, y: 0.4 })
			],
			config(1000)
		);
		expect(snap.validHandCount).toBe(2);
		expect(snap.handAssignments).toEqual({ 'hand-1': 'zone-1', 'hand-2': 'zone-2' });
	});

	it('keeps the incumbent inside the exit radius and allows a new hand only inside enter radius', () => {
		const engine = new ZoneAssignmentEngine();
		engine.update([handAt('hand-1', { x: 0.36, y: 0.56 })], config(1000));

		// 0.105 display-height units from zone center: outside enter radius (0.10), inside exit (0.115).
		const between = { x: 0.36 + 0.105 / (16 / 9), y: 0.56 };
		const kept = engine.update([handAt('hand-1', between)], config(1033));
		expect(kept.zones[0].status).toBe('occupied');
		expect(kept.zones[0].handId).toBe('hand-1');

		// A new hand inside the annulus between enter and exit radius must not bind.
		const engine2 = new ZoneAssignmentEngine();
		const candidate = engine2.update(
			[handAt('hand-9', between, { lastSeenAt: 1033 })],
			config(1033)
		);
		expect(candidate.zones[0].status).toBe('empty');
	});

	it('releases the binding when the hand leaves the exit radius and does not jump zones', () => {
		const engine = new ZoneAssignmentEngine();
		engine.update([handAt('hand-1', { x: 0.36, y: 0.56 })], config(1000));
		// Hand moves directly into zone-2 without exiting via the gap: it must exit zone-1 first.
		const jumped = engine.update(
			[handAt('hand-1', { x: 0.64, y: 0.56 }, { lastSeenAt: 1033 })],
			config(1033)
		);
		expect(jumped.zones[0].status).toBe('empty');
		// Same tick: hand is now unbound and inside zone-2 enter radius, so it binds zone-2.
		expect(jumped.zones[1].status).toBe('occupied');
		expect(jumped.zones[1].handId).toBe('hand-1');
	});

	it('releases the binding immediately when the gesture becomes invalid', () => {
		const engine = new ZoneAssignmentEngine();
		engine.update([handAt('hand-1', { x: 0.36, y: 0.56 })], config(1000));
		const fist = engine.update(
			[handAt('hand-1', { x: 0.36, y: 0.56 }, { openPalm: false, lastSeenAt: 1033 })],
			config(1033)
		);
		expect(fist.zones[0].status).toBe('empty');
		expect(fist.handAssignments).toEqual({});
	});

	it('rejects hands below quality threshold or palm size minimum', () => {
		const engine = new ZoneAssignmentEngine();
		const lowQuality = engine.update(
			[handAt('hand-1', { x: 0.36, y: 0.56 }, { trackingQuality: 0.3 })],
			config(1000)
		);
		expect(lowQuality.zones[0].status).toBe('empty');
		const small = engine.update(
			[handAt('hand-1', { x: 0.36, y: 0.56 }, { palmSize: 0.03 })],
			config(1000)
		);
		expect(small.zones[0].status).toBe('empty');
	});

	it('keeps the binding in grace during tracking loss, then releases it with a loss event', () => {
		const engine = new ZoneAssignmentEngine();
		engine.update([handAt('hand-1', { x: 0.36, y: 0.56 })], config(1000));

		// Hand missing for 50 ms (stale after 100 ms? hand gone entirely): grace.
		const grace = engine.update([], config(1050));
		expect(grace.zones[0].status).toBe('grace');
		expect(grace.anyGrace).toBe(true);
		expect(grace.allRequiredValid).toBe(false);
		expect(grace.lostTrackerIds).toEqual([]);

		// Hand returns within grace: binding resumes for the same trackerId.
		const back = engine.update(
			[handAt('hand-1', { x: 0.36, y: 0.56 }, { lastSeenAt: 1100 })],
			config(1100)
		);
		expect(back.zones[0].status).toBe('occupied');
		expect(back.zones[0].handId).toBe('hand-1');

		// Missing again, past grace: binding released and loss event recorded.
		const expired = engine.update([], config(1450));
		expect(expired.zones[0].status).toBe('empty');
		expect(expired.lostTrackerIds).toEqual(['hand-1']);
	});

	it('treats a tracked hand as missing when its lastSeenAt is stale', () => {
		const engine = new ZoneAssignmentEngine();
		engine.update([handAt('hand-1', { x: 0.36, y: 0.56 })], config(1000));
		const stale = engine.update(
			[handAt('hand-1', { x: 0.36, y: 0.56 }, { lastSeenAt: 1000 })],
			config(1150)
		);
		expect(stale.zones[0].status).toBe('grace');
	});
});
