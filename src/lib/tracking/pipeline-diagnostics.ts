export type PipelineStage =
	| 'video-frame'
	| 'capture-request'
	| 'worker-frame-posted'
	| 'worker-frame-received'
	| 'worker-frame-stale'
	| 'worker-ready'
	| 'worker-error'
	| 'worker-result'
	| 'worker-result-stale'
	| 'frame-capture-failed'
	| 'camera-track-ended'
	| 'simulated-frame'
	| 'tracking'
	| 'frame-rejected'
	| 'activation'
	| 'ceremony-tick'
	| 'snapshot-send'
	| 'snapshot-receive'
	| 'display-render'
	| 'lifecycle-marker'
	| 'display-heartbeat';

export interface PipelineDiagnosticEvent {
	stage: PipelineStage;
	monotonicAtMs: number;
	wallAt: string;
	gapMs: number | null;
	sequence?: number;
	state?: string;
	generation?: number;
	count?: number;
	reason?: string;
}

export interface PipelineStageMetric {
	rateHz: number;
	lastAtMs: number | null;
	lastGapMs: number | null;
	eventCount: number;
	maxGapMs: number;
	gapCount: number;
}

export interface CameraRuntimeDiagnostics {
	streamActive: boolean;
	trackState: MediaStreamTrackState | 'unavailable';
	trackMuted: boolean | null;
	trackEnabled: boolean | null;
	videoReadyState: number | null;
	videoCurrentTimeSec: number | null;
	videoTimeAdvanceCount: number;
	lastVideoTimeAdvancedAtMs: number | null;
	videoFrameCallbackCount: number;
	captureRequestCount: number;
	workerReady: boolean;
	workerFramesPosted: number;
	workerFramesReceived: number;
	staleWorkerFrames: number;
	workerResults: number;
	staleWorkerResults: number;
	inFlight: boolean;
	generation: number;
	scheduler: 'requestVideoFrameCallback' | 'requestAnimationFrame' | 'stopped';
}

export interface DisplayRuntimeDiagnostics {
	focused: boolean;
	acceptedSnapshotCount: number;
	rejectedSnapshotCount: number;
	lastSnapshotSeq: number;
	lastSnapshotAgeMs: number | null;
	snapshotRateHz: number;
	renderedFrameCount: number;
	rendererFps: number;
}

export interface PipelineDiagnosticsSnapshot {
	monotonicAtMs: number;
	wallAt: string;
	visibility: DocumentVisibilityState | 'unavailable';
	focused: boolean;
	operatorFullscreen: boolean;
	displayFullscreen: boolean;
	displayVisibility: 'visible' | 'hidden' | 'unknown';
	connected: boolean;
	state: string;
	sessionId: string;
	snapshotSequence: number;
	stages: Record<PipelineStage, PipelineStageMetric>;
	events: PipelineDiagnosticEvent[];
	camera: CameraRuntimeDiagnostics | null;
	display: DisplayRuntimeDiagnostics | null;
	cameraFramesIncluded: false;
}

const WINDOW_MS = 1000;
const EVENT_LIMIT = 2000;

const STAGES: PipelineStage[] = [
	'video-frame',
	'capture-request',
	'worker-frame-posted',
	'worker-frame-received',
	'worker-frame-stale',
	'worker-ready',
	'worker-error',
	'worker-result',
	'worker-result-stale',
	'frame-capture-failed',
	'camera-track-ended',
	'simulated-frame',
	'tracking',
	'frame-rejected',
	'activation',
	'ceremony-tick',
	'snapshot-send',
	'snapshot-receive',
	'display-render',
	'lifecycle-marker',
	'display-heartbeat'
];

/** Timing counters only; frame pixels, landmarks and hand positions are never accepted. */
export class PipelineDiagnostics {
	private events: PipelineDiagnosticEvent[] = [];
	private metrics = new Map<
		PipelineStage,
		{
			count: number;
			lastAtMs: number | null;
			lastGapMs: number | null;
			maxGapMs: number;
			gapCount: number;
			recent: Array<{ at: number; count: number }>;
			lastState?: string;
		}
	>();

