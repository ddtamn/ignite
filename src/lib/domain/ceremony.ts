import type {
	CeremonyContext,
	CeremonyEffect,
	CeremonyEvent,
	CeremonyResult,
	CeremonyState,
	CeremonyStateName
} from './types';

export const TICK_GAP_MS = 1000;
export const HOLD_DT_CLAMP_MS = 250;

const ACTIVE_STATES: CeremonyStateName[] = [
	'READY',
	'ARMED',
	'TRACKING',
	'HOLDING',
	'COUNTDOWN',
	'LAUNCHING',
	'REVEALED',
	'RESETTING'
];
const DISARMABLE: CeremonyStateName[] = ['ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN'];
const RESETTABLE_LIVE: CeremonyStateName[] = ['ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN'];

export function createInitialCeremonyState(
	sessionId: string,
	mode: CeremonyState['mode']
): CeremonyState {
	return {
		name: 'IDLE',
		mode,
		sessionId,
		launchSeq: 0,
		holdAccumulatedMs: 0,
		holdProgress: 0,
		holdComplete: false
	};
}

function unchanged(state: CeremonyState, code?: string): CeremonyResult {
	const effects: CeremonyEffect[] = [];
	if (code) effects.push({ type: 'log', level: 'warn', code });
	return { state, effects, changed: false };
}

function changed(
	state: CeremonyState,
	effects: CeremonyEffect[],
	lastTickAt: number
): CeremonyResult {
	return {
		state: { ...state, lastTickAt },
		effects: [{ type: 'publish' }, ...effects],
		changed: true
	};
}

/** Clear per-run fields but keep mode, session, launch sequence counter. */
function baseFields(state: CeremonyState, name: CeremonyStateName): CeremonyState {
	return {
		name,
		mode: state.mode,
		sessionId: state.sessionId,
		launchSeq: state.launchSeq,
		holdAccumulatedMs: 0,
		holdProgress: 0,
		holdComplete: false
	};
}

function toReady(state: CeremonyState): CeremonyState {
	return baseFields(state, 'READY');
}

function toArmed(state: CeremonyState, now: number): CeremonyState {
	return { ...baseFields(state, 'ARMED'), armedAt: now, lastTickAt: now };
}

function toTracking(state: CeremonyState): CeremonyState {
	return { ...baseFields(state, 'TRACKING'), armedAt: state.armedAt };
}

function withCountdown(state: CeremonyState, now: number, durationMs: number): CeremonyState {
	return {
		...state,
		name: 'COUNTDOWN',
		holdComplete: state.holdComplete,
		countdownStartedAt: now,
		countdownRemainingMs: durationMs,
		countdownLastSecond: Math.ceil(durationMs / 1000)
	};
}

function withLaunching(state: CeremonyState, now: number): CeremonyState {
	const launchSeq = state.launchSeq + 1;
	return {
		...state,
		name: 'LAUNCHING',
		launchSeq,
		launchId: `${state.sessionId}-L${launchSeq}`,
		launchStartedAt: now,
		countdownStartedAt: undefined,
		countdownRemainingMs: undefined,
		countdownLastSecond: undefined,
		revealStartedAt: undefined
	};
}

function resolveLaunch(
	state: CeremonyState,
	now: number,
	videoReveal: boolean
): { state: CeremonyState; effects: CeremonyEffect[] } {
	const launching = withLaunching(state, now);
	if (!videoReveal) {
		return { state: launching, effects: [{ type: 'cue', cue: 'launch-impact' }] };
	}
	return {
		state: {
			...launching,
			name: 'REVEALED',
			launchStartedAt: undefined,
			revealStartedAt: now
		},
		effects: []
	};
}

function resolveAfterHold(
	state: CeremonyState,
	now: number,
	ctx: CeremonyContext
): {
	state: CeremonyState;
	effects: CeremonyEffect[];
} {
	if (!ctx.config.countdownEnabled) {
		return resolveLaunch(state, now, ctx.config.videoReveal);
	}
	return { state: withCountdown(state, now, ctx.config.countdownDurationMs), effects: [] };
}

