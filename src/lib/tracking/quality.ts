import type { NormalizedLandmark } from './types';

export const MIN_TRACKING_QUALITY = 0.5;
export const STABILITY_REFERENCE_MS = 300;

export interface TrackingQualityInput {
	landmarks: NormalizedLandmark[];
	fingersExtended: [boolean, boolean, boolean, boolean, boolean];
	gestureStableMs: number;
	/** MediaPipe handedness label confidence. Tie-breaker only, not detection confidence. */
	handednessScore: number;
}

function clamp01(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1, value));
}

/**
 * Derived tracking quality (0..1) used for UI and gating. This is NOT a model confidence.
 * Formula: 0.40 visibility + 0.30 gesture + 0.20 stability + 0.10 handedness label score.
 */
export function computeTrackingQuality(input: TrackingQualityInput): number {
	const total = input.landmarks.length;
	const inside = input.landmarks.filter((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1).length;
	const visibilityScore = total > 0 ? inside / total : 0;
	const extended = input.fingersExtended.filter(Boolean).length;
	const gestureScore = extended / 5;
	const stabilityScore = Math.min(1, Math.max(0, input.gestureStableMs) / STABILITY_REFERENCE_MS);
	const handednessScore = clamp01(input.handednessScore);
	return 0.4 * visibilityScore + 0.3 * gestureScore + 0.2 * stabilityScore + 0.1 * handednessScore;
}
