import { createInitialCeremonyState, reduceCeremony, setCeremonyMode } from '../domain/ceremony';
import { createId } from '../domain/ids';
import type {
	ActivationMode,
	ActivationStatus,
	CeremonyConfig,
	CeremonyEffect,
	CeremonyError,
	CeremonyEvent,
	CeremonyResult,
	CeremonyState
} from '../domain/types';
import { InternalLog, type InternalLogEntry } from './internal-log';

export interface CeremonyEngineOptions {
	sessionId?: string;
	config: CeremonyConfig;
	eventReady?: boolean;
	providerRunning?: boolean;
}

/**
 * Stateful ceremony engine. Wraps the pure FSM reducer, owns the internal
 * diagnostic log (max 200 entries, never sent to the display) and exposes
 * explicit operator commands.
 */
export class CeremonyEngine {
	private state: CeremonyState;
	private config: CeremonyConfig;
	private eventReady: boolean;
	private providerRunning: boolean;
	private lastNow = 0;
	private log = new InternalLog();
	private listeners = new Set<(result: CeremonyResult, previous: CeremonyState) => void>();

	constructor(options: CeremonyEngineOptions) {
		const sessionId = options.sessionId ?? createId('sess');
		this.config = { ...options.config };
		this.eventReady = options.eventReady ?? true;
		this.providerRunning = options.providerRunning ?? false;
		this.state = createInitialCeremonyState(sessionId, this.config.mode);
	}

	getState(): CeremonyState {
		return { ...this.state };
	}

	/** Restore only an already committed state after a same-tab Display reload. */
	restoreCommittedState(state: CeremonyState, now: number): boolean {
		if (!['COUNTDOWN', 'LAUNCHING', 'REVEALED'].includes(state.name)) return false;
		if (state.sessionId !== this.state.sessionId) return false;
		if (state.name !== 'COUNTDOWN' && !state.launchId) return false;
		this.providerRunning = false;
		this.config = { ...this.config, mode: state.mode };
		this.state = { ...state, lastTickAt: now };
		this.lastNow = now;
		this.log.add({ at: now, level: 'info', code: 'committed-state-restored', state: state.name });
		return true;
	}

	getConfig(): CeremonyConfig {
		return { ...this.config };
	}

	getSessionId(): string {
		return this.state.sessionId;
	}

	get isEventReady(): boolean {
		return this.eventReady;
	}

	get isProviderRunning(): boolean {
		return this.providerRunning;
	}

	getLog(): InternalLogEntry[] {
		return this.log.entriesSnapshot();
	}

	onChange(cb: (result: CeremonyResult, previous: CeremonyState) => void): () => void {
		this.listeners.add(cb);
		return () => this.listeners.delete(cb);
	}

	setEventReady(ready: boolean): void {
		this.eventReady = ready;
	}

	/**
	 * Update provider availability. When it becomes running while ARMED in a
	 * non-manual mode, the engine emits PROVIDER_STARTED so the FSM enters TRACKING.
	 * When it stops while tracking/holding, PROVIDER_STOPPED arms the fail-safe path.
	 */
	setProviderRunning(running: boolean, now = this.lastNow): CeremonyResult | undefined {
		const wasRunning = this.providerRunning;
		this.providerRunning = running;
		if (running === wasRunning) return undefined;
		if (running && this.state.name === 'ARMED' && this.state.mode !== 'manual') {
			return this.process({ type: 'PROVIDER_STARTED' }, now);
		}
		if (!running && this.state.name !== 'READY' && this.state.mode !== 'manual') {
			return this.process({ type: 'PROVIDER_STOPPED' }, now);
		}
		return undefined;
	}

	/**
	 * Apply config changes only while IDLE/READY; safety-relevant changes during
	 * an active run are rejected and logged.
	 */
	updateConfig(next: CeremonyConfig, now = this.lastNow): boolean {
		if (this.state.name !== 'IDLE' && this.state.name !== 'READY') {
			this.log.add({
				at: now,
				level: 'warn',
				code: 'config-change-rejected',
				state: this.state.name
			});
			return false;
		}
		const nextMode = next.mode;
		this.config = { ...next, mode: this.state.mode };
		if (this.state.name === 'READY' && nextMode !== this.state.mode) {
			this.setMode(nextMode, now);
		}
		return true;
	}