	record(
		stage: PipelineStage,
		monotonicAtMs: number,
		meta: {
			sequence?: number;
			state?: string;
			generation?: number;
			count?: number;
			reason?: string;
		} = {}
	): void {
		const metric = this.metrics.get(stage) ?? {
			count: 0,
			lastAtMs: null,
			lastGapMs: null,
			maxGapMs: 0,
			gapCount: 0,
			recent: []
		};
		const gapMs = metric.lastAtMs === null ? null : Math.max(0, monotonicAtMs - metric.lastAtMs);
		const count = Math.max(1, Math.trunc(meta.count ?? 1));
		metric.count += count;
		metric.lastAtMs = monotonicAtMs;
		metric.lastGapMs = gapMs;
		metric.recent.push({ at: monotonicAtMs, count });
		metric.recent = metric.recent.filter((sample) => monotonicAtMs - sample.at <= WINDOW_MS);
		if (gapMs !== null && gapMs >= 250) {
			metric.gapCount += 1;
			metric.maxGapMs = Math.max(metric.maxGapMs, gapMs);
		}
		const stateChanged = meta.state !== undefined && meta.state !== metric.lastState;
		if (meta.state !== undefined) metric.lastState = meta.state;
		this.metrics.set(stage, metric);

		// Keep only first samples, long gaps, explicit errors and state changes in the event ring.
		const keepEvent =
			gapMs === null ||
			(gapMs !== null && gapMs >= 250) ||
			stateChanged ||
			meta.reason !== undefined;
		if (!keepEvent) return;

		const event: PipelineDiagnosticEvent = {
			stage,
			monotonicAtMs,
			wallAt: new Date().toISOString(),
			gapMs,
			...(meta.sequence !== undefined ? { sequence: meta.sequence } : {}),
			...(meta.state !== undefined ? { state: meta.state } : {}),
			...(meta.generation !== undefined ? { generation: meta.generation } : {}),
			...(meta.count !== undefined ? { count } : {}),
			...(meta.reason !== undefined ? { reason: meta.reason } : {})
		};
		this.events.push(event);
		if (this.events.length > EVENT_LIMIT) this.events.splice(0, this.events.length - EVENT_LIMIT);
	}

	snapshot(input: {
		now: number;
		visibility: DocumentVisibilityState | 'unavailable';
		focused: boolean;
		operatorFullscreen: boolean;
		displayFullscreen: boolean;
		displayVisibility: 'visible' | 'hidden' | 'unknown';
		connected: boolean;
		state: string;
		sessionId: string;
		snapshotSequence: number;
		camera?: CameraRuntimeDiagnostics | null;
		display?: DisplayRuntimeDiagnostics | null;
	}): PipelineDiagnosticsSnapshot {
		const stages = Object.fromEntries(
			STAGES.map((stage) => {
				const metric = this.metrics.get(stage) ?? {
					count: 0,
					lastAtMs: null,
					lastGapMs: null,
					maxGapMs: 0,
					gapCount: 0,
					recent: []
				};
				return [
					stage,
					{
						rateHz: metric.recent.reduce((sum, sample) => sum + sample.count, 0),
						lastAtMs: metric.lastAtMs,
						lastGapMs: metric.lastGapMs,
						eventCount: metric.count,
						maxGapMs: metric.maxGapMs,
						gapCount: metric.gapCount
					}
				];
			})
		) as Record<PipelineStage, PipelineStageMetric>;

		return {
			monotonicAtMs: input.now,
			wallAt: new Date().toISOString(),
			visibility: input.visibility,
			focused: input.focused,
			operatorFullscreen: input.operatorFullscreen,
			displayFullscreen: input.displayFullscreen,
			displayVisibility: input.displayVisibility,
			connected: input.connected,
			state: input.state,
			sessionId: input.sessionId,
			snapshotSequence: input.snapshotSequence,
			stages,
			events: this.events.map((event) => ({ ...event })),
			camera: input.camera ?? null,
			display: input.display ?? null,
			cameraFramesIncluded: false
		};
	}

	clear(): void {
		this.events = [];
		this.metrics.clear();
	}
}
