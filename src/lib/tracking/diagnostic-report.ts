import type { CalibrationProfile, CameraSettings } from '../domain/types';
import type { FeatureCheck } from './features';
import type { PipelineResult } from './pipeline';
import type { PipelineDiagnosticsSnapshot } from './pipeline-diagnostics';
import type { ProviderStatus, TrackingSource } from './types';

export interface BenchmarkSample {
	tSec: number;
	inferenceFps: number;
	avgInferenceMs: number;
	p95InferenceMs: number;
	dropRatio: number;
	hands: number;
	openPalms: number;
	validZones: number;
	anyGrace: boolean;
}

export interface BenchmarkSummary {
	durationMs: number;
	sampleCount: number;
	inferenceFpsAvg: number;
	inferenceFpsMin: number;
	avgInferenceMs: number;
	p95InferenceMs: number;
	dropRatio: number;
	trackingLossEvents: number;
	handsDetectedPct: number;
	twoHandsPct: number;
	allZonesValidPct: number;
}

export interface BenchmarkResult {
	startedAt: string;
	plannedDurationMs: number;
	source: TrackingSource;
	delegate: string;
	simulated: boolean;
	cameraResolution: string;
	samples: BenchmarkSample[];
	summary: BenchmarkSummary;
}

export function summarizeBenchmark(input: {
	durationMs: number;
	samples: BenchmarkSample[];
	trackingLossEvents: number;
}): BenchmarkSummary {
	const samples = input.samples;
	const n = samples.length;
	const avg = (values: number[]) =>
		values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : 0;
	const fpsValues = samples.map((s) => s.inferenceFps);
	return {
		durationMs: input.durationMs,
		sampleCount: n,
		inferenceFpsAvg: avg(fpsValues),
		inferenceFpsMin: fpsValues.length > 0 ? Math.min(...fpsValues) : 0,
		avgInferenceMs: avg(samples.map((s) => s.avgInferenceMs)),
		p95InferenceMs: samples.length > 0 ? Math.max(...samples.map((s) => s.p95InferenceMs)) : 0,
		dropRatio: avg(samples.map((s) => s.dropRatio)),
		trackingLossEvents: input.trackingLossEvents,
		handsDetectedPct: n > 0 ? (samples.filter((s) => s.hands >= 1).length / n) * 100 : 0,
		twoHandsPct: n > 0 ? (samples.filter((s) => s.hands >= 2).length / n) * 100 : 0,
		allZonesValidPct: n > 0 ? (samples.filter((s) => s.validZones > 0).length / n) * 100 : 0
	};
}

export interface ReportHandSummary {
	trackerId: string;
	openPalm: boolean;
	openPalmGeometry: boolean;
	quality: number;
	palmSize: number;
	palmCenter: { x: number; y: number };
	assignedZone?: string;
	rejectReasons: string[];
}

export interface DiagnosticReportInput {
	generatedAt: string;
	appVersion: string;
	userAgent: string;
	platform: string;
	source: TrackingSource;
	providerStatus: ProviderStatus;
	calibration: CalibrationProfile;
	camera: CameraSettings;
	features: FeatureCheck[];
	pipeline: PipelineResult | null;
	rejectedFrames: Record<string, number>;
	trackingLossEvents: number;
	benchmark: BenchmarkResult | null;
	continuity?: PipelineDiagnosticsSnapshot | null;
	reportNotes?: string;
}

export interface DiagnosticReport {
	reportVersion: string;
	generatedAt: string;
	source: TrackingSource;
	simulated: boolean;
	hardwareValidationNotice: string;
	cameraFramesIncluded: false;
	privacyNote: string;
	handednessNote: string;
	application: {
		name: string;
		version: string;
		userAgent: string;
		platform: string;
	};
	provider: ProviderStatus;
	features: FeatureCheck[];
	cameraSettings: CameraSettings;
	calibration: CalibrationProfile;
	pipeline: {
		rejectedFrames: Record<string, number>;
		trackingLossEvents: number;
		hands: ReportHandSummary[];
		zones: NonNullable<PipelineResult['zones']>;
		allRequiredValid: boolean;
		anyGrace: boolean;
		validHandCount: number;
		handAssignments: Record<string, string>;
		hold: {
			status: string;
			accumulatedMs: number;
			progress: number;
			holdComplete: boolean;
		};
	};
	benchmark: BenchmarkResult | null;
	continuity: PipelineDiagnosticsSnapshot | null;
	notes?: string;
}

