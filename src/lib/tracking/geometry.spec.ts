import { describe, expect, it } from 'vitest';
import { createDefaultCalibration } from '../domain/defaults';
import {
	inverseTransformPoint,
	landmarksInsideFrame,
	mirrorPoint,
	processedDimensions,
	rotatePoint,
	transformPoint
} from './geometry';
import { displayToCameraPoint, mapCameraToDisplay, zoneDistance } from './mapping';

describe('geometry transforms', () => {
	it('mirrors x around the frame center', () => {
		expect(mirrorPoint({ x: 0.2, y: 0.3 })).toEqual({ x: 0.8, y: 0.3 });
	});

	it('rotates normalized points clockwise for 90/180/270', () => {
		const p = { x: 0.2, y: 0.3 };
		expect(rotatePoint(p, 0)).toEqual(p);
		expect(rotatePoint(p, 90)).toEqual({ x: 0.7, y: 0.2 });
		expect(rotatePoint(p, 180)).toEqual({ x: 0.8, y: 0.7 });
		expect(rotatePoint(p, 270)).toEqual({ x: 0.3, y: 0.8 });
	});

	it('applies mirror first, then rotation', () => {
		expect(transformPoint({ x: 0.2, y: 0.3 }, { mirrored: true, rotation: 90 })).toEqual({
			x: 0.7,
			y: 0.8
		});
		expect(transformPoint({ x: 0.2, y: 0.3 }, { mirrored: false, rotation: 180 })).toEqual({
			x: 0.8,
			y: 0.7
		});
	});

	it('inverseTransformPoint round-trips every mirror/rotation combination', () => {
		const point = { x: 0.23, y: 0.71 };
		for (const mirrored of [false, true]) {
			for (const rotation of [0, 90, 180, 270] as const) {
				const camera = { mirrored, rotation };
				const processed = transformPoint(point, camera);
				const back = inverseTransformPoint(processed, camera);
				expect(back.x).toBeCloseTo(point.x, 6);
				expect(back.y).toBeCloseTo(point.y, 6);
			}
		}
	});

	it('swaps processed dimensions for 90 and 270 rotation', () => {
		expect(processedDimensions(1280, 720, 0)).toEqual({ width: 1280, height: 720 });
		expect(processedDimensions(1280, 720, 90)).toEqual({ width: 720, height: 1280 });
		expect(processedDimensions(1280, 720, 180)).toEqual({ width: 1280, height: 720 });
		expect(processedDimensions(1280, 720, 270)).toEqual({ width: 720, height: 1280 });
	});

	it('rejects landmarks that leave the frame safety margin', () => {
		expect(
			landmarksInsideFrame([
				{ x: 0.5, y: 0.5 },
				{ x: 0.01, y: 0.5 }
			])
		).toBe(false);
		expect(
			landmarksInsideFrame([
				{ x: 0.5, y: 0.5 },
				{ x: 0.98, y: 0.02 }
			])
		).toBe(true);
	});
});

describe('rect mapping', () => {
	const cal = createDefaultCalibration('evt_test', 2);
	const rect = cal.interactionRect;

	it('maps interaction rect center to display center', () => {
		const mapped = mapCameraToDisplay({ x: 0.5, y: 0.5 }, rect);
		expect(mapped.x).toBeCloseTo(0.5, 6);
		expect(mapped.y).toBeCloseTo(0.5, 6);
	});

	it('clamps points outside the interaction rect to [0,1]', () => {
		expect(mapCameraToDisplay({ x: -1, y: -1 }, rect)).toEqual({ x: 0, y: 0 });
		expect(mapCameraToDisplay({ x: 2, y: 2 }, rect)).toEqual({ x: 1, y: 1 });
	});

	it('inverse maps display targets back into camera coordinates', () => {
		const cameraPoint = displayToCameraPoint({ x: 0.36, y: 0.56 }, rect);
		const mapped = mapCameraToDisplay(cameraPoint, rect);
		expect(mapped.x).toBeCloseTo(0.36, 6);
		expect(mapped.y).toBeCloseTo(0.56, 6);
	});

	it('corrects zone distance by display aspect', () => {
		const d = zoneDistance({ x: 0.6, y: 0.5 }, { x: 0.5, y: 0.5 });
		expect(d).toBeCloseTo(0.1 * (16 / 9), 6);
		const vertical = zoneDistance({ x: 0.5, y: 0.4 }, { x: 0.5, y: 0.5 });
		expect(vertical).toBeCloseTo(0.1, 6);
	});
});
