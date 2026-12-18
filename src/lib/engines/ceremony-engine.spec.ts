import { describe, expect, it } from 'vitest';
import type { CeremonyConfig, CeremonyState } from '../domain/types';
import { CeremonyEngine } from './ceremony';
import { MAX_INTERNAL_LOG_ENTRIES } from './internal-log';

function makeConfig(overrides: Partial<CeremonyConfig> = {}): CeremonyConfig {
	return {
		mode: 'automatic',
		holdDurationMs: 1000,
		countdownEnabled: true,
		countdownDurationMs: 1000,
		graceMs: 300,
		launchDurationMs: 1500,
		videoReveal: false,
		autoReset: false,
		autoResetDelayMs: 10_000,
		resetTransitionMs: 600,
		...overrides
	};
}

function readyEngine(mode: 'automatic' | 'assisted' | 'manual' = 'automatic'): CeremonyEngine {
	const engine = new CeremonyEngine({
		sessionId: 'sess-engine',
		config: makeConfig({ mode }),
		eventReady: true,
		providerRunning: mode !== 'manual'
	});
	engine.boot(0);
	engine.configReady(0);
	return engine;
}

describe('CeremonyEngine', () => {
	it('boots to READY and arms into TRACKING when provider is already running', () => {
		const engine = readyEngine('automatic');
		expect(engine.getState().name).toBe('READY');
		const armed = engine.arm(10);
		expect(armed.state.name).toBe('TRACKING');
		expect(engine.getState().name).toBe('TRACKING');
	});

	it('blocks ARM while the provider is not running, then advances to TRACKING once it runs', () => {
		const engine = new CeremonyEngine({
			sessionId: 'sess-engine',
			config: makeConfig(),
			eventReady: true,
			providerRunning: false
		});
		engine.boot(0);
		engine.configReady(0);
		expect(engine.arm(10).state.name).toBe('READY');
		engine.setProviderRunning(true, 20);
		expect(engine.arm(30).state.name).toBe('TRACKING');
		expect(engine.arm(31).state.name).toBe('TRACKING');
	});

	it('allows mode changes only in READY and mirrors mode into config', () => {
		const engine = readyEngine('automatic');
		expect(engine.setMode('assisted', 5).changed).toBe(true);
		expect(engine.getState().mode).toBe('assisted');
		expect(engine.getConfig().mode).toBe('assisted');
		engine.arm(10);
		expect(engine.getState().name).toBe('TRACKING');
		const rejected = engine.setMode('manual', 20);
		expect(rejected.changed).toBe(false);
		expect(engine.getState().mode).toBe('assisted');
	});

	it('rejects safety-relevant config updates while armed and accepts them in READY', () => {
		const engine = readyEngine('automatic');
		expect(engine.updateConfig(makeConfig({ holdDurationMs: 2000 }), 5)).toBe(true);
		expect(engine.getConfig().holdDurationMs).toBe(2000);
		engine.arm(10);
		expect(engine.updateConfig(makeConfig({ holdDurationMs: 500 }), 20)).toBe(false);
		expect(engine.getConfig().holdDurationMs).toBe(2000);
	});

	it('prevents duplicate launches from repeated triggers during LAUNCHING', () => {
		const engine = readyEngine('manual');
		engine.arm(0);
		engine.triggerLaunch(10);
		expect(engine.getState().name).toBe('LAUNCHING');
		const launchId = engine.getState().launchId;
		expect(launchId).toBeTruthy();
		for (let i = 0; i < 5; i++) {
			engine.triggerLaunch(20 + i);
			engine.startCountdown(20 + i);
			engine.confirmLaunch(20 + i);
			engine.reset(20 + i);
		}
		expect(engine.getState().name).toBe('LAUNCHING');
		expect(engine.getState().launchId).toBe(launchId);
	});

	it('restores a committed countdown and creates only one launch after its remaining time', () => {
		const config = makeConfig({ countdownDurationMs: 1000, launchDurationMs: 500 });
		const engine = new CeremonyEngine({
			sessionId: 'sess-recovered',
			config,
			eventReady: true,
			providerRunning: false
		});
		engine.boot(0);
		engine.configReady(0);

		const checkpoint: CeremonyState = {
			name: 'COUNTDOWN',
			mode: 'automatic',
			sessionId: 'sess-recovered',
			launchSeq: 0,
			holdAccumulatedMs: config.holdDurationMs,
			holdProgress: 1,
			holdComplete: true,
			countdownStartedAt: 9300,
			countdownRemainingMs: 300,
			countdownLastSecond: 1,
			lastTickAt: 10_000
		};

		expect(engine.restoreCommittedState(checkpoint, 10_000)).toBe(true);
		expect(engine.isProviderRunning).toBe(false);
		expect(engine.tick(10_299).state.name).toBe('COUNTDOWN');

		const launched = engine.tick(10_300).state;
		expect(launched.name).toBe('LAUNCHING');
		expect(launched.launchId).toBe('sess-recovered-L1');
		expect(engine.tick(10_301).state.launchId).toBe('sess-recovered-L1');
		expect(engine.getState().launchSeq).toBe(1);
	});

	it('restores the final reveal state without creating another launch', () => {
		const engine = new CeremonyEngine({
			sessionId: 'sess-recovered',
			config: makeConfig(),
			eventReady: true,
			providerRunning: false
		});
		engine.boot(0);
		engine.configReady(0);

		const checkpoint: CeremonyState = {
			name: 'REVEALED',
			mode: 'automatic',
			sessionId: 'sess-recovered',
			launchSeq: 1,
			holdAccumulatedMs: 1000,
			holdProgress: 1,
			holdComplete: true,
			launchId: 'sess-recovered-L1',
			revealStartedAt: 9000,
			lastTickAt: 10_000
		};

		expect(engine.restoreCommittedState(checkpoint, 10_000)).toBe(true);
		const state = engine.tick(10_500).state;
		expect(state.name).toBe('REVEALED');
		expect(state.launchId).toBe('sess-recovered-L1');
		expect(state.launchSeq).toBe(1);
	});

	it('keeps the internal diagnostic log bounded to 200 entries and records rejections', () => {
		const engine = readyEngine('manual');
		for (let i = 0; i < 260; i++) {
			engine.triggerLaunch(i);
		}
		const log = engine.getLog();
		expect(log).toHaveLength(MAX_INTERNAL_LOG_ENTRIES);
		expect(log[0].seq).toBeGreaterThan(1);
		expect(log[log.length - 1].seq).toBeGreaterThan(log[0].seq);
		expect(log.some((entry) => entry.code === 'duplicate-or-early-trigger-ignored')).toBe(true);
		expect(log.every((entry) => entry.level === 'info' || entry.level === 'warn')).toBe(true);
	});

	it('notifies listeners on changes only', () => {
		const engine = readyEngine('manual');
		const seen: string[] = [];
		engine.onChange((result) => seen.push(result.state.name));
		engine.arm(0);
		engine.triggerLaunch(10);
		engine.triggerLaunch(20);
		expect(seen).toEqual(['ARMED', 'LAUNCHING']);
	});
});
