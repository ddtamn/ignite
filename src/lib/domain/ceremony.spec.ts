import { describe, expect, it } from 'vitest';
import {
	createInitialCeremonyState,
	HOLD_DT_CLAMP_MS,
	reduceCeremony,
	setCeremonyMode,
	TICK_GAP_MS
} from './ceremony';
import { createDefaultEvent, toCeremonyConfig } from './defaults';
import type {
	ActivationStatus,
	CeremonyConfig,
	CeremonyContext,
	CeremonyEvent,
	CeremonyResult,
	CeremonyState
} from './types';

const SESSION = 'sess-test';

function makeConfig(overrides: Partial<CeremonyConfig> = {}): CeremonyConfig {
	return {
		mode: 'automatic',
		holdDurationMs: 3000,
		countdownEnabled: true,
		countdownDurationMs: 3000,
		graceMs: 300,
		launchDurationMs: 5000,
		videoReveal: false,
		autoReset: false,
		autoResetDelayMs: 10_000,
		resetTransitionMs: 600,
		...overrides
	};
}

function makeCtx(overrides: Partial<CeremonyContext> = {}): CeremonyContext {
	return {
		now: 1000,
		config: makeConfig(),
		eventReady: true,
		providerRunning: true,
		...overrides
	};
}

function apply(state: CeremonyState, event: CeremonyEvent, ctx: CeremonyContext): CeremonyResult {
	return reduceCeremony(state, event, ctx);
}

function boot(mode: 'automatic' | 'assisted' | 'manual' = 'automatic'): CeremonyState {
	let state = createInitialCeremonyState(SESSION, mode);
	state = apply(state, { type: 'BOOT' }, makeCtx({ now: 0 })).state;
	state = apply(state, { type: 'CONFIG_READY' }, makeCtx({ now: 0 })).state;
	return state;
}

function arm(
	state: CeremonyState,
	mode: 'automatic' | 'assisted' | 'manual',
	now = 100
): CeremonyState {
	let next = apply(
		state,
		{ type: 'ARM' },
		makeCtx({ now, config: makeConfig({ mode }), providerRunning: mode !== 'manual' })
	).state;
	if (mode !== 'manual') {
		next = apply(
			next,
			{ type: 'PROVIDER_STARTED' },
			makeCtx({ now, config: makeConfig({ mode }) })
		).state;
	}
	return next;
}

function tick(
	state: CeremonyState,
	now: number,
	activation?: ActivationStatus,
	configOverrides: Partial<CeremonyConfig> = {}
): CeremonyResult {
	return apply(
		state,
		{ type: 'TICK', now, activation: activation ? { status: activation } : undefined },
		makeCtx({ now, config: makeConfig(configOverrides) })
	);
}

describe('Ceremony FSM — boot and guards', () => {
	it('keeps Video Reveal on screen until explicit reset despite native auto-reset settings', () => {
		const event = createDefaultEvent();
		event.ceremony.autoReset = true;
		event.launch.mediaKind = 'video';
		event.launch.mediaAssetId = 'asset-video';
		expect(toCeremonyConfig(event).autoReset).toBe(false);
		expect(toCeremonyConfig(event).videoReveal).toBe(true);
		event.launch.mediaKind = 'image';
		expect(toCeremonyConfig(event).autoReset).toBe(true);
		expect(toCeremonyConfig(event).videoReveal).toBe(false);
	});

	it('boots IDLE -> PREPARING -> READY', () => {
		let state = createInitialCeremonyState(SESSION, 'automatic');
		expect(state.name).toBe('IDLE');
		state = apply(state, { type: 'BOOT' }, makeCtx({ now: 0 })).state;
		expect(state.name).toBe('PREPARING');
		state = apply(state, { type: 'CONFIG_READY' }, makeCtx({ now: 5 })).state;
		expect(state.name).toBe('READY');
	});

	it('goes to ERROR on boot failure and recovers through RETRY', () => {
		let state = createInitialCeremonyState(SESSION, 'automatic');
		state = apply(state, { type: 'BOOT' }, makeCtx({ now: 0 })).state;
		state = apply(state, { type: 'BOOT_FAILED' }, makeCtx({ now: 1 })).state;
		expect(state.name).toBe('ERROR');
		expect(state.error?.code).toBe('BOOT_FAILED');
		state = apply(state, { type: 'RETRY' }, makeCtx({ now: 2 })).state;
		expect(state.name).toBe('PREPARING');
	});

	it('rejects ARM without provider in non-manual mode and without event', () => {
		const ready = boot('automatic');
		const noProvider = apply(ready, { type: 'ARM' }, makeCtx({ providerRunning: false }));
		expect(noProvider.state.name).toBe('READY');
		expect(noProvider.changed).toBe(false);
		const notReady = apply(ready, { type: 'ARM' }, makeCtx({ eventReady: false }));
		expect(notReady.state.name).toBe('READY');
	});

	it('allows ARM without provider in manual mode', () => {
		const ready = boot('manual');
		const armed = apply(
			ready,
			{ type: 'ARM' },
			makeCtx({ config: makeConfig({ mode: 'manual' }), providerRunning: false })
		);
		expect(armed.state.name).toBe('ARMED');
	});

	it('cannot launch from READY even with valid activation', () => {
		const ready = boot();
		const result = tick(ready, 200, 'valid');
		expect(result.state.name).toBe('READY');
		expect(result.state.launchId).toBeUndefined();
	});
});