	setMode(mode: ActivationMode, now = this.lastNow): CeremonyResult {
		const prev = this.state;
		const result = setCeremonyMode(prev, mode, now);
		this.state = result.state;
		this.lastNow = now;
		if (result.changed) {
			this.config = { ...this.config, mode: result.state.mode };
			this.record(prev, result, now);
		} else {
			this.recordRejected(result, now);
		}
		return result;
	}

	process(event: CeremonyEvent, now = this.lastNow): CeremonyResult {
		const at = event.type === 'TICK' ? event.now : now;
		const prev = this.state;
		const result = reduceCeremony(prev, event, {
			now: at,
			config: this.config,
			eventReady: this.eventReady,
			providerRunning: this.providerRunning
		});
		this.state = result.state;
		this.lastNow = at;
		if (result.changed) this.record(prev, result, at);
		else this.recordRejected(result, at);
		return result;
	}

	tick(now: number, activation?: ActivationStatus): CeremonyResult {
		return this.process(
			{ type: 'TICK', now, activation: activation ? { status: activation } : undefined },
			now
		);
	}

	boot(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'BOOT' }, now);
	}

	configReady(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'CONFIG_READY' }, now);
	}

	retry(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'RETRY' }, now);
	}

	bootFailed(error: CeremonyError | undefined, now = this.lastNow): CeremonyResult {
		return this.process(error ? { type: 'BOOT_FAILED', error } : { type: 'BOOT_FAILED' }, now);
	}

	arm(now = this.lastNow): CeremonyResult {
		const armed = this.process({ type: 'ARM' }, now);
		if (
			armed.changed &&
			armed.state.name === 'ARMED' &&
			armed.state.mode !== 'manual' &&
			this.providerRunning
		) {
			return this.process({ type: 'PROVIDER_STARTED' }, now);
		}
		return armed;
	}

	disarm(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'DISARM' }, now);
	}

	startCountdown(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'START_COUNTDOWN' }, now);
	}

	confirmLaunch(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'CONFIRM_LAUNCH' }, now);
	}

	triggerLaunch(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'TRIGGER_LAUNCH' }, now);
	}

	cancelCountdown(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'CANCEL_COUNTDOWN' }, now);
	}

	reset(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'RESET' }, now);
	}

	emergencyStop(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'EMERGENCY_STOP' }, now);
	}

	trackingFault(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'TRACKING_FAULT' }, now);
	}

	fault(error: CeremonyError, now = this.lastNow): CeremonyResult {
		return this.process({ type: 'FAULT', error }, now);
	}

	launchComplete(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'LAUNCH_COMPLETE' }, now);
	}

	resetComplete(now = this.lastNow): CeremonyResult {
		return this.process({ type: 'RESET_COMPLETE' }, now);
	}

	private record(prev: CeremonyState, result: CeremonyResult, at: number): void {
		if (prev.name !== result.state.name) {
			this.log.add({
				at,
				level: 'info',
				code: `transition:${prev.name}->${result.state.name}`,
				state: result.state.name
			});
		}
		this.recordEffectLogs(result.effects, at, result.state.name);
		for (const cb of this.listeners) cb(result, prev);
	}

	private recordRejected(result: CeremonyResult, at: number): void {
		this.recordEffectLogs(result.effects, at, result.state.name);
	}

	private recordEffectLogs(
		effects: CeremonyEffect[],
		at: number,
		state: CeremonyState['name']
	): void {
		for (const effect of effects) {
			if (effect.type !== 'log' || !effect.code) continue;
			this.log.add({
				at,
				level: effect.level === 'warn' ? 'warn' : 'info',
				code: effect.code,
				state
			});
		}
	}
}
