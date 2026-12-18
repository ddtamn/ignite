import { describe, expect, it } from 'vitest';
import { createDefaultCalibration, createDefaultCameraSettings } from '../domain/defaults';
import type { ActivationMode, CeremonyConfig } from '../domain/types';
import { allocateGeneration } from '../tracking/generation';
import { buildSimulatedHandLandmarks } from '../tracking/simulated-hand';
import type { SimulatedHandTarget } from '../tracking/simulated-provider';
import type { TrackingFrame } from '../tracking/types';
import { CeremonySession } from './ceremony-session';
import { buildDemoScenarioTargets, type DemoScenarioId } from './demo-scenarios';

const STEP_MS = 50;

function makeConfig(
	mode: ActivationMode = 'automatic',
	overrides: Partial<CeremonyConfig> = {}
): CeremonyConfig {
	return {
		mode,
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

function makeFrame(now: number, targets: SimulatedHandTarget[], generation: number): TrackingFrame {
	const aspect = 1280 / 720;
	return {
		source: 'simulated',
		generation,
		captureTimestampMs: now,
		inferenceMs: 4,
		imageWidth: 1280,
		imageHeight: 720,
		hands: targets.map((target, index) => ({
			landmarks: buildSimulatedHandLandmarks({
				center: { x: target.x, y: target.y },
				aspect,
				palmSize: target.palmSize ?? 0.14,
				gesture: target.gesture
			}),
			handednessLabel: index % 2 === 0 ? 'Left' : 'Right',
			handednessScore: 0.92
		}))
	};
}

function createSession(
	mode: ActivationMode = 'automatic',
	overrides: Partial<CeremonyConfig> = {}
) {
	const calibration = createDefaultCalibration('evt_test', 2);
	const camera = { ...createDefaultCameraSettings(), mirrored: false, rotation: 0 as const };
	const session = new CeremonySession({
		sessionId: 'sess-sim',
		calibration,
		camera,
		config: makeConfig(mode, overrides),
		source: 'simulated',
		eventReady: true,
		providerRunning: true
	});
	session.initialize(0);
	session.arm(0);
	const generation = allocateGeneration();
	return {
		session,
		calibration,
		generation,
		targetsFor: (id: DemoScenarioId) => buildDemoScenarioTargets(id, calibration)
	};
}

describe('CeremonySession — Tracking -> Activation -> Ceremony', () => {
	it('runs the committed countdown to launch after hands leave both zones', () => {
		const { session, generation, targetsFor } = createSession('automatic');
		const targets = targetsFor('two-open');
		let now = 0;
		for (let i = 0; i < 200 && session.getState().name !== 'COUNTDOWN'; i++) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, targets, generation), now);
		}
		expect(session.getState().name).toBe('COUNTDOWN');
		const countdownStartedAt = session.getState().countdownStartedAt;
		expect(countdownStartedAt).toBeDefined();

		while (now <= (countdownStartedAt ?? now) + 1000) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, [], generation), now);
		}
		expect(session.getState().name).toBe('LAUNCHING');
		expect(session.getState().launchId).toBe('sess-sim-L1');
	});

	it('runs the full automatic flow with two hands, one launchId, and returns READY after reset', () => {
		const { session, generation, targetsFor } = createSession('automatic');
		expect(session.getState().name).toBe('TRACKING');
		const targets = targetsFor('two-open');
		const seenStates: string[] = [];
		const launchIds = new Set<string>();
		let now = 0;
		let sawLaunching = false;
		let sawRevealed = false;

		for (let i = 0; i < 400; i++) {
			now += STEP_MS;
			const step = session.processFrame(makeFrame(now, targets, generation), now);
			const state = step.ceremony.state;
			seenStates.push(state.name);
			if (state.launchId) launchIds.add(state.launchId);
			if (state.name === 'HOLDING' && !step.pipeline.allRequiredValid) {
				// hands are expected to remain valid through hold
				expect(step.pipeline.anyGrace).toBe(false);
			}
			if (state.name === 'LAUNCHING' && !sawLaunching) {
				sawLaunching = true;
				const launchId = state.launchId;
				// Duplicate / early triggers and reset are ignored once committed.
				session.triggerLaunch(now + 1);
				session.confirmLaunch(now + 1);
				session.startCountdown(now + 1);
				session.reset(now + 1);
				expect(session.getState().name).toBe('LAUNCHING');
				expect(session.getState().launchId).toBe(launchId);
			}
			if (state.name === 'REVEALED') {
				sawRevealed = true;
				break;
			}
		}

		expect(seenStates).toContain('HOLDING');
		expect(seenStates).toContain('COUNTDOWN');
		expect(seenStates).toContain('LAUNCHING');
		expect(sawLaunching).toBe(true);
		expect(sawRevealed).toBe(true);
		expect(launchIds.size).toBe(1);
		const launchedId = [...launchIds][0];
		expect(launchedId).toContain('sess-sim-L1');
		expect(session.getState().name).toBe('REVEALED');

		const resetAt = now + 10;
		session.reset(resetAt);
		expect(session.getState().name).toBe('RESETTING');
		now = resetAt;
		for (let i = 0; i < 20 && session.getState().name !== 'READY'; i++) {
			now += STEP_MS;
			session.tick(now);
		}
		expect(session.getState().name).toBe('READY');
		expect(session.getState().launchId).toBeUndefined();
	});

	it('never fills two zones or starts hold with a single hand', () => {
		const { session, generation, targetsFor } = createSession('automatic');
		const targets = targetsFor('one-open');
		let now = 0;
		let maxValidHands = 0;
		for (let i = 0; i < 80; i++) {
			now += STEP_MS;
			const step = session.processFrame(makeFrame(now, targets, generation), now);
			maxValidHands = Math.max(maxValidHands, step.pipeline.validHandCount);
			expect(step.ceremony.state.name).toBe('TRACKING');
			expect(step.ceremony.state.launchId).toBeUndefined();
			expect(step.pipeline.allRequiredValid).toBe(false);
		}
		expect(maxValidHands).toBeLessThanOrEqual(1);
		expect(session.getLastPipelineResult().hold.accumulatedMs).toBe(0);
	});

	it('assisted mode commits automatically after hold and ignores tracking loss during countdown', () => {
		const { session, generation, targetsFor } = createSession('assisted');
		const targets = targetsFor('two-open');
		let now = 0;
		for (let i = 0; i < 200; i++) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, targets, generation), now);
			if (session.getState().holdComplete) break;
		}
		expect(session.getState().name).toBe('COUNTDOWN');
		expect(session.getState().holdComplete).toBe(true);
		expect(session.getState().launchId).toBeUndefined();
		const countdownStartedAt = session.getState().countdownStartedAt;

		// Hands can leave after the commitment point; only monotonic elapsed time remains relevant.
		for (let i = 0; i < 12; i++) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, [], generation), now);
		}
		expect(session.getState().name).toBe('COUNTDOWN');
		session.trackingFault(now + 1);
		expect(session.getState().name).toBe('COUNTDOWN');
		session.tick((countdownStartedAt ?? 0) + 1001);
		expect(session.getState().name).toBe('LAUNCHING');
		expect(session.getState().launchId).toBe('sess-sim-L1');
	});

	it('pauses hold during grace, resumes when hands return, and resets after grace expires', () => {
		const { session, generation, targetsFor } = createSession('automatic', {
			holdDurationMs: 1500,
			graceMs: 300
		});
		const targets = targetsFor('two-open');
		let now = 0;
		for (let i = 0; i < 100; i++) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, targets, generation), now);
			if (session.getState().name === 'HOLDING' && session.getState().holdAccumulatedMs > 150) {
				break;
			}
		}
		expect(session.getState().name).toBe('HOLDING');

		// First lost frame is still within max inference interval (still valid), then grace.
		now += STEP_MS;
		session.processFrame(makeFrame(now, [], generation), now);
		now += STEP_MS;
		const graceStep = session.processFrame(makeFrame(now, [], generation), now);
		expect(graceStep.activation).toBe('grace');
		expect(session.getState().name).toBe('HOLDING');
		const pausedAt = session.getState().holdAccumulatedMs;

		// Hands return within grace and within the 150 ms stability interval.
		now += STEP_MS;
		const resumed = session.processFrame(makeFrame(now, targets, generation), now);
		expect(resumed.activation).toBe('valid');
		expect(session.getState().name).toBe('HOLDING');
		expect(session.getState().holdAccumulatedMs).toBeGreaterThan(pausedAt);

		// Lose hands long enough to exceed graceMs -> binding released, hold reset.
		for (let i = 0; i < 10; i++) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, [], generation), now);
		}
		expect(session.getState().name).toBe('TRACKING');
		expect(session.getState().holdAccumulatedMs).toBe(0);
	});

	it('tick gap > 1000 ms resets HOLDING back to TRACKING', () => {
		const { session, generation, targetsFor } = createSession('automatic', {
			holdDurationMs: 2000
		});
		const targets = targetsFor('two-open');
		let now = 0;
		for (let i = 0; i < 60; i++) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, targets, generation), now);
			if (session.getState().name === 'HOLDING' && session.getState().holdAccumulatedMs > 100)
				break;
		}
		expect(session.getState().name).toBe('HOLDING');
		const gapStep = session.tick(now + 1001);
		expect(gapStep.ceremony.state.name).toBe('TRACKING');
		expect(gapStep.ceremony.state.holdAccumulatedMs).toBe(0);
		expect(session.getLog().some((entry) => entry.code === 'tick-gap-hold')).toBe(true);
	});

	it('tick gap > 1000 ms leaves COUNTDOWN committed until its monotonic deadline', () => {
		const { session, generation, targetsFor } = createSession('automatic', {
			holdDurationMs: 600,
			countdownDurationMs: 2000
		});
		const targets = targetsFor('two-open');
		let now = 0;
		for (let i = 0; i < 200; i++) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, targets, generation), now);
			if (session.getState().name === 'COUNTDOWN') break;
		}
		expect(session.getState().name).toBe('COUNTDOWN');
		const afterGapAt = now + 1001;
		const gapStep = session.tick(afterGapAt);
		expect(gapStep.ceremony.state.name).toBe('COUNTDOWN');
		expect(gapStep.ceremony.state.launchId).toBeUndefined();
		const launchStep = session.tick(afterGapAt + 1000);
		expect(launchStep.ceremony.state.name).toBe('LAUNCHING');
		expect(launchStep.ceremony.state.launchId).toBe('sess-sim-L1');
	});

	it('accepts same-generation frames again after reset/disarm and re-arm', () => {
		const { session, generation, targetsFor } = createSession('automatic', {
			holdDurationMs: 800
		});
		const targets = targetsFor('two-open');
		let now = 0;
		for (let i = 0; i < 80; i++) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, targets, generation), now);
			if (session.getState().name === 'HOLDING') break;
		}
		expect(session.getState().name).toBe('HOLDING');

		session.disarm(now + STEP_MS);
		now += STEP_MS;
		expect(session.getState().name).toBe('READY');
		// Provider kept running with the same generation; stale-guard must not block future frames.
		session.arm(now);
		let sawTracking = false;
		let sawHolding = false;
		for (let i = 0; i < 80; i++) {
			now += STEP_MS;
			const step = session.processFrame(makeFrame(now, targets, generation), now);
			expect(step.pipeline.accepted).toBe(true);
			if (step.ceremony.state.name === 'TRACKING') sawTracking = true;
			if (step.ceremony.state.name === 'HOLDING') {
				sawHolding = true;
				break;
			}
		}
		expect(sawTracking).toBe(true);
		expect(sawHolding).toBe(true);
	});

	it('stale rejected frame does not credit hold and drops HOLDING back to TRACKING', () => {
		const { session, generation, targetsFor } = createSession('automatic', {
			holdDurationMs: 2000
		});
		const targets = targetsFor('two-open');
		let now = 0;
		for (let i = 0; i < 80; i++) {
			now += STEP_MS;
			session.processFrame(makeFrame(now, targets, generation), now);
			if (session.getState().name === 'HOLDING' && session.getState().holdAccumulatedMs > 100)
				break;
		}
		expect(session.getState().name).toBe('HOLDING');
		expect(session.getState().holdAccumulatedMs).toBeGreaterThan(0);

		const staleFrame = makeFrame(now - 5000, targets, generation);
		const step = session.processFrame(staleFrame, now + STEP_MS);
		expect(step.pipeline.accepted).toBe(false);
		expect(step.pipeline.rejectReason).toBe('stale-age');
		expect(step.activation).toBe('invalid');
		expect(step.ceremony.state.name).toBe('TRACKING');
		expect(step.ceremony.state.holdAccumulatedMs).toBe(0);
	});
});
