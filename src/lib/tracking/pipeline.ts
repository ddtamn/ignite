import type { CalibrationProfile, CameraSettings } from '../domain/types';
import { ActivationEngine, type ActivationSnapshot } from '../engines/activation';
import { type EvaluatedHand, HandTracker, type TrackedHand } from './continuity';
import { processedDimensions, transformLandmarks } from './geometry';
import { evaluateOpenPalm } from './gesture';
import type { HoldResult } from './hold';
import { MIN_TRACKING_QUALITY } from './quality';
import { FrameGuard, type FrameRejectReason } from './stale';
import type { TrackingFrame, TrackingSource } from './types';
import type { ZoneState } from './zones';

export interface PipelineInit {
	source?: TrackingSource;
	calibration: CalibrationProfile;
	camera: CameraSettings;
	holdDurationMs?: number;
	graceMs?: number;
	minTrackingQuality?: number;
}

export interface PipelineResult {
	accepted: boolean;
	rejectReason?: FrameRejectReason;
	now: number;
	frame?: TrackingFrame;
	/** Hands detected in the latest accepted frame (for overlay rendering). */
	hands: TrackedHand[];
	zones: ZoneState[];
	allRequiredValid: boolean;
	anyGrace: boolean;
	validHandCount: number;
	handAssignments: Record<string, string>;
	lostTrackerIds: string[];
	hold: HoldResult;
}

/**
 * Pure post-processing + activation logic pipeline. Applies:
 * stale/source guard -> mirror/rotation -> open palm + stability -> continuity + smoothing ->
 * interaction rect mapping + zone assignment -> time-based hold accumulation.
 */
export class TrackingPipeline {
	private guard = new FrameGuard();
	private tracker = new HandTracker();
	private activation: ActivationEngine;
	private knownHands = new Map<string, TrackedHand>();
	private currentHands: TrackedHand[] = [];
	private lastSnapshot: ActivationSnapshot;
	private lastGeneration: number | null = null;
	private lastFrameAt: number | undefined;

	private source: TrackingSource;
	private calibration: CalibrationProfile;
	private camera: CameraSettings;
	private holdDurationMs: number;
	private graceMs: number;
	private minTrackingQuality: number;

	constructor(init: PipelineInit) {
		this.source = init.source ?? 'mediapipe';
		this.calibration = init.calibration;
		this.camera = init.camera;
		this.holdDurationMs = init.holdDurationMs ?? 3000;
		this.graceMs = init.graceMs ?? 300;
		this.minTrackingQuality = init.minTrackingQuality ?? MIN_TRACKING_QUALITY;
		this.guard.setSource(this.source);
		this.activation = new ActivationEngine({
			calibration: this.calibration,
			minPalmSize: this.camera.minPalmSize,
			maxInferenceFps: this.camera.maxInferenceFps,
			holdDurationMs: this.holdDurationMs,
			graceMs: this.graceMs,
			minTrackingQuality: this.minTrackingQuality
		});
		this.lastSnapshot = this.activation.update([], 0);
	}

	getSource(): TrackingSource {
		return this.source;
	}

	private clearRuntimeState(): void {
		this.tracker.reset();
		this.activation.reset();
		this.knownHands.clear();
		this.currentHands = [];
		this.lastSnapshot = this.activation.update([], 0);
		this.lastFrameAt = undefined;
	}

	/** Clears trackers, bindings and hold; current-generation results become stale. */
	reset(blockGeneration = true): void {
		this.clearRuntimeState();
		if (blockGeneration) this.guard.invalidateGeneration();
		this.lastGeneration = null;
	}

	setSource(source: TrackingSource): void {
		if (this.source === source) return;
		this.source = source;
		this.guard.setSource(source);
		this.clearRuntimeState();
		this.lastGeneration = null;
	}

	setCalibration(calibration: CalibrationProfile): void {
		this.calibration = calibration;
		this.activation.setCalibration(calibration);
	}

	setCameraSettings(settings: CameraSettings): void {
		this.camera = settings;
		this.activation.setMinPalmSize(settings.minPalmSize);
		this.activation.setMaxInferenceFps(settings.maxInferenceFps);
	}

	setHoldDuration(ms: number): void {
		this.holdDurationMs = ms;
		this.activation.setHoldDuration(ms);
	}

	setGraceMs(ms: number): void {
		this.graceMs = ms;
		this.activation.setGraceMs(ms);
	}

	resetHold(): void {
		this.activation.resetHold();
	}

	private get trackerTimeoutMs(): number {
		return Math.max(300, this.graceMs + 100);
	}

	private buildResult(
		accepted: boolean,
		now: number,
		rejectReason?: FrameRejectReason,
		frame?: TrackingFrame
	): PipelineResult {
		return {
			accepted,
			rejectReason,
			now,
			frame,
			hands: this.currentHands,
			zones: this.lastSnapshot.zones,
			allRequiredValid: this.lastSnapshot.allRequiredValid,
			anyGrace: this.lastSnapshot.anyGrace,
			validHandCount: this.lastSnapshot.validHandCount,
			handAssignments: this.lastSnapshot.handAssignments,
			lostTrackerIds: this.lastSnapshot.lostTrackerIds,
			hold: this.lastSnapshot.hold
		};
	}

	private applyTick(now: number): PipelineResult {
		// Drop tracker state that has been gone longer than the grace tolerance.
		for (const [id, hand] of this.knownHands) {
			if (now - hand.lastSeenAt > this.trackerTimeoutMs) this.knownHands.delete(id);
		}
		const snapshot = this.activation.update([...this.knownHands.values()], now);
		this.lastSnapshot = snapshot;
		return {
			accepted: true,
			now,
			hands: this.currentHands,
			zones: snapshot.zones,
			allRequiredValid: snapshot.allRequiredValid,
			anyGrace: snapshot.anyGrace,
			validHandCount: snapshot.validHandCount,
			handAssignments: snapshot.handAssignments,
			lostTrackerIds: snapshot.lostTrackerIds,
			hold: snapshot.hold
		};
	}

	/** Advance grace timers and hold progress without processing a new frame. */
	tick(now: number): PipelineResult {
		return this.applyTick(now);
	}

	process(frame: TrackingFrame, now: number): PipelineResult {
		const accepted = this.guard.accept(frame, now, this.camera.maxResultAgeMs);
		if (!accepted.ok) {
			return this.buildResult(false, now, accepted.reason);
		}

		if (this.lastGeneration === null || frame.generation !== this.lastGeneration) {
			this.clearRuntimeState();
			this.lastGeneration = frame.generation;
		}

		const dims = processedDimensions(frame.imageWidth, frame.imageHeight, this.camera.rotation);
		const aspect = dims.width > 0 && dims.height > 0 ? dims.width / dims.height : 1;

		const evaluated: EvaluatedHand[] = frame.hands.map((raw) => {
			const landmarks = transformLandmarks(raw.landmarks, this.camera);
			const analysis = evaluateOpenPalm(landmarks, aspect, {
				minPalmSize: this.camera.minPalmSize
			});
			return { raw, landmarks, analysis, aspect };
		});

		const tracked = this.tracker.update(
			evaluated,
			frame.captureTimestampMs,
			this.calibration.smoothing,
			this.trackerTimeoutMs
		);
		for (const hand of tracked) this.knownHands.set(hand.trackerId, hand);
		this.currentHands = tracked;
		this.lastFrameAt = now;

		const result = this.applyTick(now);
		result.frame = frame;
		return result;
	}

	/** Last accepted frame timestamp, used by diagnostics to detect a stalled stream. */
	getLastFrameAt(): number | undefined {
		return this.lastFrameAt;
	}
}
