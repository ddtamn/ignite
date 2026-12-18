import type { CameraSettings } from '../domain/types';
import { allocateGeneration } from './generation';
import { inverseTransformPoint, type Point, processedDimensions } from './geometry';
import { clamp01 } from './mapping';
import { MetricsTracker } from './metrics';
import { buildSimulatedHandLandmarks, type SimulatedGesture } from './simulated-hand';
import type {
	ProviderStatus,
	RawDetectedHand,
	TrackingFrame,
	TrackingOptions,
	TrackingProvider,
	TrackingSource
} from './types';

export interface SimulatedMotion {
	ampX: number;
	ampY: number;
	frequencyHz: number;
}

/** Target position is in processed camera coordinates, so mapping lands on display targets. */
export interface SimulatedHandTarget {
	x: number;
	y: number;
	gesture: SimulatedGesture;
	palmSize?: number;
	handednessLabel?: string;
	handednessScore?: number;
	motion?: SimulatedMotion;
}

const SIM_RAW_WIDTH = 1280;
const SIM_RAW_HEIGHT = 720;

function defaultStatus(): ProviderStatus {
	return {
		kind: 'simulated',
		state: 'idle',
		delegate: 'SIMULATED',
		captureFps: 0,
		inferenceFps: 0,
		dropRatio: 0,
		framesCaptured: 0,
		framesProcessed: 0,
		framesDropped: 0,
		avgInferenceMs: 0,
		p95InferenceMs: 0
	};
}

/**
 * Simulated tracking provider for Demo Mode and automated tests. It never touches the camera.
 * Frames carry source 'simulated' and a generation so the pipeline can reject cross-mode frames.
 */
export class SimulatedTrackingProvider implements TrackingProvider {
	readonly kind: TrackingSource = 'simulated';
	private status: ProviderStatus = defaultStatus();
	private frameCallbacks = new Set<(frame: TrackingFrame) => void>();
	private statusCallbacks = new Set<(status: ProviderStatus) => void>();
	private metrics = new MetricsTracker();
	private targets: SimulatedHandTarget[] = [];
	private camera: CameraSettings | null = null;
	private generation = 0;
	private running = false;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private startedAt = 0;
	private frameIndex = 0;
	private lossUntil = 0;
	private lastStatusEmitAt = 0;

	onFrame(cb: (frame: TrackingFrame) => void): () => void {
		this.frameCallbacks.add(cb);
		return () => this.frameCallbacks.delete(cb);
	}

	onStatus(cb: (status: ProviderStatus) => void): () => void {
		this.statusCallbacks.add(cb);
		return () => this.statusCallbacks.delete(cb);
	}

	getStatus(): ProviderStatus {
		return { ...this.status };
	}

	getGeneration(): number {
		return this.generation;
	}

	setHands(targets: SimulatedHandTarget[]): void {
		this.targets = targets.map((target) => ({ ...target }));
	}

	simulateLoss(durationMs: number): void {
		this.lossUntil = performance.now() + Math.max(0, durationMs);
	}

	private emitStatus(): void {
		const snapshot = this.getStatus();
		for (const cb of this.statusCallbacks) cb(snapshot);
	}

	private updateStatus(patch: Partial<ProviderStatus>, emit: boolean): void {
		this.status = { ...this.status, ...patch, kind: 'simulated', delegate: 'SIMULATED' };
		if (emit) this.emitStatus();
	}

	private buildHands(now: number): RawDetectedHand[] {
		if (now < this.lossUntil || !this.camera) return [];
		const camera = this.camera;
		const dims = processedDimensions(SIM_RAW_WIDTH, SIM_RAW_HEIGHT, camera.rotation);
		const aspect = dims.width / dims.height;
		const elapsedSec = (now - this.startedAt) / 1000;
		return this.targets.map((target, index) => {
			const motion = target.motion;
			const mx = motion ? Math.sin(2 * Math.PI * motion.frequencyHz * elapsedSec) * motion.ampX : 0;
			const my = motion ? Math.cos(2 * Math.PI * motion.frequencyHz * elapsedSec) * motion.ampY : 0;
			const processed: Point = {
				x: clamp01(target.x + mx),
				y: clamp01(target.y + my)
			};
			const processedLandmarks = buildSimulatedHandLandmarks({
				center: processed,
				aspect,
				palmSize: target.palmSize ?? 0.14,
				gesture: target.gesture
			});
			const rawLandmarks = processedLandmarks.map((p) => {
				const raw = inverseTransformPoint(p, camera);
				return { x: raw.x, y: raw.y, z: p.z ?? 0 };
			});
			return {
				landmarks: rawLandmarks,
				handednessLabel: target.handednessLabel ?? (index % 2 === 0 ? 'Left' : 'Right'),
				handednessScore: target.handednessScore ?? 0.92
			};
		});
	}

	private tick(): void {
		this.timer = null;
		if (!this.running) return;
		const now = performance.now();
		this.metrics.onCaptured(now);
		this.frameIndex += 1;
		const inferenceMs = 4 + (this.frameIndex % 3) * 0.5;
		this.metrics.onProcessed(now, inferenceMs);
		const frame: TrackingFrame = {
			source: 'simulated',
			generation: this.generation,
			captureTimestampMs: now,
			inferenceMs,
			imageWidth: SIM_RAW_WIDTH,
			imageHeight: SIM_RAW_HEIGHT,
			hands: this.buildHands(now)
		};
		for (const cb of this.frameCallbacks) cb(frame);
		if (now - this.lastStatusEmitAt >= 200) {
			this.lastStatusEmitAt = now;
			this.updateStatus(this.metrics.snapshot(now), true);
		}
		this.schedule();
	}

	private schedule(delay?: number): void {
		if (!this.running) return;
		const fps = Math.max(1, this.camera?.maxInferenceFps ?? 30);
		const wait = delay ?? 1000 / fps;
		this.timer = setTimeout(() => this.tick(), wait);
	}

	async start(options: TrackingOptions): Promise<void> {
		if (this.running) await this.stop();
		this.camera = { ...options.camera };
		this.metrics.reset();
		this.generation = allocateGeneration();
		this.running = true;
		this.startedAt = performance.now();
		this.frameIndex = 0;
		this.lossUntil = 0;
		this.lastStatusEmitAt = 0;
		this.updateStatus(
			{
				state: 'running',
				error: undefined,
				delegate: 'SIMULATED',
				cameraLabel: 'Simulasi (tanpa kamera)',
				requestedWidth: options.camera.width,
				requestedHeight: options.camera.height,
				requestedFrameRate: options.camera.frameRate,
				actualWidth: SIM_RAW_WIDTH,
				actualHeight: SIM_RAW_HEIGHT,
				actualFrameRate: options.camera.frameRate,
				...this.metrics.snapshot(performance.now())
			},
			true
		);
		this.schedule(0);
	}

	async stop(): Promise<void> {
		this.running = false;
		if (this.timer !== null) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		this.metrics.reset();
		this.updateStatus(
			{
				state: 'stopped',
				error: undefined,
				...this.metrics.snapshot(performance.now())
			},
			true
		);
	}

	updateSettings(settings: CameraSettings): void {
		this.camera = { ...settings };
	}
}

export function createSimulatedTrackingProvider(): SimulatedTrackingProvider {
	return new SimulatedTrackingProvider();
}