describe('Ceremony FSM — automatic flow', () => {
	it('runs ARMED -> TRACKING -> HOLDING -> COUNTDOWN -> LAUNCHING -> REVEALED -> RESETTING -> READY', () => {
		let state = boot();
		state = apply(state, { type: 'ARM' }, makeCtx({ now: 100 })).state;
		expect(state.name).toBe('ARMED');
		state = apply(state, { type: 'PROVIDER_STARTED' }, makeCtx({ now: 100 })).state;
		expect(state.name).toBe('TRACKING');

		state = tick(state, 200, 'valid').state;
		expect(state.name).toBe('HOLDING');

		// 3000 ms hold at 250 ms ticks: progress is based on monotonic time, not frame count.
		let holdNow = 200;
		for (let i = 0; i < 12; i++) {
			holdNow += 250;
			state = tick(state, holdNow, 'valid').state;
		}
		expect(state.name).toBe('COUNTDOWN');
		expect(state.holdComplete).toBe(true);
		expect(holdNow).toBe(3200);

		let result = tick(state, 4200, 'valid');
		expect(result.state.name).toBe('COUNTDOWN');
		expect(result.state.countdownRemainingMs).toBe(2000);
		expect(result.effects.some((e) => e.type === 'cue' && e.cue === 'countdown-tick')).toBe(true);
		state = result.state;

		state = tick(state, 5200, 'valid').state;
		result = tick(state, 6200, 'valid');
		expect(result.state.name).toBe('LAUNCHING');
		expect(result.state.launchId).toBe(`${SESSION}-L1`);
		expect(result.effects.some((e) => e.type === 'cue' && e.cue === 'launch-impact')).toBe(true);
		state = result.state;

		// Duplicate trigger after commitment is ignored.
		const dup = apply(state, { type: 'TRIGGER_LAUNCH' }, makeCtx({ now: 6300 }));
		expect(dup.state.name).toBe('LAUNCHING');
		expect(dup.state.launchId).toBe(`${SESSION}-L1`);
		expect(dup.changed).toBe(false);

		state = tick(state, 11100, undefined).state;
		expect(state.name).toBe('LAUNCHING');
		state = tick(state, 11201, undefined).state;
		expect(state.name).toBe('REVEALED');

		state = apply(state, { type: 'RESET' }, makeCtx({ now: 12000 })).state;
		expect(state.name).toBe('RESETTING');
		state = tick(state, 12700, undefined).state;
		expect(state.name).toBe('READY');
		expect(state.launchId).toBeUndefined();
	});

	it('completes hold at the same wall-clock time regardless of tick rate', () => {
		for (const step of [100, 50]) {
			let state = boot();
			state = arm(state, 'automatic', 0);
			let now = 0;
			state = tick(state, now, 'valid').state;
			while (state.name === 'HOLDING' && now < 5000) {
				now += step;
				state = tick(state, now, 'valid').state;
			}
			expect(state.name).toBe('COUNTDOWN');
			expect(now).toBe(3000);
		}
	});

	it('clamps hold dt to 250 ms per tick', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		state = tick(state, 0, 'valid').state;
		state = tick(state, 900, 'valid').state;
		expect(state.holdAccumulatedMs).toBe(HOLD_DT_CLAMP_MS);
	});

	it('resets hold to zero when a hand leaves beyond grace before hold completes', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		state = tick(state, 0, 'valid').state;
		state = tick(state, 1000, 'valid').state;
		expect(state.name).toBe('HOLDING');
		const reset = tick(state, 1100, 'invalid');
		expect(reset.state.name).toBe('TRACKING');
		expect(reset.state.holdProgress).toBe(0);
		expect(reset.state.holdAccumulatedMs).toBe(0);
		expect(reset.effects.some((e) => e.type === 'reset-activation')).toBe(true);
	});

	it('pauses hold during grace and resumes without reset', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		state = tick(state, 0, 'valid').state;
		state = tick(state, 1000, 'valid').state;
		const progressBefore = state.holdProgress;
		state = tick(state, 1200, 'grace').state;
		expect(state.name).toBe('HOLDING');
		expect(state.holdProgress).toBe(progressBefore);
		const resumed = tick(state, 1400, 'valid');
		expect(resumed.state.name).toBe('HOLDING');
		expect(resumed.state.holdAccumulatedMs).toBe(progressBefore * 3000 + 200);
	});

	it('skips countdown when countdown is disabled and launches on hold completion', () => {
		let state = boot();
		let now = 0;
		state = arm(state, 'automatic', 0);
		state = tick(state, now, 'valid', { mode: 'automatic', countdownEnabled: false }).state;
		for (let i = 0; i < 30 && state.name === 'HOLDING'; i++) {
			now += 100;
			state = tick(state, now, 'valid', { mode: 'automatic', countdownEnabled: false }).state;
		}
		expect(state.name).toBe('LAUNCHING');
	});

	it('adopts config countdown duration consistently across mode', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		state = tick(state, 0, 'valid').state;
		for (let now = 250; now <= 3000; now += 250) {
			state = tick(state, now, 'valid').state;
		}
		expect(state.name).toBe('COUNTDOWN');
		expect(state.countdownRemainingMs).toBe(3000);
	});
});

