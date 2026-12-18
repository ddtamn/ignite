export const MAX_STABILITY_INTERVAL_MS = 150;
export const REQUIRED_VALID_RESULTS = 3;
export const REQUIRED_INVALID_RESULTS = 2;

export interface StabilityResult {
	openPalm: boolean;
	gestureStableMs: number;
	validStreak: number;
	invalidStreak: number;
}

export class OpenPalmStabilizer {
	private stable = false;
	private validStreak = 0;
	private invalidStreak = 0;
	private firstValidAt: number | undefined;
	private lastTimestampMs: number | undefined;

	reset(): void {
		this.stable = false;
		this.validStreak = 0;
		this.invalidStreak = 0;
		this.firstValidAt = undefined;
		this.lastTimestampMs = undefined;
	}

	/**
	 * Temporal validation: open palm becomes true after 3 consecutive valid geometry results
	 * within 150 ms intervals, and false after 2 consecutive failures.
	 */
	update(geometryValid: boolean, timestampMs: number): StabilityResult {
		if (
			this.lastTimestampMs !== undefined &&
			timestampMs - this.lastTimestampMs > MAX_STABILITY_INTERVAL_MS
		) {
			this.reset();
		}
		this.lastTimestampMs = timestampMs;

		if (geometryValid) {
			this.validStreak += 1;
			this.invalidStreak = 0;
			if (this.firstValidAt === undefined) this.firstValidAt = timestampMs;
			if (this.validStreak >= REQUIRED_VALID_RESULTS) this.stable = true;
		} else {
			this.invalidStreak += 1;
			this.validStreak = 0;
			if (this.stable) {
				if (this.invalidStreak >= REQUIRED_INVALID_RESULTS) {
					this.stable = false;
					this.firstValidAt = undefined;
				}
			} else {
				this.firstValidAt = undefined;
			}
		}

		return {
			openPalm: this.stable,
			gestureStableMs:
				this.stable && this.firstValidAt !== undefined
					? Math.max(0, timestampMs - this.firstValidAt)
					: 0,
			validStreak: this.validStreak,
			invalidStreak: this.invalidStreak
		};
	}
}
