import { describe, expect, it } from 'vitest';
import { createDefaultCalibration, createDefaultCameraSettings } from '../domain/defaults';
import type { CameraSettings, Rect } from '../domain/types';
import { inverseTransformPoint, processedDimensions } from './geometry';
import { displayToCameraPoint } from './mapping';
import { type PipelineInit, TrackingPipeline } from './pipeline';
import { buildSimulatedHandLandmarks, type SimulatedGesture } from './simulated-hand';
import type { RawDetectedHand, TrackingFrame, TrackingSource } from './types';

const CAL = createDefaultCalibration('evt_test', 2);
const RECT: Rect = CAL.interactionRect;
const ZONE1 = { x: CAL.zones[0].x, y: CAL.zones[0].y };
const ZONE2 = { x: CAL.zones[1].x, y: CAL.zones[1].y };

function defaultCamera(overrides: Partial<CameraSettings> = {}): CameraSettings {
	return { ...createDefaultCameraSettings(), ...overrides };
}

function handAtDisplay(
	display: { x: number; y: number },
	gesture: SimulatedGesture = 'open',
	camera: CameraSettings = defaultCamera()
): RawDetectedHand {
	const dims = processedDimensions(1280, 720, camera.rotation);
	const aspect = dims.width / dims.height;
	const cameraPoint = displayToCameraPoint(display, RECT);
	const processedLandmarks = buildSimulatedHandLandmarks({
		center: cameraPoint,
		aspect,
		palmSize: 0.14,
		gesture
	});
	const landmarks = processedLandmarks.map((p) => {
		const raw = inverseTransformPoint(p, camera);
		return { x: raw.x, y: raw.y, z: p.z ?? 0 };
	});
	return { landmarks, handednessLabel: 'Left', handednessScore: 0.9 };
}

function frame(
	hands: RawDetectedHand[],
	ts: number,
	options: { source?: TrackingSource; generation?: number } = {}
): TrackingFrame {
	return {
		source: options.source ?? 'mediapipe',
		generation: options.generation ?? 1,
		captureTimestampMs: ts,
		inferenceMs: 5,
		imageWidth: 1280,
		imageHeight: 720,
		hands
	};
}

function makePipeline(
	overrides: Partial<PipelineInit> & { cameraOverrides?: Partial<CameraSettings> } = {}
): TrackingPipeline {
	const { cameraOverrides, ...rest } = overrides;
	return new TrackingPipeline({
		source: 'mediapipe',
		calibration: {
			...CAL,
			interactionRect: { ...RECT },
			zones: CAL.zones.map((z) => ({ ...z }))
		},
		camera: defaultCamera(cameraOverrides),
		holdDurationMs: 3000,
		graceMs: 300,
		...rest
	});
}

function twoOpenHands(camera: CameraSettings = defaultCamera()): RawDetectedHand[] {
	return [handAtDisplay(ZONE1, 'open', camera), handAtDisplay(ZONE2, 'open', camera)];
}