describe('Ceremony FSM — countdown behaviour', () => {
	function toCountdown(mode: 'automatic' | 'assisted' = 'automatic'): CeremonyState {
		let state = boot(mode);
		if (mode === 'assisted') {
			state = apply(
				state,
				{ type: 'ARM' },
				makeCtx({ now: 0, config: makeConfig({ mode }) })
			).state;
			state = apply(
				state,
				{ type: 'PROVIDER_STARTED' },
				makeCtx({ now: 0, config: makeConfig({ mode }) })
			).state;
		} else {
			state = arm(state, 'automatic', 0);
		}
		state = tick(state, 0, 'valid', { mode }).state;
		let now = 0;
		while (state.name === 'HOLDING' && now < 4000) {
			now += 250;
			state = tick(state, now, 'valid', { mode }).state;
		}
		expect(state.name).toBe('COUNTDOWN');
		return state;
	}

	it('cancels countdown back to TRACKING and resets hold', () => {
		let state = toCountdown('automatic');
		const result = apply(state, { type: 'CANCEL_COUNTDOWN' }, makeCtx({ now: 1000 }));
		expect(result.state.name).toBe('TRACKING');
		expect(result.state.holdProgress).toBe(0);
		expect(result.state.countdownRemainingMs).toBeUndefined();
		expect(result.effects.some((e) => e.type === 'cue' && e.cue === 'cancel')).toBe(true);
		state = result.state;
		expect(state.mode).toBe('automatic');
	});

	it('keeps automatic countdown committed after hands are released', () => {
		const state = toCountdown('automatic');
		const result = tick(state, 3100, 'invalid', { mode: 'automatic' });
		expect(result.state.name).toBe('COUNTDOWN');
		expect(result.state.countdownRemainingMs).toBe(2900);
		const launch = tick(result.state, 6100, 'invalid', { mode: 'automatic' });
		expect(launch.state.name).toBe('LAUNCHING');
		expect(launch.state.launchId).toBe(`${SESSION}-L1`);
		expect(result.state.launchId).toBeUndefined();
	});

	it('switches directly from COUNTDOWN to Video Reveal at zero', () => {
		const state = toCountdown('automatic');
		const result = tick(state, 6100, 'invalid', { videoReveal: true });
		expect(result.state.name).toBe('REVEALED');
		expect(result.state.launchId).toBe(`${SESSION}-L1`);
		expect(result.state.revealStartedAt).toBe(6100);
		expect(result.state.launchStartedAt).toBeUndefined();
		expect(
			result.effects.some((effect) => effect.type === 'cue' && effect.cue === 'launch-impact')
		).toBe(false);
	});

	it('switches directly to Video Reveal on hold completion when countdown is disabled', () => {
		const config = makeConfig({ countdownEnabled: false, videoReveal: true });
		let state = arm(boot(), 'automatic', 0);
		state = tick(state, 0, 'valid', config).state;
		for (let now = 250; now <= 3000 && state.name === 'HOLDING'; now += 250) {
			state = tick(state, now, 'valid', config).state;
		}
		expect(state.name).toBe('REVEALED');
		expect(state.launchId).toBe(`${SESSION}-L1`);
	});

	it('keeps countdown running during grace and still launches if hands return in time', () => {
		let state = toCountdown('automatic');
		for (const at of [3300, 4300, 5300]) {
			state = tick(state, at, 'invalid').state;
			expect(state.name).toBe('COUNTDOWN');
		}
		const launch = tick(state, 6100, 'invalid').state;
		expect(launch.name).toBe('LAUNCHING');
	});

	it('ignores camera failure after automatic countdown commits', () => {
		const state = toCountdown('automatic');
		const fault = apply(
			state,
			{ type: 'TRACKING_FAULT' },
			makeCtx({ now: 3100, providerRunning: false })
		);
		expect(fault.state.name).toBe('COUNTDOWN');
		expect(tick(fault.state, 6100, 'invalid').state.name).toBe('LAUNCHING');
	});

	it('ignores duplicate trigger while COUNTDOWN is still converted once', () => {
		let state = toCountdown('automatic');
		const trigger = apply(state, { type: 'TRIGGER_LAUNCH' }, makeCtx({ now: 3200 }));
		expect(trigger.state.name).toBe('LAUNCHING');
		state = trigger.state;
		const second = apply(state, { type: 'TRIGGER_LAUNCH' }, makeCtx({ now: 3250 }));
		expect(second.state.launchId).toBe(trigger.state.launchId);
		expect(second.changed).toBe(false);
	});

	it('DISARM from countdown returns READY', () => {
		const state = toCountdown('automatic');
		const result = apply(state, { type: 'DISARM' }, makeCtx({ now: 2000 }));
		expect(result.state.name).toBe('READY');
	});

	it('rejects RESET while LAUNCHING', () => {
		let state = toCountdown('automatic');
		state = apply(state, { type: 'TRIGGER_LAUNCH' }, makeCtx({ now: 3200 })).state;
		expect(state.name).toBe('LAUNCHING');
		const result = apply(state, { type: 'RESET' }, makeCtx({ now: 3300 }));
		expect(result.state.name).toBe('LAUNCHING');
		expect(result.changed).toBe(false);
	});
});

