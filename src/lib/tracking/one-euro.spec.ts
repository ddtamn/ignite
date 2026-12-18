import { describe, expect, it } from 'vitest';
import { MetricsTracker } from './metrics';
import { OneEuroFilter, oneEuroParams, smoothingAlpha } from './one-euro';

describe('One Euro smoothing', () => {
	it('maps smoothing slider to minCutoff and beta ranges', () => {
		expect(oneEuroParams(0).minCutoff).toBeCloseTo(2.0, 6);
		expect(oneEuroParams(1).minCutoff).toBeCloseTo(0.4, 6);
		expect(oneEuroParams(0).beta).toBeCloseTo(0.001, 6);
		expect(oneEuroParams(1).beta).toBeCloseTo(0.05, 6);
		expect(oneEuroParams(0.5).dCutoff).toBe(1.0);
	});

	it('returns the first sample and holds the last value on duplicate timestamps', () => {
		const filter = new OneEuroFilter(oneEuroParams(0.5));
		expect(filter.filter(0.4, 1000)).toBe(0.4);
		expect(filter.filter(0.9, 1000)).toBe(0.4);
	});

	it('smooths a step change more at high smoothing', () => {
		const low = new OneEuroFilter(oneEuroParams(0));
		const high = new OneEuroFilter(oneEuroParams(1));
		low.filter(0, 0);
		high.filter(0, 0);
		const lowOut = low.filter(1, 100);
		const highOut = high.filter(1, 100);
		expect(lowOut).toBeGreaterThan(highOut);
		expect(highOut).toBeGreaterThan(0);
		expect(lowOut).toBeLessThan(1);
	});

	it('keeps a constant signal constant and resets cleanly', () => {
		const filter = new OneEuroFilter(oneEuroParams(0.5));
		let previous = 0.25;
		for (let t = 0; t <= 1000; t += 33) {
			previous = filter.filter(0.25, t);
			expect(previous).toBeCloseTo(0.25, 6);
		}
		filter.reset();
		expect(filter.filter(0.9, 2000)).toBe(0.9);
	});

	it('alpha grows with cutoff and dt', () => {
		expect(smoothingAlpha(4, 0.1)).toBeGreaterThan(smoothingAlpha(1, 0.1));
		expect(smoothingAlpha(4, 0.2)).toBeGreaterThan(smoothingAlpha(4, 0.05));
	});
});

describe('inference metrics', () => {
	it('tracks FPS, drop ratio and latency percentiles within the rolling window', () => {
		const m = new MetricsTracker();
		for (let i = 0; i < 10; i++) {
			const t = 1000 + i * 33;
			m.onCaptured(t);
			m.onProcessed(t, i < 9 ? i + 1 : 50);
		}
		m.onCaptured(1400);
		m.onDropped(1400);
		const snap = m.snapshot(1400);
		expect(snap.framesProcessed).toBe(10);
		expect(snap.framesDropped).toBe(1);
		expect(snap.framesCaptured).toBe(11);
		expect(snap.captureFps).toBe(11);
		expect(snap.inferenceFps).toBe(10);
		expect(snap.lastCaptureAt).toBe(1400);
		expect(snap.lastProcessedAt).toBe(1297);
		expect(snap.dropRatio).toBeCloseTo(1 / 11, 5);
		expect(snap.p95InferenceMs).toBeGreaterThanOrEqual(50);
		expect(snap.avgInferenceMs).toBeGreaterThan(0);
	});
});
