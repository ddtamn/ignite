export interface OneEuroParams {
	minCutoff: number;
	beta: number;
	dCutoff: number;
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

/** Slider `smoothing` 0..1 (default 0.5) mapped to One Euro parameters (HAND-TRACKING §8). */
export function oneEuroParams(smoothing: number): OneEuroParams {
	const t = Math.max(0, Math.min(1, smoothing));
	return {
		minCutoff: lerp(2.0, 0.4, t),
		beta: lerp(0.001, 0.05, t),
		dCutoff: 1.0
	};
}

export function smoothingAlpha(cutoffHz: number, dtSeconds: number): number {
	const tau = 1 / (2 * Math.PI * Math.max(1e-6, cutoffHz));
	return 1 / (1 + tau / Math.max(1e-6, dtSeconds));
}

function lowPass(value: number, previous: number, alpha: number): number {
	return alpha * value + (1 - alpha) * previous;
}

export class OneEuroFilter {
	private xPrev: number | undefined;
	private dxPrev = 0;
	private tPrevMs: number | undefined;

	constructor(public params: OneEuroParams) {}

	setParams(params: OneEuroParams): void {
		this.params = params;
	}

	reset(): void {
		this.xPrev = undefined;
		this.dxPrev = 0;
		this.tPrevMs = undefined;
	}

	filter(value: number, timestampMs: number): number {
		if (this.tPrevMs === undefined || this.xPrev === undefined) {
			this.tPrevMs = timestampMs;
			this.xPrev = value;
			this.dxPrev = 0;
			return value;
		}
		const dt = (timestampMs - this.tPrevMs) / 1000;
		if (!(dt > 0)) {
			// Duplicate or backwards timestamp: hold the previous filtered value.
			return this.xPrev;
		}
		const dx = (value - this.xPrev) / dt;
		const edx = lowPass(dx, this.dxPrev, smoothingAlpha(this.params.dCutoff, dt));
		const cutoff = this.params.minCutoff + this.params.beta * Math.abs(edx);
		const filtered = lowPass(value, this.xPrev, smoothingAlpha(cutoff, dt));
		this.xPrev = filtered;
		this.dxPrev = edx;
		this.tPrevMs = timestampMs;
		return filtered;
	}
}
