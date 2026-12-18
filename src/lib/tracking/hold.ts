import { HOLD_DT_CLAMP_MS } from '../domain/ceremony';
import type { ActivationStatus } from '../domain/types';

export interface HoldResult {
	status: ActivationStatus;
	accumulatedMs: number;
	progress: number;
	holdComplete: boolean;
}

export interface HoldZoneInput {
	allRequiredValid: boolean;
	anyGrace: boolean;
}

/**
 * Time-based hold accumulation. Never counts frames: elapsed milliseconds drive progress,
 * so low or high inference FPS changes smoothness but not the hold duration.
 * - valid: accumulate clamp(dt, 0, 250)
 * - grace: pause and keep accumulated progress
 * - invalid: reset to zero
 */
export class HoldAccumulator {
	private accumulatedMs = 0;
	private holdComplete = false;
	private lastTickAt: number | undefined;
	private status: ActivationStatus = 'invalid';

	reset(): void {
		this.accumulatedMs = 0;
		this.holdComplete = false;
		this.lastTickAt = undefined;
		this.status = 'invalid';
	}

	update(now: number, holdDurationMs: number, zones: HoldZoneInput): HoldResult {
		if (zones.allRequiredValid && !zones.anyGrace) {
			const dt =
				this.lastTickAt === undefined
					? 0
					: Math.min(HOLD_DT_CLAMP_MS, Math.max(0, now - this.lastTickAt));
			this.accumulatedMs += dt;
			this.lastTickAt = now;
			this.status = 'valid';
			const duration = Math.max(1, holdDurationMs);
			if (!this.holdComplete && this.accumulatedMs >= duration) {
				this.holdComplete = true;
			}
			return {
				status: this.status,
				accumulatedMs: this.accumulatedMs,
				progress: Math.min(1, this.accumulatedMs / duration),
				holdComplete: this.holdComplete
			};
		}

		if (zones.anyGrace) {
			// Tracking loss inside tolerance: pause, keep progress (and latched completion).
			this.lastTickAt = now;
			this.status = 'grace';
			const duration = Math.max(1, holdDurationMs);
			return {
				status: this.status,
				accumulatedMs: this.accumulatedMs,
				progress: Math.min(1, this.accumulatedMs / duration),
				holdComplete: this.holdComplete
			};
		}

		this.reset();
		return { status: 'invalid', accumulatedMs: 0, progress: 0, holdComplete: false };
	}

	snapshot(holdDurationMs: number): HoldResult {
		const duration = Math.max(1, holdDurationMs);
		return {
			status: this.status,
			accumulatedMs: this.accumulatedMs,
			progress: Math.min(1, this.accumulatedMs / duration),
			holdComplete: this.holdComplete
		};
	}
}
