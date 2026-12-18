import { describe, expect, it } from 'vitest';
import { createDefaultCalibration, createDefaultCameraSettings } from '../domain/defaults';
import {
	type BenchmarkResult,
	type BenchmarkSample,
	buildDiagnosticReport,
	type DiagnosticReportInput,
	summarizeBenchmark,
	toMarkdownReport
} from './diagnostic-report';
import type { FeatureCheck } from './features';
import { PipelineDiagnostics } from './pipeline-diagnostics';
import type { ProviderStatus } from './types';

const features: FeatureCheck[] = [
	{ id: 'worker', label: 'Web Worker (module)', supported: true, required: true, note: 'ok' },
	{ id: 'webgl2', label: 'WebGL2', supported: false, required: false, note: 'missing' }
];

function sample(overrides: Partial<BenchmarkSample> = {}): BenchmarkSample {
	return {
		tSec: 1,
		inferenceFps: 30,
		avgInferenceMs: 10,
		p95InferenceMs: 15,
		dropRatio: 0,
		hands: 2,
		openPalms: 2,
		validZones: 2,
		anyGrace: false,
		...overrides
	};
}

describe('benchmark summary', () => {
	it('aggregates FPS, latency, drops and detection percentages', () => {
		const summary = summarizeBenchmark({
			durationMs: 60_000,
			trackingLossEvents: 2,
			samples: [
				sample({
					inferenceFps: 30,
					avgInferenceMs: 10,
					p95InferenceMs: 15,
					hands: 2,
					validZones: 2
				}),
				sample({
					inferenceFps: 20,
					avgInferenceMs: 20,
					p95InferenceMs: 35,
					dropRatio: 0.1,
					hands: 1,
					validZones: 1
				}),
				sample({
					inferenceFps: 10,
					avgInferenceMs: 30,
					p95InferenceMs: 50,
					hands: 0,
					validZones: 0
				})
			]
		});
		expect(summary.sampleCount).toBe(3);
		expect(summary.inferenceFpsAvg).toBeCloseTo(20, 6);
		expect(summary.inferenceFpsMin).toBe(10);
		expect(summary.avgInferenceMs).toBeCloseTo(20, 6);
		expect(summary.p95InferenceMs).toBe(50);
		expect(summary.dropRatio).toBeCloseTo(0.1 / 3, 6);
		expect(summary.trackingLossEvents).toBe(2);
		expect(summary.handsDetectedPct).toBeCloseTo((2 / 3) * 100, 6);
		expect(summary.twoHandsPct).toBeCloseTo((1 / 3) * 100, 6);
		expect(summary.allZonesValidPct).toBeCloseTo((2 / 3) * 100, 6);
	});

	it('returns zeros for an empty sample set', () => {
		const summary = summarizeBenchmark({ durationMs: 0, samples: [], trackingLossEvents: 0 });
		expect(summary.inferenceFpsAvg).toBe(0);
		expect(summary.inferenceFpsMin).toBe(0);
		expect(summary.handsDetectedPct).toBe(0);
	});
});

describe('diagnostic report export', () => {
	const calibration = createDefaultCalibration('evt_test', 2);
	const camera = createDefaultCameraSettings();
	const status: ProviderStatus = {
		kind: 'simulated',
		state: 'running',
		delegate: 'SIMULATED',
		captureFps: 30,
		inferenceFps: 30,
		dropRatio: 0,
		framesCaptured: 100,
		framesProcessed: 100,
		framesDropped: 0,
		avgInferenceMs: 4,
		p95InferenceMs: 5,
		actualWidth: 1280,
		actualHeight: 720
	};
	const benchmark: BenchmarkResult = {
		startedAt: '2026-12-17T00:00:00.000Z',
		plannedDurationMs: 60_000,
		source: 'simulated',
		delegate: 'SIMULATED',
		simulated: true,
		cameraResolution: '1280×720',
		samples: [],
		summary: summarizeBenchmark({ durationMs: 0, samples: [], trackingLossEvents: 0 })
	};

	function input(overrides: Partial<DiagnosticReportInput> = {}): DiagnosticReportInput {
		return {
			generatedAt: '2026-12-17T00:00:00.000Z',
			appVersion: '0.1.0',
			userAgent: 'test-agent',
			platform: 'test-platform',
			source: 'simulated',
			providerStatus: status,
			calibration,
			camera,
			features,
			pipeline: null,
			rejectedFrames: {},
			trackingLossEvents: 0,
			benchmark: null,
			...overrides
		};
	}

	it('marks simulated reports as not real camera validation and excludes frames', () => {
		const report = buildDiagnosticReport(input());
		expect(report.source).toBe('simulated');
		expect(report.simulated).toBe(true);
		expect(report.cameraFramesIncluded).toBe(false);
		expect(report.hardwareValidationNotice).toContain('NOT real camera');
		expect(report.handednessNote).toContain('not detection or tracking confidence');
		expect(report.features).toHaveLength(2);
	});

	it('does not claim simulated validation for a live-source report', () => {
		const report = buildDiagnosticReport(
			input({
				source: 'mediapipe',
				providerStatus: { ...status, kind: 'mediapipe', delegate: 'GPU' }
			})
		);
		expect(report.simulated).toBe(false);
		expect(report.hardwareValidationNotice).toContain('do not replace manual hardware validation');
	});

	it('renders a Markdown report with provider, calibration, features and benchmark sections', () => {
		const report = buildDiagnosticReport(input({ benchmark, trackingLossEvents: 3 }));
		const md = toMarkdownReport(report);
		expect(md).toContain('# Ignite — Diagnostic Report');
		expect(md).toContain('Source: **simulated** (SIMULATED)');
		expect(md).toContain('Camera frames included: no');
		expect(md).toContain('## Calibration');
		expect(md).toContain('## Browser feature checks');
		expect(md).toContain('FAIL — WebGL2');
		expect(md).toContain('SIMULATED — not hardware validation');
		expect(md).toContain('handedness score is label confidence only');
	});

	it('exports pipeline continuity without camera frame data', () => {
		const diagnostics = new PipelineDiagnostics();
		diagnostics.record('video-frame', 1000);
		diagnostics.record('worker-result', 1020, { state: 'TRACKING' });
		const continuity = diagnostics.snapshot({
			now: 1050,
			visibility: 'hidden',
			focused: false,
			operatorFullscreen: false,
			displayFullscreen: true,
			displayVisibility: 'visible',
			connected: true,
			state: 'COUNTDOWN',
			sessionId: 'sess-test',
			snapshotSequence: 12
		});
		const report = buildDiagnosticReport(input({ continuity }));
		const markdown = toMarkdownReport(report);
		expect(report.continuity?.cameraFramesIncluded).toBe(false);
		expect(markdown).toContain('## Pipeline continuity');
		expect(markdown).toContain('COUNTDOWN');
		expect(markdown).toContain('snapshot sequence 12');
		expect(JSON.stringify(report.continuity)).not.toContain('landmarks');
	});
});
