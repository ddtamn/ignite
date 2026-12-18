import { describe, expect, it } from 'vitest';
import { createDefaultCalibration } from '../domain/defaults';
import type { TrackedHand } from '../tracking/continuity';
import { displayToCameraPoint } from '../tracking/mapping';
import { ActivationEngine } from './activation';

const calibration = createDefaultCalibration('evt_test', 2);

function handAt(zoneIndex: number, lastSeenAt: number, trackerId: string): TrackedHand {
	const zone = calibration.zones[zoneIndex];
	const point = displayToCameraPoint({ x: zone.x, y: zone.y }, calibration.interactionRect);
	return {
		trackerId,
		landmarks: [],
		palmCenter: point,
		palmSize: 0.14,
		fingersExtended: [true, true, true, true, true],
		openPalm: true,
		openPalmGeometry: true,
		gestureStableMs: 100,
		trackingQuality: 0.9,
		handednessScore: 0.9,
		lastSeenAt,
		rejectReasons: []
	};
}

describe('ActivationEngine', () => {
	it('reports valid only when every zone is occupied by a fresh eligible hand', () => {
		const engine = new ActivationEngine({ calibration, holdDurationMs: 1000, graceMs: 300 });
		const one = engine.update([handAt(0, 0, 'hand-1')], 0);
		expect(one.status).toBe('invalid');
		expect(one.allRequiredValid).toBe(false);
		expect(one.validHandCount).toBe(1);

		const two = engine.update([handAt(0, 0, 'hand-1'), handAt(1, 0, 'hand-2')], 50);
		expect(two.status).toBe('valid');
		expect(two.allRequiredValid).toBe(true);
		expect(two.handAssignments).toEqual({ 'hand-1': 'zone-1', 'hand-2': 'zone-2' });
	});

	it('pauses hold during grace, resumes, and resets after grace expires', () => {
		const engine = new ActivationEngine({ calibration, holdDurationMs: 1000, graceMs: 300 });
		const hands = [handAt(0, 0, 'hand-1'), handAt(1, 0, 'hand-2')];
		engine.update(hands, 0);
		engine.update(hands, 50);
		const running = engine.update([handAt(0, 100, 'hand-1'), handAt(1, 100, 'hand-2')], 100);
		expect(running.status).toBe('valid');
		const progressAtLoss = running.hold.accumulatedMs;
		expect(progressAtLoss).toBeGreaterThan(0);

		const grace = engine.update([], 200);
		expect(grace.status).toBe('grace');
		expect(grace.anyGrace).toBe(true);
		expect(grace.hold.accumulatedMs).toBe(progressAtLoss);

		const resumed = engine.update([handAt(0, 300, 'hand-1'), handAt(1, 300, 'hand-2')], 300);
		expect(resumed.status).toBe('valid');
		expect(resumed.hold.accumulatedMs).toBeGreaterThan(progressAtLoss);

		const graceAgain = engine.update([], 600);
		expect(graceAgain.status).toBe('grace');
		const expired = engine.update([], 901);
		expect(expired.status).toBe('invalid');
		expect(expired.anyGrace).toBe(false);
		expect(expired.hold.accumulatedMs).toBe(0);
		expect(expired.hold.progress).toBe(0);
	});

	it('binds one hand to at most one zone', () => {
		const overlapping = {
			...calibration,
			zones: [
				{ id: 'zone-1', x: 0.5, y: 0.5, radius: 0.12 },
				{ id: 'zone-2', x: 0.5, y: 0.5, radius: 0.12 }
			]
		};
		const engine = new ActivationEngine({ calibration: overlapping });
		const point = { x: 0.5, y: 0.5 };
		const hand: TrackedHand = {
			trackerId: 'hand-1',
			landmarks: [],
			palmCenter: point,
			palmSize: 0.14,
			fingersExtended: [true, true, true, true, true],
			openPalm: true,
			openPalmGeometry: true,
			gestureStableMs: 100,
			trackingQuality: 0.9,
			handednessScore: 0.9,
			lastSeenAt: 0,
			rejectReasons: []
		};
		// Map directly: display center maps back into interaction rect center.
		const snapshot = engine.update([hand], 0);
		expect(snapshot.validHandCount).toBe(1);
		expect(Object.keys(snapshot.handAssignments)).toHaveLength(1);
		expect(snapshot.allRequiredValid).toBe(false);
	});

	it('reset clears binding, grace and hold', () => {
		const engine = new ActivationEngine({ calibration, holdDurationMs: 500, graceMs: 300 });
		const fresh = (at: number) => [handAt(0, at, 'hand-1'), handAt(1, at, 'hand-2')];
		engine.update(fresh(0), 0);
		engine.update(fresh(100), 100);
		expect(engine.update(fresh(200), 200).hold.accumulatedMs).toBeGreaterThan(0);
		engine.reset();
		const after = engine.update([], 250);
		expect(after.status).toBe('invalid');
		expect(after.anyGrace).toBe(false);
		expect(after.handAssignments).toEqual({});
		expect(after.hold.accumulatedMs).toBe(0);
	});
});
