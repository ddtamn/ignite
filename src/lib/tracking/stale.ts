import type { TrackingFrame, TrackingSource } from './types';

export type FrameRejectReason =
	'source-mismatch' | 'stale-generation' | 'out-of-order' | 'stale-age' | 'invalid-timestamp';

export type FrameGuardResult = { ok: true } | { ok: false; reason: FrameRejectReason };

/**
 * Stale result guard (HAND-TRACKING §11A). Rejects frames from the wrong mode/source,
 * old camera generations, older-than-allowed results and non-monotonic timestamps.
 */
export class FrameGuard {
	private activeSource: TrackingSource = 'mediapipe';
	private activeGeneration: number | null = null;
	private minGeneration = 0;
	private lastAcceptedCaptureMs = -Infinity;

	get source(): TrackingSource {
		return this.activeSource;
	}

	get generation(): number | null {
		return this.activeGeneration;
	}

	setSource(source: TrackingSource): void {
		if (this.activeSource === source) return;
		this.activeSource = source;
		this.invalidateGeneration();
	}

	/** Rejects all frames of the current generation until a newer generation arrives. */
	invalidateGeneration(): void {
		if (this.activeGeneration !== null) {
			this.minGeneration = Math.max(this.minGeneration, this.activeGeneration + 1);
		}
		this.lastAcceptedCaptureMs = -Infinity;
	}

	reset(): void {
		this.lastAcceptedCaptureMs = -Infinity;
	}

	accept(frame: TrackingFrame, now: number, maxResultAgeMs: number): FrameGuardResult {
		if (frame.source !== this.activeSource) return { ok: false, reason: 'source-mismatch' };
		if (frame.generation < this.minGeneration) return { ok: false, reason: 'stale-generation' };
		if (this.activeGeneration === null || frame.generation > this.activeGeneration) {
			this.activeGeneration = frame.generation;
			this.lastAcceptedCaptureMs = -Infinity;
		} else if (frame.generation < this.activeGeneration) {
			return { ok: false, reason: 'stale-generation' };
		}

		const age = now - frame.captureTimestampMs;
		if (!Number.isFinite(age) || age < -1000) return { ok: false, reason: 'invalid-timestamp' };
		if (age > maxResultAgeMs) return { ok: false, reason: 'stale-age' };
		if (frame.captureTimestampMs <= this.lastAcceptedCaptureMs) {
			return { ok: false, reason: 'out-of-order' };
		}

		this.lastAcceptedCaptureMs = frame.captureTimestampMs;
		return { ok: true };
	}
}