describe('pipeline stabilization, binding and hold', () => {
	it('requires 3 consecutive results before open palm binds zones', () => {
		const camera = defaultCamera();
		const p = makePipeline();
		const first = p.process(frame(twoOpenHands(camera), 1000), 1000);
		expect(first.accepted).toBe(true);
		expect(first.hands.map((h) => h.openPalm)).toEqual([false, false]);
		expect(first.zones.every((z) => z.status === 'empty')).toBe(true);

		const second = p.process(frame(twoOpenHands(camera), 1033), 1033);
		expect(second.hands.map((h) => h.openPalm)).toEqual([false, false]);

		const third = p.process(frame(twoOpenHands(camera), 1066), 1066);
		expect(third.hands.map((h) => h.openPalm)).toEqual([true, true]);
		expect(third.allRequiredValid).toBe(true);
		expect(third.handAssignments).toEqual({ 'hand-1': 'zone-1', 'hand-2': 'zone-2' });
		expect(third.hold.status).toBe('valid');
		expect(third.hold.progress).toBe(0);
	});

	it('does not bind when one hand is a fist or pointing', () => {
		const camera = defaultCamera();
		const p = makePipeline({ cameraOverrides: { maxInferenceFps: 10 } });
		const hands = [handAtDisplay(ZONE1, 'fist', camera), handAtDisplay(ZONE2, 'open', camera)];
		let result = p.process(frame(hands, 1000), 1000);
		result = p.process(frame(hands, 1100), 1100);
		result = p.process(frame(hands, 1200), 1200);
		expect(result.hands[0].openPalm).toBe(false);
		expect(result.hands[1].openPalm).toBe(true);
		expect(result.zones[0].status).toBe('empty');
		expect(result.zones[1].status).toBe('occupied');
		expect(result.allRequiredValid).toBe(false);
		expect(result.hold.status).toBe('invalid');
		expect(result.hold.progress).toBe(0);
	});

	it('accumulates hold by elapsed time, independent of inference rate', () => {
		const camera10 = defaultCamera({ maxInferenceFps: 10 });
		const slow = makePipeline({ cameraOverrides: { maxInferenceFps: 10 } });
		let slowResult = slow.process(frame(twoOpenHands(camera10), 1000), 1000);
		for (let i = 1; i <= 12; i++) {
			const ts = 1000 + i * 100;
			slowResult = slow.process(frame(twoOpenHands(camera10), ts), ts);
		}

		const camera20 = defaultCamera({ maxInferenceFps: 20 });
		const fast = makePipeline({ cameraOverrides: { maxInferenceFps: 20 } });
		let fastResult = fast.process(frame(twoOpenHands(camera20), 1000), 1000);
		for (let i = 1; i <= 22; i++) {
			const ts = 1000 + i * 50;
			fastResult = fast.process(frame(twoOpenHands(camera20), ts), ts);
		}

		// Both elapsed 1000 ms of valid hold after it started (slow from 1200->2200, fast from 1100->2100).
		expect(slowResult.hold.progress).toBeCloseTo(1000 / 3000, 2);
		expect(fastResult.hold.progress).toBeCloseTo(1000 / 3000, 2);
		expect(slowResult.hold.progress).toBeCloseTo(fastResult.hold.progress, 2);
	});

	it('completes hold once after holdDurationMs and keeps it latched while valid', () => {
		const camera = defaultCamera({ maxInferenceFps: 10 });
		const p = makePipeline({ cameraOverrides: { maxInferenceFps: 10 } });
		let result = p.process(frame(twoOpenHands(camera), 1000), 1000);
		for (let i = 1; i <= 33; i++) {
			const ts = 1000 + i * 100;
			result = p.process(frame(twoOpenHands(camera), ts), ts);
		}
		expect(result.hold.holdComplete).toBe(true);
		expect(result.hold.progress).toBe(1);
		const again = p.process(frame(twoOpenHands(camera), 4400), 4400);
		expect(again.hold.holdComplete).toBe(true);
	});

	it('pauses hold during grace, resumes when hand returns, and resets after grace expires', () => {
		const camera = defaultCamera({ maxInferenceFps: 30 });
		const p = makePipeline({ cameraOverrides: { maxInferenceFps: 30 } });
		// Stabilize both zones.
		p.process(frame(twoOpenHands(camera), 1000), 1000);
		p.process(frame(twoOpenHands(camera), 1030), 1030);
		let result = p.process(frame(twoOpenHands(camera), 1060), 1060);
		expect(result.hold.status).toBe('valid');
		result = p.process(frame(twoOpenHands(camera), 1090), 1090);
		expect(result.hold.progress).toBeGreaterThan(0);

		// Hand frames stop: within staleAfterMs (66.7 ms) the zone is still occupied.
		result = p.process(frame([], 1150), 1150);
		expect(result.allRequiredValid).toBe(true);
		const progressBeforeLoss = result.hold.progress;

		// Now stale: grace pauses the hold, progress is unchanged.
		result = p.process(frame([], 1170), 1170);
		expect(result.anyGrace).toBe(true);
		expect(result.hold.status).toBe('grace');
		expect(result.hold.progress).toBeCloseTo(progressBeforeLoss, 6);

		// Hand returns inside grace: binding resumes and hold continues.
		result = p.process(frame(twoOpenHands(camera), 1200), 1200);
		expect(result.anyGrace).toBe(false);
		expect(result.allRequiredValid).toBe(true);
		expect(result.hold.status).toBe('valid');
		expect(result.hold.progress).toBeGreaterThan(progressBeforeLoss);

		// Fully gone again past grace: binding released, loss event recorded, hold reset.
		result = p.process(frame([], 1370), 1370);
		expect(result.anyGrace).toBe(true);
		result = p.process(frame([], 1700), 1700);
		expect(result.lostTrackerIds).toEqual(['hand-1', 'hand-2']);
		expect(result.zones.every((z) => z.status === 'empty')).toBe(true);
		expect(result.hold.progress).toBe(0);
		expect(result.hold.holdComplete).toBe(false);
	});

	it('tracks mirrored/rotated cameras through the same display mapping', () => {
		const camera = defaultCamera({ mirrored: true, rotation: 90 });
		const p = makePipeline({ cameraOverrides: { mirrored: true, rotation: 90 } });
		let result = p.process(frame(twoOpenHands(camera), 1000), 1000);
		result = p.process(frame(twoOpenHands(camera), 1033), 1033);
		result = p.process(frame(twoOpenHands(camera), 1066), 1066);
		expect(result.hands.map((h) => h.openPalm)).toEqual([true, true]);
		expect(result.handAssignments).toEqual({ 'hand-1': 'zone-1', 'hand-2': 'zone-2' });
		expect(result.allRequiredValid).toBe(true);
	});
});

