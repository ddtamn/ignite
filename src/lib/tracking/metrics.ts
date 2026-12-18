export interface MetricsSnapshot {
	captureFps: number;
	inferenceFps: number;
	dropRatio: number;
	avgInferenceMs: number;
	p95InferenceMs: number;
	lastCaptureAt: number | null;
	lastProcessedAt: number | null;
	framesCaptured: number;
	framesProcessed: number;
	framesDropped: number;
}

const WINDOW_MS = 1000;
const RETENTION_MS = 2500;
const SAMPLE_LIMIT = 180;

export class MetricsTracker {
	private captures: number[] = [];
	private drops: number[] = [];
	private results: { t: number; ms: number }[] = [];
	private samples: number[] = [];
	private framesCaptured = 0;
	private framesProcessed = 0;
	private framesDropped = 0;

	reset(): void {
		this.captures = [];
		this.drops = [];
		this.results = [];
		this.samples = [];
		this.framesCaptured = 0;
		this.framesProcessed = 0;
		this.framesDropped = 0;
	}

	private prune(now: number): void {
		const cutoff = now - RETENTION_MS;
		while (this.captures.length > 0 && this.captures[0] < cutoff) this.captures.shift();
		while (this.drops.length > 0 && this.drops[0] < cutoff) this.drops.shift();
		while (this.results.length > 0 && this.results[0].t < cutoff) this.results.shift();
	}

	onCaptured(now: number): void {
		this.framesCaptured += 1;
		this.captures.push(now);
		this.prune(now);
	}

	onProcessed(now: number, inferenceMs: number): void {
		this.framesProcessed += 1;
		this.results.push({ t: now, ms: inferenceMs });
		this.samples.push(inferenceMs);
		if (this.samples.length > SAMPLE_LIMIT) this.samples.shift();
		this.prune(now);
	}

	onDropped(now: number): void {
		this.framesDropped += 1;
		this.drops.push(now);
		this.prune(now);
	}

	snapshot(now: number): MetricsSnapshot {
		this.prune(now);
		const windowStart = now - WINDOW_MS;
		const resultsInWindow = this.results.filter((r) => r.t >= windowStart);
		const capturesInWindow = this.captures.filter((t) => t >= windowStart);
		const dropsInWindow = this.drops.filter((t) => t >= windowStart).length;
		const framesInWindow = resultsInWindow.length + dropsInWindow;
		const sorted = [...this.samples].sort((a, b) => a - b);
		const avg =
			sorted.length > 0 ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : 0;
		const p95 =
			sorted.length > 0
				? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]
				: 0;
		return {
			captureFps: capturesInWindow.length,
			inferenceFps: resultsInWindow.length,
			dropRatio: framesInWindow > 0 ? dropsInWindow / framesInWindow : 0,
			avgInferenceMs: avg,
			p95InferenceMs: p95,
			lastCaptureAt: this.captures[this.captures.length - 1] ?? null,
			lastProcessedAt: this.results[this.results.length - 1]?.t ?? null,
			framesCaptured: this.framesCaptured,
			framesProcessed: this.framesProcessed,
			framesDropped: this.framesDropped
		};
	}
}