describe('Ceremony FSM — assisted tracked mode', () => {
	function toAssistedCountdown(countdownEnabled = true): CeremonyState {
		let state = boot('assisted');
		const cfg = makeConfig({ mode: 'assisted', countdownEnabled });
		state = apply(state, { type: 'ARM' }, makeCtx({ now: 0, config: cfg })).state;
		state = apply(state, { type: 'PROVIDER_STARTED' }, makeCtx({ now: 0, config: cfg })).state;
		state = tick(state, 0, 'valid', cfg).state;
		for (let now = 250; now <= 3000; now += 250) {
			state = tick(state, now, 'valid', cfg).state;
		}
		return state;
	}

	it('completes configured hold and starts countdown automatically', () => {
		const state = toAssistedCountdown();
		expect(state.name).toBe('COUNTDOWN');
		expect(state.holdComplete).toBe(true);
		expect(state.launchId).toBeUndefined();
	});

	it('continues countdown when hands leave after commitment', () => {
		const state = toAssistedCountdown();
		const after = tick(state, 4000, 'invalid', { mode: 'assisted' });
		expect(after.state.name).toBe('COUNTDOWN');
		expect(after.state.holdComplete).toBe(true);
	});

	it('operator can cancel the committed countdown explicitly', () => {
		const state = toAssistedCountdown();
		const cancelled = apply(
			state,
			{ type: 'CANCEL_COUNTDOWN' },
			makeCtx({ now: 3500, config: makeConfig({ mode: 'assisted' }) })
		);
		expect(cancelled.state.name).toBe('TRACKING');
		expect(cancelled.state.holdComplete).toBe(false);
	});

	it('tracking faults and tick gaps do not cancel the countdown after commitment', () => {
		let state = toAssistedCountdown();
		state = apply(
			state,
			{ type: 'TRACKING_FAULT' },
			makeCtx({ now: 3200, config: makeConfig({ mode: 'assisted' }) })
		).state;
		expect(state.name).toBe('COUNTDOWN');
		state = tick(state, 3200, 'invalid', { mode: 'assisted' }).state;
		expect(state.name).toBe('COUNTDOWN');
		state = tick(state, 6100, 'invalid', { mode: 'assisted' }).state;
		expect(state.name).toBe('LAUNCHING');
	});

	it('starts launch on completed hold when countdown is disabled', () => {
		const cfg = makeConfig({ mode: 'assisted', countdownEnabled: false });
		let state = boot('assisted');
		state = apply(state, { type: 'ARM' }, makeCtx({ now: 0, config: cfg })).state;
		state = apply(state, { type: 'PROVIDER_STARTED' }, makeCtx({ now: 0, config: cfg })).state;
		state = tick(state, 0, 'valid', cfg).state;
		for (let now = 250; now <= 3000; now += 250) state = tick(state, now, 'valid', cfg).state;
		expect(state.name).toBe('LAUNCHING');
		expect(state.holdComplete).toBe(true);
	});

	it('rejects the obsolete hold-confirm command', () => {
		const state = toAssistedCountdown();
		const result = apply(state, { type: 'CONFIRM_LAUNCH' }, makeCtx({ now: 10 }));
		expect(result.changed).toBe(false);
	});
});

