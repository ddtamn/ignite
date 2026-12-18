import { describe, expect, it } from 'vitest';
import { evaluateOpenPalm } from './gesture';
import { computeTrackingQuality, MIN_TRACKING_QUALITY } from './quality';
import { buildSimulatedHandLandmarks } from './simulated-hand';

const ASPECT = 16 / 9;
const THRESHOLDS = { minPalmSize: 0.05 };

function openLandmarks(palmSize = 0.14) {
	return buildSimulatedHandLandmarks({
		center: { x: 0.5, y: 0.6 },
		aspect: ASPECT,
		palmSize,
		gesture: 'open'
	});
}

describe('open palm geometry validation', () => {
	it('accepts a generated open palm with four fingers and thumb out', () => {
		const analysis = evaluateOpenPalm(openLandmarks(), ASPECT, THRESHOLDS);
		expect(analysis.openPalmGeometry).toBe(true);
		expect(analysis.rejectReasons).toEqual([]);
		expect(analysis.fingersExtended).toEqual([true, true, true, true, true]);
		expect(analysis.palmSize).toBeGreaterThan(0.13);
		expect(analysis.palmSize).toBeLessThan(0.15);
	});

	it('rejects a fist', () => {
		const landmarks = buildSimulatedHandLandmarks({
			center: { x: 0.5, y: 0.6 },
			aspect: ASPECT,
			gesture: 'fist'
		});
		const analysis = evaluateOpenPalm(landmarks, ASPECT, THRESHOLDS);
		expect(analysis.openPalmGeometry).toBe(false);
		expect(analysis.rejectReasons.some((reason) => reason.includes('fingers-extended'))).toBe(true);
	});

	it('rejects a pointing hand (only one finger extended)', () => {
		const landmarks = buildSimulatedHandLandmarks({
			center: { x: 0.5, y: 0.6 },
			aspect: ASPECT,
			gesture: 'pointing'
		});
		const analysis = evaluateOpenPalm(landmarks, ASPECT, THRESHOLDS);
		expect(analysis.openPalmGeometry).toBe(false);
		expect(analysis.fingersExtended[1]).toBe(true);
		expect(analysis.fingersExtended[2]).toBe(false);
	});

	it('accepts two extended fingers only? no — requires all four fingers', () => {
		const landmarks = openLandmarks();
		// Curl the ring and pinky fingers to simulate a two-finger pose.
		const curl = (mcp: number) => {
			landmarks[mcp + 1] = { x: landmarks[mcp].x, y: landmarks[mcp].y - 0.02, z: 0 };
			landmarks[mcp + 2] = { x: landmarks[mcp].x, y: landmarks[mcp].y - 0.01, z: 0 };
			landmarks[mcp + 3] = { x: landmarks[mcp].x, y: landmarks[mcp].y + 0.015, z: 0 };
		};
		curl(13);
		curl(17);
		const analysis = evaluateOpenPalm(landmarks, ASPECT, THRESHOLDS);
		expect(analysis.openPalmGeometry).toBe(false);
		expect(analysis.rejectReasons).toContain('only-2-of-4-fingers-extended');
	});

	it('rejects a palm smaller than minPalmSize', () => {
		const analysis = evaluateOpenPalm(openLandmarks(0.03), ASPECT, THRESHOLDS);
		expect(analysis.openPalmGeometry).toBe(false);
		expect(analysis.rejectReasons).toContain('palm-too-small');
	});

	it('rejects landmarks outside the frame safety margin', () => {
		const landmarks = buildSimulatedHandLandmarks({
			center: { x: 0.5, y: 0.02 },
			aspect: ASPECT,
			gesture: 'open'
		});
		const analysis = evaluateOpenPalm(landmarks, ASPECT, THRESHOLDS);
		expect(analysis.insideFrame).toBe(false);
		expect(analysis.openPalmGeometry).toBe(false);
		expect(analysis.rejectReasons).toContain('landmarks-outside-frame');
	});

	it('rejects an invalid landmark count', () => {
		const analysis = evaluateOpenPalm([{ x: 0.5, y: 0.5 }], ASPECT, THRESHOLDS);
		expect(analysis.openPalmGeometry).toBe(false);
		expect(analysis.rejectReasons).toContain('invalid-landmark-count');
	});
});

describe('tracking quality', () => {
	it('follows the documented weighted formula and is not a model confidence', () => {
		const landmarks = Array.from({ length: 21 }, (_, i) => ({
			x: i < 10 ? 0.5 : 1.5,
			y: 0.5
		}));
		const quality = computeTrackingQuality({
			landmarks,
			fingersExtended: [true, true, true, false, false],
			gestureStableMs: 150,
			handednessScore: 0.8
		});
		// visibility 10/21, gesture 3/5, stability 150/300, handedness 0.8
		expect(quality).toBeCloseTo(0.4 * (10 / 21) + 0.3 * (3 / 5) + 0.2 * 0.5 + 0.1 * 0.8, 6);
	});

	it('keeps a valid open palm with low handedness score above the threshold', () => {
		const quality = computeTrackingQuality({
			landmarks: openLandmarks(),
			fingersExtended: [true, true, true, true, true],
			gestureStableMs: 300,
			handednessScore: 0
		});
		expect(quality).toBeGreaterThanOrEqual(MIN_TRACKING_QUALITY);
		expect(quality).toBeCloseTo(0.9, 5);
	});

	it('does not let a high handedness score rescue an invalid hand', () => {
		const quality = computeTrackingQuality({
			landmarks: Array.from({ length: 21 }, (_, i) => ({
				x: i < 4 ? 0.5 : 1.4,
				y: 0.5
			})),
			fingersExtended: [false, false, false, false, false],
			gestureStableMs: 0,
			handednessScore: 1
		});
		expect(quality).toBeLessThan(MIN_TRACKING_QUALITY);
	});
});