export function setCeremonyMode(
	state: CeremonyState,
	mode: CeremonyState['mode'],
	now: number
): CeremonyResult {
	if (state.name !== 'READY' || state.mode === mode)
		return unchanged(state, 'mode-change-rejected');
	return {
		state: { ...state, mode, lastTickAt: now },
		effects: [{ type: 'publish' }],
		changed: true
	};
}

export function reduceCeremony(
	state: CeremonyState,
	event: CeremonyEvent,
	ctx: CeremonyContext
): CeremonyResult {
	const now = event.type === 'TICK' ? event.now : ctx.now;
	const cfg = ctx.config;

	switch (event.type) {
		case 'BOOT': {
			if (state.name !== 'IDLE') return unchanged(state, 'boot-ignored');
			return changed({ ...state, name: 'PREPARING', error: undefined }, [], now);
		}
		case 'RETRY': {
			if (state.name !== 'ERROR') return unchanged(state, 'retry-ignored');
			return changed({ ...state, name: 'PREPARING', error: undefined }, [], now);
		}
		case 'CONFIG_READY': {
			if (state.name !== 'PREPARING') return unchanged(state, 'config-ready-ignored');
			return changed(toReady(state), [], now);
		}
		case 'BOOT_FAILED': {
			if (state.name !== 'PREPARING' && state.name !== 'ERROR') {
				return unchanged(state, 'boot-failed-ignored');
			}
			const error = event.error ?? {
				code: 'BOOT_FAILED',
				message: 'Failed to load event configuration or runtime assets.',
				recoverable: true
			};
			return changed(
				{ ...state, name: 'ERROR', error },
				[
					{ type: 'reset-activation' },
					{ type: 'cue', cue: 'emergency-stop' },
					{ type: 'log', level: 'warn', code: 'boot-failed' }
				],
				now
			);
		}
		case 'FAULT': {
			if (state.name === 'ERROR') return unchanged(state, 'fault-ignored');
			return changed(
				{ ...baseFields(state, 'ERROR'), error: event.error, lastTickAt: now },
				[
					{ type: 'reset-activation' },
					{ type: 'cue', cue: 'emergency-stop' },
					{ type: 'log', level: 'warn', code: event.error.code }
				],
				now
			);
		}
		case 'ARM': {
			if (state.name !== 'READY') return unchanged(state, 'arm-wrong-state');
			if (!ctx.eventReady) return unchanged(state, 'arm-event-not-ready');
			if (cfg.mode !== 'manual' && !ctx.providerRunning) {
				return unchanged(state, 'arm-provider-not-running');
			}
			return changed(toArmed(state, now), [], now);
		}
		case 'PROVIDER_STARTED': {
			if (cfg.mode === 'manual' || state.name !== 'ARMED') return unchanged(state);
			return changed({ ...toTracking(state), lastTickAt: now }, [], now);
		}
		case 'PROVIDER_STOPPED': {
			if (cfg.mode === 'manual') return unchanged(state);
			if (state.name === 'TRACKING' || (state.name === 'HOLDING' && !state.holdComplete)) {
				return changed(
					toArmed(state, now),
					[{ type: 'reset-activation' }, { type: 'log', level: 'warn', code: 'provider-stopped' }],
					now
				);
			}
			return unchanged(state);
		}
		case 'TRACKING_FAULT': {
			if (cfg.mode === 'manual') return unchanged(state);
			if (
				state.name === 'ARMED' ||
				state.name === 'TRACKING' ||
				(state.name === 'HOLDING' && !state.holdComplete)
			) {
				return changed(
					toReady(state),
					[
						{ type: 'reset-activation' },
						{ type: 'cue', cue: 'cancel' },
						{ type: 'log', level: 'warn', code: 'tracking-fault' }
					],
					now
				);
			}
			return unchanged(state, 'tracking-fault-ignored');
		}
		case 'START_COUNTDOWN': {
			if (state.name !== 'ARMED' || cfg.mode !== 'manual') {
				return unchanged(state, 'start-countdown-rejected');
			}
			return changed(withCountdown(toArmed(state, now), now, cfg.countdownDurationMs), [], now);
		}
		case 'CONFIRM_LAUNCH': {
			return unchanged(state, 'confirm-launch-obsolete');
		}
		case 'TRIGGER_LAUNCH': {
			if (state.name === 'COUNTDOWN') {
				const launch = resolveLaunch(state, now, cfg.videoReveal);
				return changed(launch.state, launch.effects, now);
			}
			if (cfg.mode === 'manual' && state.name === 'ARMED') {
				const launch = resolveLaunch(state, now, cfg.videoReveal);
				return changed(launch.state, launch.effects, now);
			}
			return unchanged(state, 'duplicate-or-early-trigger-ignored');
		}
		case 'CANCEL_COUNTDOWN': {
			if (state.name !== 'COUNTDOWN') return unchanged(state, 'cancel-countdown-rejected');
			const next =
				cfg.mode === 'manual' || !ctx.providerRunning ? toArmed(state, now) : toTracking(state);
			return changed(
				{ ...next, lastTickAt: now },
				[{ type: 'reset-activation' }, { type: 'cue', cue: 'cancel' }],
				now
			);
		}
		case 'DISARM': {
			if (!DISARMABLE.includes(state.name)) return unchanged(state, 'disarm-rejected');
			return changed(
				toReady(state),
				[{ type: 'reset-activation' }, { type: 'cue', cue: 'cancel' }],
				now
			);
		}
		case 'RESET': {
			if (state.name === 'REVEALED') {
				return changed(
					{ ...state, name: 'RESETTING', resetStartedAt: now },
					[{ type: 'cue', cue: 'reset' }],
					now
				);
			}
			if (RESETTABLE_LIVE.includes(state.name) && state.name !== 'COUNTDOWN') {
				return changed(
					toReady(state),
					[{ type: 'reset-activation' }, { type: 'cue', cue: 'cancel' }],
					now
				);
			}
			if (state.name === 'COUNTDOWN') {
				return changed(
					toReady(state),
					[{ type: 'reset-activation' }, { type: 'cue', cue: 'cancel' }],
					now
				);
			}
			return unchanged(state, 'reset-rejected');
		}
		case 'EMERGENCY_STOP': {
			if (!ACTIVE_STATES.includes(state.name)) return unchanged(state, 'emergency-stop-ignored');
			return changed(
				{ ...toReady(state), lastTickAt: now },
				[
					{ type: 'reset-activation' },
					{ type: 'cue', cue: 'emergency-stop' },
					{ type: 'log', level: 'warn', code: 'emergency-stop' }
				],
				now
			);
		}
		case 'LAUNCH_COMPLETE': {
			if (state.name !== 'LAUNCHING') return unchanged(state, 'launch-complete-ignored');
			return changed(
				{ ...state, name: 'REVEALED', revealStartedAt: now },
				[{ type: 'cue', cue: 'reveal' }],
				now
			);
		}
		case 'RESET_COMPLETE': {
			if (state.name !== 'RESETTING') return unchanged(state, 'reset-complete-ignored');
			return changed(toReady(state), [{ type: 'reset-activation' }], now);
		}
		case 'TICK': {
			return tick(state, event.now, event.activation, ctx);
		}
	}
}