describe('stale result guard and mode isolation', () => {
	it('rejects frames from the wrong source (Demo/Live isolation)', () => {
		const camera = defaultCamera();
		const p = makePipeline();
		const wrong = p.process(frame(twoOpenHands(camera), 1000, { source: 'simulated' }), 1000);
		expect(wrong.accepted).toBe(false);
		expect(wrong.rejectReason).toBe('source-mismatch');
		expect(wrong.hands).toEqual([]);

		p.setSource('simulated');
		const sim = p.process(
			frame(twoOpenHands(camera), 1010, { source: 'simulated', generation: 2 }),
			1010
		);
		expect(sim.accepted).toBe(true);
		const live = p.process(
			frame(twoOpenHands(camera), 1030, { source: 'mediapipe', generation: 3 }),
			1030
		);
		expect(live.accepted).toBe(false);
		expect(live.rejectReason).toBe('source-mismatch');
	});

	it('rejects old generations, older timestamps and results older than maxResultAgeMs', () => {
		const p = makePipeline();
		expect(p.process(frame([], 1000, { generation: 2 }), 1000).accepted).toBe(true);

		const oldGen = p.process(frame([], 1010, { generation: 1 }), 1010);
		expect(oldGen.accepted).toBe(false);
		expect(oldGen.rejectReason).toBe('stale-generation');

		const backwards = p.process(frame([], 990, { generation: 2 }), 1020);
		expect(backwards.accepted).toBe(false);
		expect(backwards.rejectReason).toBe('out-of-order');

		expect(p.process(frame([], 1020, { generation: 2 }), 1020).accepted).toBe(true);
		const tooOld = p.process(frame([], 1100, { generation: 2 }), 1450);
		expect(tooOld.accepted).toBe(false);
		expect(tooOld.rejectReason).toBe('stale-age');
	});

	it('a stale result cannot advance hold progress', () => {
		const camera = defaultCamera({ maxInferenceFps: 10 });
		const p = makePipeline({ cameraOverrides: { maxInferenceFps: 10 } });
		let result = p.process(frame(twoOpenHands(camera), 1000), 1000);
		for (let i = 1; i <= 5; i++) {
			result = p.process(frame(twoOpenHands(camera), 1000 + i * 100), 1000 + i * 100);
		}
		expect(result.hold.progress).toBeGreaterThan(0);
		const before = result.hold.progress;
		const stale = p.process(frame(twoOpenHands(camera), 1400), 1800); // age 400 > 300
		expect(stale.accepted).toBe(false);
		expect(stale.rejectReason).toBe('stale-age');
		expect(stale.hold.progress).toBeCloseTo(before, 6);
	});

	it('reset clears trackers, bindings and hold, and invalidates in-flight results', () => {
		const camera = defaultCamera({ maxInferenceFps: 10 });
		const p = makePipeline({ cameraOverrides: { maxInferenceFps: 10 } });
		let result = p.process(frame(twoOpenHands(camera), 1000, { generation: 5 }), 1000);
		for (let i = 1; i <= 4; i++) {
			result = p.process(
				frame(twoOpenHands(camera), 1000 + i * 100, { generation: 5 }),
				1000 + i * 100
			);
		}
		expect(result.allRequiredValid).toBe(true);
		expect(result.hold.progress).toBeGreaterThan(0);

		p.reset();
		const stale = p.process(frame(twoOpenHands(camera), 1600, { generation: 5 }), 1600);
		expect(stale.accepted).toBe(false);
		expect(stale.rejectReason).toBe('stale-generation');

		const fresh = p.process(frame(twoOpenHands(camera), 2000, { generation: 6 }), 2000);
		expect(fresh.accepted).toBe(true);
		expect(fresh.hands.map((h) => h.openPalm)).toEqual([false, false]);
		expect(fresh.allRequiredValid).toBe(false);
		expect(fresh.hold.progress).toBe(0);
	});

	it('clears state when a newer generation arrives without explicit reset', () => {
		const camera = defaultCamera({ maxInferenceFps: 10 });
		const p = makePipeline({ cameraOverrides: { maxInferenceFps: 10 } });
		let result = p.process(frame(twoOpenHands(camera), 1000, { generation: 1 }), 1000);
		for (let i = 1; i <= 4; i++) {
			result = p.process(
				frame(twoOpenHands(camera), 1000 + i * 100, { generation: 1 }),
				1000 + i * 100
			);
		}
		expect(result.allRequiredValid).toBe(true);
		const next = p.process(frame(twoOpenHands(camera), 2000, { generation: 2 }), 2000);
		expect(next.accepted).toBe(true);
		expect(next.hands.map((h) => h.openPalm)).toEqual([false, false]);
		expect(next.zones.every((z) => z.status === 'empty')).toBe(true);
		expect(next.hold.progress).toBe(0);
	});

	it('switching source resets runtime state', () => {
		const camera = defaultCamera({ maxInferenceFps: 10 });
		const p = makePipeline({ cameraOverrides: { maxInferenceFps: 10 } });
		let result = p.process(frame(twoOpenHands(camera), 1000, { generation: 1 }), 1000);
		for (let i = 1; i <= 4; i++) {
			result = p.process(
				frame(twoOpenHands(camera), 1000 + i * 100, { generation: 1 }),
				1000 + i * 100
			);
		}
		expect(result.allRequiredValid).toBe(true);
		p.setSource('simulated');
		const oldLive = p.process(frame(twoOpenHands(camera), 1600, { generation: 1 }), 1600);
		expect(oldLive.accepted).toBe(false);
		// Source check happens before generation check.
		expect(oldLive.rejectReason).toBe('source-mismatch');
		const simFresh = p.process(
			frame(twoOpenHands(camera), 1700, { source: 'simulated', generation: 2 }),
			1700
		);
		expect(simFresh.accepted).toBe(true);
		expect(simFresh.hands.map((h) => h.openPalm)).toEqual([false, false]);
		expect(simFresh.hold.progress).toBe(0);
	});
});
