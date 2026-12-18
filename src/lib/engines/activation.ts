import type { ActivationStatus, CalibrationProfile } from '../domain/types';
import type { TrackedHand } from '../tracking/continuity';
import { HoldAccumulator, type HoldResult } from '../tracking/hold';
import { DISPLAY_ASPECT } from '../tracking/mapping';
import { MIN_TRACKING_QUALITY } from '../tracking/quality';
import { ZoneAssignmentEngine, type ZoneSnapshot } from '../tracking/zones';

export interface ActivationEngineOptions {
	calibration: CalibrationProfile;
	minPalmSize?: number;
	maxInferenceFps?: number;
	holdDurationMs?: number;
	graceMs?: number;
	minTrackingQuality?: number;
	aspect?: number;
}

export interface ActivationSnapshot extends ZoneSnapshot {
	/** 'valid' only when every configured zone has a fresh, eligible, non-grace hand. */
	status: ActivationStatus;
	hold: HoldResult;
}

/**
 * Pure activation engine: filters tracked hands, maps them to display space, binds zones
 * one-to-one with grace, and accumulates the hold timer from monotonic time.
 * It never changes ceremony state directly; the ceremony engine consumes `status`.
 */
export class ActivationEngine {
	private zoneEngine = new ZoneAssignmentEngine();
	private hold = new HoldAccumulator();
	private calibration: CalibrationProfile;
	private minPalmSize: number;
	private maxInferenceFps: number;
	private holdDurationMs: number;
	private graceMs: number;
	private minTrackingQuality: number;
	private aspect: number;

	constructor(options: ActivationEngineOptions) {
		this.calibration = options.calibration;
		this.minPalmSize = options.minPalmSize ?? 0.05;
		this.maxInferenceFps = options.maxInferenceFps ?? 30;
		this.holdDurationMs = options.holdDurationMs ?? 3000;
		this.graceMs = options.graceMs ?? 300;
		this.minTrackingQuality = options.minTrackingQuality ?? MIN_TRACKING_QUALITY;
		this.aspect = options.aspect ?? DISPLAY_ASPECT;
	}

	private get staleAfterMs(): number {
		return Math.max(50, 2000 / Math.max(1, this.maxInferenceFps));
	}

	reset(): void {
		this.zoneEngine.reset();
		this.hold.reset();
	}

	resetHold(): void {
		this.hold.reset();
	}

	setCalibration(calibration: CalibrationProfile): void {
		this.calibration = calibration;
	}

	setMinPalmSize(minPalmSize: number): void {
		this.minPalmSize = minPalmSize;
	}

	setMaxInferenceFps(maxInferenceFps: number): void {
		this.maxInferenceFps = maxInferenceFps;
	}

	setHoldDuration(holdDurationMs: number): void {
		this.holdDurationMs = holdDurationMs;
	}

	setGraceMs(graceMs: number): void {
		this.graceMs = graceMs;
	}

	setMinTrackingQuality(minTrackingQuality: number): void {
		this.minTrackingQuality = minTrackingQuality;
	}

	update(hands: TrackedHand[], now: number): ActivationSnapshot {
		const zones = this.zoneEngine.update(hands, {
			interactionRect: this.calibration.interactionRect,
			zones: this.calibration.zones,
			graceMs: this.graceMs,
			staleAfterMs: this.staleAfterMs,
			minPalmSize: this.minPalmSize,
			now,
			aspect: this.aspect,
			minTrackingQuality: this.minTrackingQuality
		});
		const hold = this.hold.update(now, this.holdDurationMs, {
			allRequiredValid: zones.allRequiredValid,
			anyGrace: zones.anyGrace
		});
		let status: ActivationStatus = 'invalid';
		if (zones.allRequiredValid && !zones.anyGrace) status = 'valid';
		else if (zones.anyGrace) status = 'grace';
		return { ...zones, status, hold };
	}
}
