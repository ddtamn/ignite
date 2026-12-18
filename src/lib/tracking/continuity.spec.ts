import { describe, expect, it } from 'vitest';
import { CONTINUITY_GATE, type EvaluatedHand, HandTracker } from './continuity';
import { evaluateOpenPalm } from './gesture';
import { buildSimulatedHandLandmarks, type SimulatedGesture } from './simulated-hand';
import type { RawDetectedHand } from './types';

const ASPECT = 16 / 9;

function makeHand(options: {
	center: { x: number; y: number };
	gesture?: SimulatedGesture;
	handednessLabel?: string;
	handednessScore?: number;
}): EvaluatedHand {
	const gesture = options.gesture ?? 'open';
	const landmarks = buildSimulatedHandLandmarks({
		center: options.center,
		aspect: ASPECT,
		gesture
	});
	const analysis = evaluateOpenPalm(landmarks, ASPECT, { minPalmSize: 0.05 });
	const raw: RawDetectedHand = {
		landmarks,
		handednessLabel: options.handednessLabel ?? 'Left',
		handednessScore: options.handednessScore ?? 0.9
	};
	return { raw, landmarks, analysis, aspect: ASPECT };
}

describe('hand continuity', () => {
	it('keeps the trackerId for the nearest neighbor', () => {
		const tracker = new HandTracker();
		const first = tracker.update([makeHand({ center: { x: 0.4, y: 0.6 } })], 1000, 0.5);
		expect(first.map((h) => h.trackerId)).toEqual(['hand-1']);
		const second = tracker.update([makeHand({ center: { x: 0.42, y: 0.61 } })], 1033, 0.5);
		expect(second[0].trackerId).toBe('hand-1');
	});

	it('does not use handedness to define identity', () => {
		const tracker = new HandTracker();
		tracker.update([makeHand({ center: { x: 0.4, y: 0.6 }, handednessLabel: 'Left' })], 1000, 0.5);
		const next = tracker.update(
			[makeHand({ center: { x: 0.41, y: 0.6 }, handednessLabel: 'Right' })],
			1033,
			0.5
		);
		expect(next[0].trackerId).toBe('hand-1');
	});

	it('assigns a new ID when the hand moves further than the continuity gate', () => {
		const tracker = new HandTracker();
		tracker.update([makeHand({ center: { x: 0.3, y: 0.6 } })], 1000, 0.5);
		const far = tracker.update(
			[makeHand({ center: { x: 0.3 + CONTINUITY_GATE + 0.05, y: 0.6 } })],
			1033,
			0.5
		);
		expect(far[0].trackerId).toBe('hand-2');
	});

	it('matches two hands independently even when handedness labels swap', () => {
		const tracker = new HandTracker();
		const first = tracker.update(
			[
				makeHand({ center: { x: 0.3, y: 0.6 }, handednessLabel: 'Left' }),
				makeHand({ center: { x: 0.7, y: 0.6 }, handednessLabel: 'Right' })
			],
			1000,
			0.5
		);
		expect(first.map((h) => h.trackerId)).toEqual(['hand-1', 'hand-2']);
		const next = tracker.update(
			[
				makeHand({ center: { x: 0.71, y: 0.6 }, handednessLabel: 'Left' }),
				makeHand({ center: { x: 0.29, y: 0.6 }, handednessLabel: 'Right' })
			],
			1033,
			0.5
		);
		const byId = Object.fromEntries(next.map((h) => [h.trackerId, h.palmCenter.x]));
		expect(byId['hand-1']).toBeLessThan(0.4);
		expect(byId['hand-2']).toBeGreaterThan(0.6);
	});

	it('removes trackers after the timeout and creates a new ID afterwards', () => {
		const tracker = new HandTracker();
		tracker.update([makeHand({ center: { x: 0.4, y: 0.6 } })], 1000, 0.5);
		expect(tracker.update([], 1400, 0.5, 300)).toEqual([]);
		const again = tracker.update([makeHand({ center: { x: 0.4, y: 0.6 } })], 1500, 0.5);
		expect(again[0].trackerId).toBe('hand-2');
	});

	it('applies temporal stability per tracked hand', () => {
		const tracker = new HandTracker();
		const hand = makeHand({ center: { x: 0.4, y: 0.6 } });
		expect(tracker.update([hand], 1000, 0.5)[0].openPalm).toBe(false);
		expect(tracker.update([hand], 1033, 0.5)[0].openPalm).toBe(false);
		const third = tracker.update([hand], 1066, 0.5)[0];
		expect(third.openPalm).toBe(true);
		expect(third.gestureStableMs).toBeGreaterThan(0);
	});
});
