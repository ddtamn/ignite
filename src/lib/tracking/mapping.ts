import type { CalibrationZone, Rect } from '../domain/types';
import type { Point } from './geometry';

export const DISPLAY_ASPECT = 16 / 9;

export function clamp01(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1, value));
}

/** Rect mapping: processed camera coordinates -> display-space [0,1] (clamped). */
export function mapCameraToDisplay(point: Point, rect: Rect): Point {
	const w = rect.w > 0 ? rect.w : 1;
	const h = rect.h > 0 ? rect.h : 1;
	return {
		x: clamp01((point.x - rect.x) / w),
		y: clamp01((point.y - rect.y) / h)
	};
}

/** Inverse mapping used to place simulated hands on a display-space target. */
export function displayToCameraPoint(point: Point, rect: Rect): Point {
	return {
		x: rect.x + clamp01(point.x) * rect.w,
		y: rect.y + clamp01(point.y) * rect.h
	};
}

/** Distance in display-height units, aspect corrected so x and y use the same scale. */
export function zoneDistance(
	displayPoint: Point,
	zone: Pick<CalibrationZone, 'x' | 'y'>,
	aspect = DISPLAY_ASPECT
): number {
	return Math.hypot((displayPoint.x - zone.x) * aspect, displayPoint.y - zone.y);
}