describe('Ceremony FSM — manual mode', () => {
	it('starts countdown and launches at zero without any tracking', () => {
		let state = boot('manual');
		const cfg = makeConfig({ mode: 'manual' });
		state = apply(
			state,
			{ type: 'ARM' },
			makeCtx({ now: 0, config: cfg, providerRunning: false })
		).state;
		expect(state.name).toBe('ARMED');
		state = apply(
			state,
			{ type: 'START_COUNTDOWN' },
			makeCtx({ now: 10, config: cfg, providerRunning: false })
		).state;
		expect(state.name).toBe('COUNTDOWN');
		for (const at of [510, 1010, 1510, 2010]) {
			state = tick(state, at, undefined, cfg).state;
			expect(state.name).toBe('COUNTDOWN');
		}
		state = tick(state, 2510, undefined, cfg).state;
		state = tick(state, 3010, undefined, cfg).state;
		expect(state.name).toBe('LAUNCHING');
	});

	it('cancels manual countdown back to ARMED', () => {
		let state = boot('manual');
		const cfg = makeConfig({ mode: 'manual' });
		state = apply(
			state,
			{ type: 'ARM' },
			makeCtx({ now: 0, config: cfg, providerRunning: false })
		).state;
		state = apply(state, { type: 'START_COUNTDOWN' }, makeCtx({ now: 10, config: cfg })).state;
		const cancelled = apply(
			state,
			{ type: 'CANCEL_COUNTDOWN' },
			makeCtx({ now: 500, config: cfg })
		);
		expect(cancelled.state.name).toBe('ARMED');
	});

	it('TRIGGER_LAUNCH from ARMED launches immediately', () => {
		let state = boot('manual');
		const cfg = makeConfig({ mode: 'manual' });
		state = apply(
			state,
			{ type: 'ARM' },
			makeCtx({ now: 0, config: cfg, providerRunning: false })
		).state;
		const launched = apply(state, { type: 'TRIGGER_LAUNCH' }, makeCtx({ now: 50, config: cfg }));
		expect(launched.state.name).toBe('LAUNCHING');
		expect(launched.state.launchId).toBe(`${SESSION}-L1`);
	});

	it('never enters TRACKING or HOLDING in manual mode', () => {
		let state = boot('manual');
		const cfg = makeConfig({ mode: 'manual' });
		state = apply(
			state,
			{ type: 'ARM' },
			makeCtx({ now: 0, config: cfg, providerRunning: false })
		).state;
		const started = apply(state, { type: 'PROVIDER_STARTED' }, makeCtx({ now: 1, config: cfg }));
		expect(started.state.name).toBe('ARMED');
		const ticked = tick(started.state, 100, 'valid', cfg);
		expect(ticked.state.name).toBe('ARMED');
	});

	it('rejects START_COUNTDOWN outside manual or ARMED', () => {
		const readyAuto = boot('automatic');
		expect(apply(readyAuto, { type: 'START_COUNTDOWN' }, makeCtx()).changed).toBe(false);
	});
});