function tick(
	state: CeremonyState,
	now: number,
	activation: { status: 'valid' | 'grace' | 'invalid' } | undefined,
	ctx: CeremonyContext
): CeremonyResult {
	const effects: CeremonyEffect[] = [];
	let s = state;
	const gap = s.lastTickAt === undefined ? 0 : now - s.lastTickAt;

	if (gap > TICK_GAP_MS) {
		if (s.name === 'HOLDING' && !s.holdComplete) {
			s = { ...toTracking(s), lastTickAt: now };
			// Do not process activation in the same tick after a gap reset.
			return {
				state: s,
				effects: [
					{ type: 'publish' },
					{ type: 'reset-activation' },
					{ type: 'log', level: 'warn', code: 'tick-gap-hold' }
				],
				changed: true
			};
		}
	}

	s = { ...s, lastTickAt: now };

	switch (s.name) {
		case 'TRACKING': {
			if (activation?.status === 'valid') {
				s = {
					...s,
					name: 'HOLDING',
					holdAccumulatedMs: 0,
					holdProgress: 0,
					holdComplete: false,
					holdLastTickAt: now
				};
				effects.push({ type: 'publish' });
			}
			break;
		}
		case 'HOLDING': {
			if (s.holdComplete) break;
			const status = activation?.status ?? 'invalid';
			if (status === 'valid') {
				const last = s.holdLastTickAt ?? now;
				const dt = Math.min(HOLD_DT_CLAMP_MS, Math.max(0, now - last));
				const accum = s.holdAccumulatedMs + dt;
				const progress = Math.min(1, accum / ctx.config.holdDurationMs);
				s = { ...s, holdAccumulatedMs: accum, holdProgress: progress, holdLastTickAt: now };
				effects.push({ type: 'publish' });
				if (progress >= 1) {
					s = { ...s, holdComplete: true };
					effects.push({ type: 'cue', cue: 'hold-complete' });
					if (s.mode !== 'manual') {
						const resolved = resolveAfterHold(s, now, ctx);
						s = resolved.state;
						effects.push(...resolved.effects, { type: 'publish' });
					}
				}
			} else if (status === 'grace') {
				// Tracking loss inside tolerance: pause the hold timer, keep progress.
				s = { ...s, holdLastTickAt: now };
			} else {
				s = { ...toTracking(s), lastTickAt: now };
				effects.push(
					{ type: 'publish' },
					{ type: 'reset-activation' },
					{ type: 'log', level: 'info', code: 'hold-reset' }
				);
			}
			break;
		}
		case 'COUNTDOWN': {
			const dur = ctx.config.countdownDurationMs;
			const started = s.countdownStartedAt ?? now;
			const remaining = Math.max(0, dur - (now - started));
			const lastSecond = s.countdownLastSecond ?? Math.ceil(dur / 1000);
			const secondNow = Math.ceil(remaining / 1000);
			s = { ...s, countdownRemainingMs: remaining, countdownLastSecond: secondNow };
			if (secondNow < lastSecond && secondNow > 0) {
				effects.push({ type: 'cue', cue: 'countdown-tick' });
			}
			effects.push({ type: 'publish' });

			if (remaining <= 0) {
				const launch = resolveLaunch(s, now, ctx.config.videoReveal);
				s = { ...launch.state, lastTickAt: now };
				effects.push(...launch.effects);
			}
			break;
		}
		case 'LAUNCHING': {
			const started = s.launchStartedAt ?? now;
			if (now - started >= ctx.config.launchDurationMs) {
				s = { ...s, name: 'REVEALED', revealStartedAt: now };
				effects.push({ type: 'cue', cue: 'reveal' });
			}
			break;
		}
		case 'REVEALED': {
			if (
				ctx.config.autoReset &&
				s.revealStartedAt !== undefined &&
				now - s.revealStartedAt >= ctx.config.autoResetDelayMs
			) {
				s = { ...s, name: 'RESETTING', resetStartedAt: now };
				effects.push({ type: 'cue', cue: 'reset' });
			}
			break;
		}
		case 'RESETTING': {
			const started = s.resetStartedAt ?? now;
			if (now - started >= ctx.config.resetTransitionMs) {
				s = { ...toReady(s), lastTickAt: now };
				effects.push({ type: 'reset-activation' });
			}
			break;
		}
		default:
			break;
	}

	const changedNow = s !== state;
	if (changedNow && !effects.some((e) => e.type === 'publish'))
		effects.unshift({ type: 'publish' });
	return { state: s, effects, changed: changedNow };
}
