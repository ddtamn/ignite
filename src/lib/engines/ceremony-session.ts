import type {
	ActivationMode,
	ActivationStatus,
	CalibrationProfile,
	CameraSettings,
	CeremonyConfig,
	CeremonyResult,
	CeremonyState
} from '../domain/types';
import { type PipelineResult, TrackingPipeline } from '../tracking/pipeline';
import type { TrackingFrame, TrackingSource } from '../tracking/types';
import { CeremonyEngine } from './ceremony';
import type { InternalLogEntry } from './internal-log';

export interface CeremonySessionOptions {
	sessionId?: string;
	calibration: CalibrationProfile;
	camera: CameraSettings;
	config: CeremonyConfig;
	source?: TrackingSource;
	eventReady?: boolean;
	providerRunning?: boolean;
}

export interface SessionStepResult {
	pipeline: PipelineResult;
	activation: ActivationStatus;
	ceremony: CeremonyResult;
}

/**
 * Integration runtime for Phase 3: TrackingPipeline (source/stale guard, gesture,
 * continuity, mapping, zone binding, grace) -> activation status -> CeremonyEngine FSM.
 * Pure TypeScript so it can be tested end-to-end in Node with synthetic frames.
 */
export class CeremonySession {
	readonly pipeline: TrackingPipeline;
	readonly ceremony: CeremonyEngine;
	private lastActivation: ActivationStatus = 'invalid';
	private lastPipeline: PipelineResult;

	constructor(options: CeremonySessionOptions) {
		this.pipeline = new TrackingPipeline({
			source: options.source ?? 'simulated',
			calibration: options.calibration,
			camera: options.camera,
			holdDurationMs: options.config.holdDurationMs,
			graceMs: options.config.graceMs
		});
		this.ceremony = new CeremonyEngine({
			sessionId: options.sessionId,
			config: options.config,
			eventReady: options.eventReady ?? true,
			providerRunning: options.providerRunning ?? false
		});
		this.lastPipeline = this.pipeline.tick(0);
	}

	private static activationOf(result: PipelineResult): ActivationStatus {
		if (result.allRequiredValid && !result.anyGrace) return 'valid';
		if (result.anyGrace) return 'grace';
		return 'invalid';
	}

	initialize(now: number): CeremonyResult {
		this.ceremony.boot(now);
		return this.ceremony.configReady(now);
	}

	getActivationStatus(): ActivationStatus {
		return this.lastActivation;
	}

	getLastPipelineResult(): PipelineResult {
		return this.lastPipeline;
	}

	getState(): CeremonyState {
		return this.ceremony.getState();
	}

	restoreCommittedState(state: CeremonyState, now: number): boolean {
		if (!this.ceremony.restoreCommittedState(state, now)) return false;
		this.pipeline.reset(false);
		this.lastPipeline = this.pipeline.tick(now);
		this.lastActivation = 'invalid';
		return true;
	}

	getLog(): InternalLogEntry[] {
		return this.ceremony.getLog();
	}

	setProviderRunning(running: boolean, now: number): CeremonyResult | undefined {
		const result = this.ceremony.setProviderRunning(running, now);
		if (result) this.applyEffects(result);
		return result;
	}

	setCalibration(calibration: CalibrationProfile): void {
		this.pipeline.setCalibration(calibration);
	}

	setCameraSettings(settings: CameraSettings): void {
		this.pipeline.setCameraSettings(settings);
	}

	setSource(source: TrackingSource): void {
		this.pipeline.setSource(source);
		this.lastPipeline = this.pipeline.tick(performance.now());
		this.lastActivation = 'invalid';
	}

	setHoldDurationMs(ms: number): void {
		this.pipeline.setHoldDuration(ms);
	}

	setGraceMs(ms: number): void {
		this.pipeline.setGraceMs(ms);
	}

	applyEffects(result: CeremonyResult): void {
		if (result.effects.some((effect) => effect.type === 'reset-activation')) {
			this.pipeline.reset(false);
		}
	}

	processFrame(frame: TrackingFrame, now: number): SessionStepResult {
		const pipeline = this.pipeline.process(frame, now);
		// A rejected frame (stale/out-of-order/wrong source) must never credit hold progress,
		// even when the last accepted snapshot was fully valid.
		const activation: ActivationStatus = pipeline.accepted
			? CeremonySession.activationOf(pipeline)
			: pipeline.anyGrace
				? 'grace'
				: 'invalid';
		this.lastPipeline = pipeline;
		this.lastActivation = activation;
		const ceremony = this.ceremony.tick(now, activation);
		this.applyEffects(ceremony);
		return { pipeline, activation, ceremony };
	}

	tick(now: number): SessionStepResult {
		const pipeline = this.pipeline.tick(now);
		const activation = CeremonySession.activationOf(pipeline);
		this.lastPipeline = pipeline;
		this.lastActivation = activation;
		const ceremony = this.ceremony.tick(now, activation);
		this.applyEffects(ceremony);
		return { pipeline, activation, ceremony };
	}

	arm(now: number): CeremonyResult {
		const result = this.ceremony.arm(now);
		this.applyEffects(result);
		return result;
	}

	disarm(now: number): CeremonyResult {
		const result = this.ceremony.disarm(now);
		this.applyEffects(result);
		return result;
	}

	setMode(mode: ActivationMode, now: number): CeremonyResult {
		const result = this.ceremony.setMode(mode, now);
		this.pipeline.reset(false);
		return result;
	}

	confirmLaunch(now: number): CeremonyResult {
		const result = this.ceremony.confirmLaunch(now);
		this.applyEffects(result);
		return result;
	}

	triggerLaunch(now: number): CeremonyResult {
		const result = this.ceremony.triggerLaunch(now);
		this.applyEffects(result);
		return result;
	}

	startCountdown(now: number): CeremonyResult {
		const result = this.ceremony.startCountdown(now);
		this.applyEffects(result);
		return result;
	}

	cancelCountdown(now: number): CeremonyResult {
		const result = this.ceremony.cancelCountdown(now);
		this.applyEffects(result);
		return result;
	}

	reset(now: number): CeremonyResult {
		const result = this.ceremony.reset(now);
		this.applyEffects(result);
		return result;
	}

	emergencyStop(now: number): CeremonyResult {
		const result = this.ceremony.emergencyStop(now);
		this.pipeline.reset(false);
		return result;
	}

	trackingFault(now: number): CeremonyResult {
		const result = this.ceremony.trackingFault(now);
		this.pipeline.reset(false);
		return result;
	}

	updateConfig(next: CeremonyConfig, now: number): boolean {
		const applied = this.ceremony.updateConfig(next, now);
		if (applied) {
			const cfg = this.ceremony.getConfig();
			this.pipeline.setHoldDuration(cfg.holdDurationMs);
			this.pipeline.setGraceMs(cfg.graceMs);
		}
		return applied;
	}
}
