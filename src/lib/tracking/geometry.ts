import type { CameraRotation } from '../domain/types';
import type { CameraTransform, NormalizedLandmark } from './types';

export interface Point {
	x: number;
	y: number;
}

export function mirrorPoint(p: Point): Point {
	return { x: 1 - p.x, y: p.y };
}

/** Rotates a normalized point in a y-down frame, clockwise for positive rotation. */
export function rotatePoint(p: Point, rotation: CameraRotation): Point {
	switch (rotation) {
		case 90:
			return { x: 1 - p.y, y: p.x };
		case 180:
			return { x: 1 - p.x, y: 1 - p.y };
		case 270:
			return { x: p.y, y: 1 - p.x };
		default:
			return { x: p.x, y: p.y };
	}
}

function inverseRotatePoint(p: Point, rotation: CameraRotation): Point {
	switch (rotation) {
		case 90:
			return { x: p.y, y: 1 - p.x };
		case 180:
			return { x: 1 - p.x, y: 1 - p.y };
		case 270:
			return { x: 1 - p.y, y: p.x };
		default:
			return { x: p.x, y: p.y };
	}
}

/** Raw camera point -> processed camera point (mirror first, then rotation). */
export function transformPoint(p: Point, camera: CameraTransform): Point {
	const mirrored = camera.mirrored ? mirrorPoint(p) : p;
	return rotatePoint(mirrored, camera.rotation);
}

/** Processed camera point -> raw camera point (inverse of transformPoint). */
export function inverseTransformPoint(p: Point, camera: CameraTransform): Point {
	const unrotated = inverseRotatePoint(p, camera.rotation);
	return camera.mirrored ? mirrorPoint(unrotated) : unrotated;
}

export function transformLandmarks(
	landmarks: NormalizedLandmark[],
	camera: CameraTransform
): NormalizedLandmark[] {
	return landmarks.map((landmark) => {
		const transformed = transformPoint(landmark, camera);
		return landmark.z === undefined
			? { x: transformed.x, y: transformed.y }
			: { x: transformed.x, y: transformed.y, z: landmark.z };
	});
}

/** Dimensions of the processed frame after rotation. */
export function processedDimensions(
	width: number,
	height: number,
	rotation: CameraRotation
): { width: number; height: number } {
	if (rotation === 90 || rotation === 270) return { width: height, height: width };
	return { width, height };
}

export function distance(a: Point, b: Point): number {
	return Math.hypot(a.x - b.x, a.y - b.y);
}

/** True when every landmark is inside the frame with a safety margin. */
export function landmarksInsideFrame(landmarks: NormalizedLandmark[], margin = 0.02): boolean {
	if (landmarks.length === 0) return false;
	const low = margin;
	const high = 1 - margin;
	return landmarks.every(
		(p) =>
			Number.isFinite(p.x) &&
			Number.isFinite(p.y) &&
			p.x >= low &&
			p.x <= high &&
			p.y >= low &&
			p.y <= high
	);
}