describe('Ceremony FSM — emergency stop, reset, auto reset, faults', () => {
	function toLaunching(): CeremonyState {
		let state = boot();
		state = arm(state, 'automatic', 0);
		state = tick(state, 0, 'valid').state;
		for (let now = 250; now <= 3000; now += 250) state = tick(state, now, 'valid').state;
		const launching = apply(state, { type: 'TRIGGER_LAUNCH' }, makeCtx({ now: 3100 }));
		return launching.state;
	}

	it('EMERGENCY_STOP returns READY from active states and stops launch', () => {
		const launching = toLaunching();
		const stopped = apply(launching, { type: 'EMERGENCY_STOP' }, makeCtx({ now: 3500 }));
		expect(stopped.state.name).toBe('READY');
		expect(stopped.state.launchId).toBeUndefined();
		expect(stopped.effects.some((e) => e.type === 'cue' && e.cue === 'emergency-stop')).toBe(true);
		const idle = createInitialCeremonyState(SESSION, 'automatic');
		expect(apply(idle, { type: 'EMERGENCY_STOP' }, makeCtx()).changed).toBe(false);
	});

	it('auto reset moves REVEALED to RESETTING and then READY', () => {
		let state = toLaunching();
		state = tick(state, 8100, undefined).state;
		expect(state.name).toBe('REVEALED');
		const autoCfg: Partial<CeremonyConfig> = { autoReset: true, autoResetDelayMs: 2000 };
		state = tick(state, 10099, 'valid', autoCfg).state;
		expect(state.name).toBe('REVEALED');
		state = tick(state, 10100, 'valid', autoCfg).state;
		expect(state.name).toBe('RESETTING');
		state = tick(state, 10700, 'valid', autoCfg).state;
		expect(state.name).toBe('READY');
	});

	it('does not auto reset when disabled', () => {
		let state = toLaunching();
		state = tick(state, 8100, undefined).state;
		state = tick(state, 60_000, undefined, { autoReset: false }).state;
		expect(state.name).toBe('REVEALED');
	});

	it('TRACKING_FAULT disarms non-manual active states but ignores LAUNCHING', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		expect(apply(state, { type: 'TRACKING_FAULT' }, makeCtx({ now: 10 })).state.name).toBe('READY');
		const launching = toLaunching();
		expect(apply(launching, { type: 'TRACKING_FAULT' }, makeCtx({ now: 3200 })).state.name).toBe(
			'LAUNCHING'
		);
	});

	it('FAULT -> ERROR, RETRY -> PREPARING, CONFIG_READY -> READY without auto launch', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		state = tick(state, 100, 'valid').state;
		const fault = { code: 'RENDERER_FAILED', message: 'Renderer failed', recoverable: true };
		state = apply(state, { type: 'FAULT', error: fault }, makeCtx({ now: 200 })).state;
		expect(state.name).toBe('ERROR');
		expect(state.launchId).toBeUndefined();
		state = apply(state, { type: 'RETRY' }, makeCtx({ now: 300 })).state;
		expect(state.name).toBe('PREPARING');
		state = apply(state, { type: 'CONFIG_READY' }, makeCtx({ now: 400 })).state;
		expect(state.name).toBe('READY');
		expect(state.launchId).toBeUndefined();
	});

	it('does not launch after recovery ticks without a new arm', () => {
		let state = toLaunching();
		state = apply(state, { type: 'EMERGENCY_STOP' }, makeCtx({ now: 3500 })).state;
		for (let now = 3600; now < 10_000; now += 100) {
			state = tick(state, now, 'valid').state;
		}
		expect(state.name).toBe('READY');
	});

	it('LAUNCH_COMPLETE and RESET_COMPLETE shortcuts work only in the right states', () => {
		let state = toLaunching();
		state = apply(state, { type: 'LAUNCH_COMPLETE' }, makeCtx({ now: 4000 })).state;
		expect(state.name).toBe('REVEALED');
		state = apply(state, { type: 'RESET' }, makeCtx({ now: 4100 })).state;
		expect(state.name).toBe('RESETTING');
		state = apply(state, { type: 'RESET_COMPLETE' }, makeCtx({ now: 4200 })).state;
		expect(state.name).toBe('READY');
		expect(apply(state, { type: 'LAUNCH_COMPLETE' }, makeCtx()).changed).toBe(false);
	});
});

