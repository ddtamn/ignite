import type { PipelineStage } from '../tracking/pipeline-diagnostics';

export type RuntimePocStage =
	PipelineStage | 'display-raf' | 'command' | 'ceremony-state' | 'fullscreen' | 'visibility';

export interface RuntimePocStageMetric {
	count: number;
	lastAtMs: number | null;
	lastGapMs: number | null;
	maxGapMs: number;
	gapCount: number;
}

export interface RuntimePocEvent {
	stage: RuntimePocStage;
	monotonicAtMs: number;
	wallAt: string;
	gapMs: number | null;
	detail?: string;
}

const EVENT_LIMIT = 1500;
const MARKER_STAGES = new Set<RuntimePocStage>([
	'command',
	'ceremony-state',
	'fullscreen',
	'visibility',
	'lifecycle-marker',
	'worker-error',
	'frame-capture-failed',
	'camera-track-ended'
]);

export class RuntimePocRecorder {
	private events: RuntimePocEvent[] = [];
	private lastAt = new Map<RuntimePocStage, number>();
	private lastDetail = new Map<RuntimePocStage, string>();
	private metrics = new Map<RuntimePocStage, RuntimePocStageMetric>();

	record(stage: RuntimePocStage, at = performance.now(), detail?: string): void {
		const previous = this.lastAt.get(stage);
		const gapMs = previous === undefined ? null : Math.max(0, at - previous);
		const current = this.metrics.get(stage) ?? {
			count: 0,
			lastAtMs: null,
			lastGapMs: null,
			maxGapMs: 0,
			gapCount: 0
		};
		current.count += 1;
		current.lastAtMs = at;
		current.lastGapMs = gapMs;
		if (gapMs !== null && gapMs >= 250) {
			current.maxGapMs = Math.max(current.maxGapMs, gapMs);
			current.gapCount += 1;
		}
		this.metrics.set(stage, current);
		this.lastAt.set(stage, at);
		const detailChanged = detail !== undefined && detail !== this.lastDetail.get(stage);
		if (detail !== undefined) this.lastDetail.set(stage, detail);
		if (
			current.count === 1 ||
			(gapMs !== null && gapMs >= 250) ||
			MARKER_STAGES.has(stage) ||
			detailChanged
		) {
			this.events.push({
				stage,
				monotonicAtMs: at,
				wallAt: new Date().toISOString(),
				gapMs,
				...(detail ? { detail } : {})
			});
			if (this.events.length > EVENT_LIMIT) this.events.splice(0, this.events.length - EVENT_LIMIT);
		}
	}

	snapshot(): {
		stages: Record<string, RuntimePocStageMetric>;
		events: RuntimePocEvent[];
	} {
		return {
			stages: Object.fromEntries(
				[...this.metrics].map(([stage, metric]) => [stage, { ...metric }])
			),
			events: this.events.map((event) => ({ ...event }))
		};
	}

	clear(): void {
		this.events = [];
		this.lastAt.clear();
		this.lastDetail.clear();
		this.metrics.clear();
	}
}