export function buildDiagnosticReport(input: DiagnosticReportInput): DiagnosticReport {
	const simulated = input.source === 'simulated';
	const pipeline = input.pipeline;
	const hands: ReportHandSummary[] = (pipeline?.hands ?? []).map((hand) => ({
		trackerId: hand.trackerId,
		openPalm: hand.openPalm,
		openPalmGeometry: hand.openPalmGeometry,
		quality: Number(hand.trackingQuality.toFixed(4)),
		palmSize: Number(hand.palmSize.toFixed(4)),
		palmCenter: {
			x: Number(hand.palmCenter.x.toFixed(4)),
			y: Number(hand.palmCenter.y.toFixed(4))
		},
		assignedZone: pipeline?.handAssignments[hand.trackerId],
		rejectReasons: hand.rejectReasons
	}));
	return {
		reportVersion: 'weblwk-ils.diagnostics.v1',
		generatedAt: input.generatedAt,
		source: input.source,
		simulated,
		hardwareValidationNotice: simulated
			? 'SIMULATED provider — this report is NOT real camera or hardware validation.'
			: 'Live MediaPipe provider — automated checks do not replace manual hardware validation.',
		cameraFramesIncluded: false,
		privacyNote:
			'No camera frames, screenshots or video recordings are stored or included in this report.',
		handednessNote:
			'MediaPipe handedness score is label confidence only, not detection or tracking confidence.',
		application: {
			name: 'Ignite Demo',
			version: input.appVersion,
			userAgent: input.userAgent,
			platform: input.platform
		},
		provider: input.providerStatus,
		features: input.features,
		cameraSettings: input.camera,
		calibration: input.calibration,
		pipeline: {
			rejectedFrames: input.rejectedFrames,
			trackingLossEvents: input.trackingLossEvents,
			hands,
			zones: pipeline?.zones ?? [],
			allRequiredValid: pipeline?.allRequiredValid ?? false,
			anyGrace: pipeline?.anyGrace ?? false,
			validHandCount: pipeline?.validHandCount ?? 0,
			handAssignments: pipeline?.handAssignments ?? {},
			hold: {
				status: pipeline?.hold.status ?? 'invalid',
				accumulatedMs: pipeline?.hold.accumulatedMs ?? 0,
				progress: pipeline?.hold.progress ?? 0,
				holdComplete: pipeline?.hold.holdComplete ?? false
			}
		},
		benchmark: input.benchmark,
		continuity: input.continuity ?? null,
		notes: input.reportNotes
	};
}