describe('Ceremony FSM — tick gap guard and mode guard', () => {
	it('continues automatic countdown when tick gap exceeds 1000 ms', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		state = tick(state, 0, 'valid').state;
		for (let now = 250; now <= 3000; now += 250) state = tick(state, now, 'valid').state;
		expect(state.name).toBe('COUNTDOWN');
		const gapped = tick(state, 3000 + TICK_GAP_MS + 500, 'valid');
		expect(gapped.state.name).toBe('COUNTDOWN');
		expect(gapped.state.countdownRemainingMs).toBe(1500);
		const launch = tick(gapped.state, 6500, 'invalid');
		expect(launch.state.name).toBe('LAUNCHING');
	});

	it('continues manual countdown to launch on tick gap', () => {
		let state = boot('manual');
		const cfg = makeConfig({ mode: 'manual' });
		state = apply(
			state,
			{ type: 'ARM' },
			makeCtx({ now: 0, config: cfg, providerRunning: false })
		).state;
		state = apply(state, { type: 'START_COUNTDOWN' }, makeCtx({ now: 10, config: cfg })).state;
		const gapped = tick(state, 10 + TICK_GAP_MS + 1, undefined, cfg);
		expect(gapped.state.name).toBe('COUNTDOWN');
		const launch = tick(gapped.state, 3100, undefined, cfg);
		expect(launch.state.name).toBe('LAUNCHING');
	});

	it('resets hold on tick gap while HOLDING, but not when gap is exactly 1000 ms', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		state = tick(state, 0, 'valid').state;
		const exactly = tick(state, 1000, 'valid');
		expect(exactly.state.name).toBe('HOLDING');
		const gapped = tick(exactly.state, 2001, 'valid');
		expect(gapped.state.name).toBe('TRACKING');
		expect(gapped.state.holdAccumulatedMs).toBe(0);
	});

	it('allows ticks during TRACKING with a gap without resetting', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		const gapped = tick(state, 5000, 'invalid');
		expect(gapped.state.name).toBe('TRACKING');
	});

	it('keeps tracking the launch during a tick gap after commitment', () => {
		let state = boot();
		state = arm(state, 'automatic', 0);
		state = tick(state, 0, 'valid').state;
		for (let now = 250; now <= 3000; now += 250) state = tick(state, now, 'valid').state;
		expect(state.name).toBe('COUNTDOWN');
		state = tick(state, 4000, 'valid').state;
		state = tick(state, 5000, 'valid').state;
		state = tick(state, 6000, 'valid').state;
		expect(state.name).toBe('LAUNCHING');
		const afterGap = tick(state, 12_000, undefined);
		expect(afterGap.state.name).toBe('REVEALED');
	});

	it('setCeremonyMode only succeeds in READY', () => {
		const ready = boot('automatic');
		const switched = setCeremonyMode(ready, 'assisted', 10);
		expect(switched.changed).toBe(true);
		expect(switched.state.mode).toBe('assisted');
		const armed = apply(ready, { type: 'ARM' }, makeCtx({ now: 10 })).state;
		expect(setCeremonyMode(armed, 'manual', 20).changed).toBe(false);
		expect(setCeremonyMode(armed, 'manual', 20).state.mode).toBe('automatic');
	});

	it('ignores malformed/early events without changing state', () => {
		const idle = createInitialCeremonyState(SESSION, 'automatic');
		expect(apply(idle, { type: 'ARM' }, makeCtx()).changed).toBe(false);
		expect(apply(idle, { type: 'RESET' }, makeCtx()).changed).toBe(false);
		expect(apply(idle, { type: 'TRIGGER_LAUNCH' }, makeCtx()).changed).toBe(false);
	});
});