export function toMarkdownReport(report: DiagnosticReport): string {
	const lines: string[] = [];
	lines.push('# Ignite — Diagnostic Report');
	lines.push('');
	lines.push(`- Generated: ${report.generatedAt}`);
	lines.push(
		`- Source: **${report.source}**${report.simulated ? ' (SIMULATED)' : ' (Live camera)'}`
	);
	lines.push(`- Notice: ${report.hardwareValidationNotice}`);
	lines.push(`- Camera frames included: ${report.cameraFramesIncluded ? 'yes' : 'no'}`);
	lines.push(`- App: ${report.application.name} v${report.application.version}`);
	lines.push(`- Platform: ${report.application.platform}`);
	lines.push(`- User agent: ${report.application.userAgent}`);
	lines.push('');
	lines.push('## Provider');
	lines.push('');
	lines.push(`- State: ${report.provider.state}`);
	lines.push(`- Delegate: ${report.provider.delegate}`);
	if (report.provider.delegateFallbackReason) {
		lines.push(`- Delegate fallback reason: ${report.provider.delegateFallbackReason}`);
	}
	if (report.provider.error) lines.push(`- Error: ${report.provider.error}`);
	const p = report.provider;
	lines.push(`- Camera resolution (actual): ${p.actualWidth ?? '—'}×${p.actualHeight ?? '—'}`);
	lines.push(
		`- Requested: ${p.requestedWidth ?? '—'}×${p.requestedHeight ?? '—'} @ ${p.requestedFrameRate ?? '—'} fps`
	);
	lines.push(`- Inference FPS: ${p.inferenceFps.toFixed(1)}`);
	lines.push(`- Capture FPS: ${p.captureFps.toFixed(1)}`);
	if (p.lastCaptureAt !== undefined && p.lastCaptureAt !== null) {
		lines.push(`- Last camera frame capture (performance.now): ${p.lastCaptureAt.toFixed(1)} ms`);
	}
	lines.push(
		`- Inference latency avg / p95: ${p.avgInferenceMs.toFixed(2)} ms / ${p.p95InferenceMs.toFixed(2)} ms`
	);
	lines.push(`- Drop ratio: ${(p.dropRatio * 100).toFixed(1)}%`);
	lines.push(
		`- Frames captured / processed / dropped: ${p.framesCaptured} / ${p.framesProcessed} / ${p.framesDropped}`
	);
	lines.push('');
	lines.push('## Pipeline state');
	lines.push('');
	const pl = report.pipeline;
	lines.push(
		`- Valid hand count: ${pl.validHandCount}; all zones valid: ${pl.allRequiredValid}; any grace: ${pl.anyGrace}`
	);
	lines.push(
		`- Hold: ${(pl.hold.progress * 100).toFixed(1)}% (${pl.hold.accumulatedMs.toFixed(0)} ms), complete: ${pl.hold.holdComplete}`
	);
	lines.push(`- Tracking loss events: ${pl.trackingLossEvents}`);
	lines.push(`- Rejected frames: ${JSON.stringify(pl.rejectedFrames)}`);
	if (report.continuity) {
		const c = report.continuity;
		lines.push('');
		lines.push('## Pipeline continuity');
		lines.push('');
		lines.push(`- Timestamp: ${c.wallAt} (performance.now ${c.monotonicAtMs.toFixed(1)} ms)`);
		lines.push(
			`- Operator: visibility ${c.visibility}; focused ${c.focused}; fullscreen ${c.operatorFullscreen}`
		);
		lines.push(
			`- Display: visibility ${c.displayVisibility}; fullscreen ${c.displayFullscreen}; connected ${c.connected}`
		);
		lines.push(
			`- Ceremony: ${c.state}; session ${c.sessionId}; snapshot sequence ${c.snapshotSequence}`
		);
		lines.push(`- Camera frames included: ${c.cameraFramesIncluded ? 'yes' : 'no'}`);
		if (c.camera) {
			lines.push(
				`- Camera runtime: stream ${c.camera.streamActive ? 'active' : 'inactive'}; track ${c.camera.trackState}; video readyState ${c.camera.videoReadyState ?? '—'}; currentTime ${c.camera.videoCurrentTimeSec?.toFixed(2) ?? '—'} s; frame time advances ${c.camera.videoTimeAdvanceCount}`
			);
			lines.push(
				`- MediaPipe worker: ${c.camera.workerReady ? 'ready' : 'not ready'}; frame posts/received ${c.camera.workerFramesPosted}/${c.camera.workerFramesReceived}; results ${c.camera.workerResults}; stale frames/results ${c.camera.staleWorkerFrames}/${c.camera.staleWorkerResults}; in flight ${c.camera.inFlight}`
			);
		}
		if (c.display) {
			lines.push(
				`- Display runtime: focused ${c.display.focused}; accepted snapshots ${c.display.acceptedSnapshotCount}; rejected snapshots ${c.display.rejectedSnapshotCount}; last snapshot age ${c.display.lastSnapshotAgeMs?.toFixed(0) ?? '—'} ms; render FPS ${c.display.rendererFps}`
			);
		}
		lines.push('');
		lines.push('| Stage | Rate Hz | Last gap ms | Max gap ms | Count | Gaps >=250 ms |');
		lines.push('|---|---:|---:|---:|---:|---:|');
		for (const [stage, metric] of Object.entries(c.stages)) {
			lines.push(
				`| ${stage} | ${metric.rateHz.toFixed(1)} | ${metric.lastGapMs?.toFixed(1) ?? '—'} | ${metric.maxGapMs.toFixed(1)} | ${metric.eventCount} | ${metric.gapCount} |`
			);
		}
		lines.push('');
		lines.push(
			'Recent timing events contain stage timestamps and sequence/state labels only; no camera frames or landmarks.'
		);
	}
	if (pl.hands.length > 0) {
		lines.push('');
		lines.push(
			'| Tracker | Open palm | Geometry | Quality | Palm size | Assigned zone | Reject reasons |'
		);
		lines.push(
			'|---------|-----------|----------|---------|-----------|---------------|----------------|'
		);
		for (const hand of pl.hands) {
			lines.push(
				`| ${hand.trackerId} | ${hand.openPalm} | ${hand.openPalmGeometry} | ${hand.quality.toFixed(2)} | ${hand.palmSize.toFixed(3)} | ${hand.assignedZone ?? '—'} | ${hand.rejectReasons.join(', ') || '—'} |`
			);
		}
	}
	lines.push('');
	lines.push('### Zones');
	lines.push('');
	for (const zone of pl.zones) {
		lines.push(
			`- ${zone.id}: status ${zone.status}, hand ${zone.handId ?? '—'}, center (${zone.x}, ${zone.y}), radius ${zone.radius}`
		);
	}
	lines.push('');
	lines.push('## Calibration');
	lines.push('');
	lines.push('```json');
	lines.push(JSON.stringify(report.calibration, null, 2));
	lines.push('```');
	lines.push('');
	lines.push('## Camera settings');
	lines.push('');
	lines.push('```json');
	lines.push(JSON.stringify(report.cameraSettings, null, 2));
	lines.push('```');
	lines.push('');
	lines.push('## Browser feature checks');
	lines.push('');
	for (const feature of report.features) {
		lines.push(
			`- ${feature.supported ? 'PASS' : 'FAIL'} — ${feature.label}${feature.required ? ' (required)' : ' (optional)'}: ${feature.note}`
		);
	}
	lines.push('');
	lines.push('## Benchmark');
	lines.push('');
	if (!report.benchmark) {
		lines.push('No completed benchmark in this report.');
	} else {
		const b = report.benchmark;
		lines.push(
			`- Source: ${b.source}${b.simulated ? ' (SIMULATED — not hardware validation)' : ''}`
		);
		lines.push(`- Delegate: ${b.delegate}`);
		lines.push(`- Camera: ${b.cameraResolution}`);
		lines.push(
			`- Duration: ${(b.summary.durationMs / 1000).toFixed(1)} s (${b.summary.sampleCount} samples)`
		);
		lines.push(
			`- Inference FPS avg / min: ${b.summary.inferenceFpsAvg.toFixed(1)} / ${b.summary.inferenceFpsMin.toFixed(1)}`
		);
		lines.push(
			`- Inference latency avg / worst p95: ${b.summary.avgInferenceMs.toFixed(2)} ms / ${b.summary.p95InferenceMs.toFixed(2)} ms`
		);
		lines.push(`- Drop ratio: ${(b.summary.dropRatio * 100).toFixed(1)}%`);
		lines.push(`- Tracking loss events: ${b.summary.trackingLossEvents}`);
		lines.push(
			`- Samples with 1+ hand: ${b.summary.handsDetectedPct.toFixed(1)}%; 2 hands: ${b.summary.twoHandsPct.toFixed(1)}%; all zones valid: ${b.summary.allZonesValidPct.toFixed(1)}%`
		);
	}
	lines.push('');
	lines.push(`> ${report.handednessNote}`);
	lines.push('>');
	lines.push(`> ${report.privacyNote}`);
	if (report.notes) {
		lines.push('');
		lines.push('## Notes');
		lines.push('');
		lines.push(report.notes);
	}
	lines.push('');
	return lines.join('\n');
}

export function downloadTextFile(filename: string, content: string, mime: string): void {
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
