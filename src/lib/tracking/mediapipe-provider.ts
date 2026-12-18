import type { CameraSettings } from '../domain/types';
import { canRunLiveTracking, detectBrowserFeatures } from './features';
import { allocateGeneration } from './generation';
import { type MetricsSnapshot, MetricsTracker } from './metrics';
import type { PipelineStage } from './pipeline-diagnostics';
import type {
	DelegateStatus,
	ProviderStatus,
	RawDetectedHand,
	TrackingFrame,
	TrackingOptions,
	TrackingProvider,
	TrackingSource
} from './types';

export const DEFAULT_CAMERA_WIDTH = 1280;
export const DEFAULT_CAMERA_HEIGHT = 720;

export interface ProviderDiagnosticEvent {
	stage: Extract<
		PipelineStage,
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
	>;
	monotonicAtMs: number;
	generation: number;
	reason?: string;
}

export interface MediaPipeRuntimeDiagnostics {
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

interface WorkerConfig {
	numHands: number;
	minHandDetectionConfidence: number;
	minHandPresenceConfidence: number;
	minTrackingConfidence: number;
	preferGpu: boolean;
}

type WorkerToMain =
	| { type: 'ready'; generation: number; delegate: 'GPU' | 'CPU'; fallbackReason?: string }
	| { type: 'delegate'; generation: number; delegate: 'GPU' | 'CPU'; fallbackReason?: string }
	| { type: 'frame-received'; generation: number; captureTimestampMs: number }
	| {
			type: 'result';
			generation: number;
			captureTimestampMs: number;
			inferenceMs: number;
			hands: RawDetectedHand[];
	  }
	| { type: 'fault'; generation: number; message: string; fatal: boolean };

const WORKER_INIT_TIMEOUT_MS = 30000;
// Windows/browser drivers can need a short moment to release a camera after track.stop().
const CAMERA_BUSY_RETRY_DELAYS_MS = [200, 400, 800];

function isCameraBusyError(error: unknown): boolean {
	const name = error instanceof DOMException || error instanceof Error ? error.name : '';
	if (name === 'NotReadableError' || name === 'TrackStartError') return true;
	const message = error instanceof Error ? error.message : String(error);
	return /could not start video source|device in use|kamera sedang dipakai/i.test(message);
}

export function describeCameraError(error: unknown): string {
	const name = error instanceof DOMException || error instanceof Error ? error.name : '';
	if (name === 'NotAllowedError' || name === 'SecurityError') {
		return 'Izin kamera ditolak. Izinkan akses kamera di browser, lalu coba lagi.';
	}
	if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
		return 'Kamera tidak ditemukan. Sambungkan webcam lalu muat ulang daftar kamera.';
	}
	if (name === 'NotReadableError' || name === 'TrackStartError') {
		return 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi kamera lain lalu coba lagi.';
	}
	if (name === 'OverconstrainedError') {
		return 'Resolusi atau frame rate yang diminta tidak didukung kamera ini.';
	}
	const message = error instanceof Error ? error.message : String(error);
	return `Kamera gagal dimulai: ${message}`;
}

function buildConstraints(
	settings: CameraSettings,
	includeDevice: boolean
): MediaStreamConstraints {
	const video: MediaTrackConstraints = {
		width: { ideal: settings.width },
		height: { ideal: settings.height },
		frameRate: { ideal: settings.frameRate }
	};
	if (includeDevice && settings.deviceId) video.deviceId = { exact: settings.deviceId };
	return { audio: false, video };
}

function defaultStatus(): ProviderStatus {
	return {
		kind: 'mediapipe',
		state: 'idle',
		delegate: 'unknown',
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
 * Live camera tracking provider. Runs MediaPipe HandLandmarker in a module Web Worker,
 * sends at most one ImageBitmap in flight, falls back from GPU to CPU and guards against
 * stale results by generation and capture timestamp.
 */
export class MediaPipeTrackingProvider implements TrackingProvider {
	readonly kind: TrackingSource = 'mediapipe';
	private status: ProviderStatus = defaultStatus();
	private settings: CameraSettings | null = null;
	private frameCallbacks = new Set<(frame: TrackingFrame) => void>();
	private statusCallbacks = new Set<(status: ProviderStatus) => void>();
	private diagnosticCallbacks = new Set<(event: ProviderDiagnosticEvent) => void>();
	private metrics = new MetricsTracker();

	private video: HTMLVideoElement | null = null;
	private stream: MediaStream | null = null;
	private track: MediaStreamTrack | null = null;
	private worker: Worker | null = null;
	private generation = 0;
	private inFlight = false;
	private workerReady = false;
	private loopActive = false;
	private videoFrameHandle: number | null = null;
	private rafHandle: number | null = null;
	private lastVideoTime = -1;
	private offscreen: OffscreenCanvas | null = null;
	private lastCaptureAt = 0;
	private lastStatusEmitAt = 0;
	private disposedDuringStart = false;
	private startToken = 0;
	private videoFrameCallbackCount = 0;
	private videoTimeAdvanceCount = 0;
	private captureRequestCount = 0;
	private workerFramesPosted = 0;
	private workerFramesReceived = 0;
	private staleWorkerFrames = 0;
	private workerResults = 0;
	private staleWorkerResults = 0;
	private lastVideoTimeAdvancedAtMs: number | null = null;
	private pendingReady: {
		resolve: () => void;
		reject: (error: Error) => void;
		timer: ReturnType<typeof setTimeout>;
	} | null = null;
	private onTrackEnded = (): void => {
		this.emitDiagnostic('camera-track-ended');
		this.fail('Kamera terputus (track ended). Periksa kabel USB atau izin kamera.', true);
	};
	private onWorkerError = (event: ErrorEvent): void => {
		this.emitDiagnostic('worker-error', performance.now(), 'worker-runtime-error');
		const message = `Worker hand tracking gagal: ${event.message || 'unknown error'}`;
		this.fail(message, true);
	};

	onFrame(cb: (frame: TrackingFrame) => void): () => void {
		this.frameCallbacks.add(cb);
		return () => this.frameCallbacks.delete(cb);
	}

	onStatus(cb: (status: ProviderStatus) => void): () => void {
		this.statusCallbacks.add(cb);
		return () => this.statusCallbacks.delete(cb);
	}

	onDiagnostic(cb: (event: ProviderDiagnosticEvent) => void): () => void {
		this.diagnosticCallbacks.add(cb);
		return () => this.diagnosticCallbacks.delete(cb);
	}

	getStatus(): ProviderStatus {
		return { ...this.status };
	}

	getGeneration(): number {
		return this.generation;
	}

	getDiagnosticsSnapshot(): MediaPipeRuntimeDiagnostics {
		const video = this.video;
		const sampledAt = performance.now();
		if (video && Number.isFinite(video.currentTime) && video.currentTime !== this.lastVideoTime) {
			this.lastVideoTime = video.currentTime;
			this.videoTimeAdvanceCount += 1;
			this.lastVideoTimeAdvancedAtMs = sampledAt;
		}
		return {
			streamActive: this.stream?.active ?? false,
			trackState: this.track?.readyState ?? 'unavailable',
			trackMuted: this.track?.muted ?? null,
			trackEnabled: this.track?.enabled ?? null,
			videoReadyState: video?.readyState ?? null,
			videoCurrentTimeSec: video ? video.currentTime : null,
			videoTimeAdvanceCount: this.videoTimeAdvanceCount,
			lastVideoTimeAdvancedAtMs: this.lastVideoTimeAdvancedAtMs,
			videoFrameCallbackCount: this.videoFrameCallbackCount,
			captureRequestCount: this.captureRequestCount,
			workerReady: this.workerReady,
			workerFramesPosted: this.workerFramesPosted,
			workerFramesReceived: this.workerFramesReceived,
			staleWorkerFrames: this.staleWorkerFrames,
			workerResults: this.workerResults,
			staleWorkerResults: this.staleWorkerResults,
			inFlight: this.inFlight,
			generation: this.generation,
			scheduler: !this.loopActive
				? 'stopped'
				: video && typeof video.requestVideoFrameCallback === 'function'
					? 'requestVideoFrameCallback'
					: 'requestAnimationFrame'
		};
	}

	private emitDiagnostic(
		stage: ProviderDiagnosticEvent['stage'],
		monotonicAtMs = performance.now(),
		reason?: string
	): void {
		const event: ProviderDiagnosticEvent = {
			stage,
			monotonicAtMs,
			generation: this.generation,
			...(reason ? { reason } : {})
		};
		for (const callback of this.diagnosticCallbacks) callback(event);
	}

	private noteVideoFrame(now: number): void {
		const video = this.video;
		if (!video) return;
		this.videoFrameCallbackCount += 1;
		if (video.currentTime !== this.lastVideoTime) {
			this.lastVideoTime = video.currentTime;
			this.videoTimeAdvanceCount += 1;
			this.lastVideoTimeAdvancedAtMs = now;
		}
		this.emitDiagnostic('video-frame', now);
	}

	/** Preview video element while the camera is running; null otherwise. */
	getVideoElement(): HTMLVideoElement | null {
		return this.video;
	}

	private emitStatus(): void {
		const snapshot = this.getStatus();
		for (const cb of this.statusCallbacks) cb(snapshot);
	}

	private updateStatus(patch: Partial<ProviderStatus>, emitNow = true): void {
		this.status = { ...this.status, ...patch, kind: 'mediapipe' };
		if (emitNow) this.emitStatus();
	}

	private applyMetrics(now: number, emit: boolean): void {
		const snapshot: MetricsSnapshot = this.metrics.snapshot(now);
		this.status = { ...this.status, kind: 'mediapipe', ...snapshot };
		if (emit) {
			this.lastStatusEmitAt = now;
			this.emitStatus();
		}
	}

	private emitStatusThrottled(now: number): void {
		if (now - this.lastStatusEmitAt >= 200) {
			this.applyMetrics(now, true);
		}
	}

	private rejectPendingReady(error: Error): void {
		if (!this.pendingReady) return;
		clearTimeout(this.pendingReady.timer);
		const pending = this.pendingReady;
		this.pendingReady = null;
		pending.reject(error);
	}

	private teardownResources(): void {
		this.loopActive = false;
		if (this.videoFrameHandle !== null && this.video) {
			try {
				this.video.cancelVideoFrameCallback(this.videoFrameHandle);
			} catch {
				// ignore
			}
		}
		this.videoFrameHandle = null;
		if (this.rafHandle !== null) {
			cancelAnimationFrame(this.rafHandle);
			this.rafHandle = null;
		}
		if (this.track) {
			this.track.removeEventListener('ended', this.onTrackEnded);
			try {
				this.track.stop();
			} catch {
				// ignore
			}
			this.track = null;
		}
		if (this.stream) {
			for (const t of this.stream.getTracks()) {
				t.removeEventListener('ended', this.onTrackEnded);
				try {
					t.stop();
				} catch {
					// ignore
				}
			}
			this.stream = null;
		}
		if (this.video) {
			try {
				this.video.pause();
			} catch {
				// ignore
			}
			this.video.srcObject = null;
			this.video = null;
		}
		if (this.worker) {
			this.worker.onmessage = null;
			this.worker.onerror = null;
			try {
				this.worker.postMessage({ type: 'dispose' });
			} catch {
				// ignore
			}
			this.worker.terminate();
			this.worker = null;
		}
		this.workerReady = false;
		this.inFlight = false;
		this.offscreen = null;
		this.lastVideoTime = -1;
	}

	private fail(message: string, fatal: boolean): void {
		this.rejectPendingReady(new Error(message));
		if (!fatal) {
			this.updateStatus({ error: message }, true);
			return;
		}
		this.teardownResources();
		this.updateStatus({ state: 'error', error: message }, true);
	}

	private async captureBitmap(video: HTMLVideoElement): Promise<ImageBitmap> {
		if (typeof createImageBitmap === 'function') {
			return createImageBitmap(video);
		}
		if (typeof OffscreenCanvas !== 'undefined') {
			const width = video.videoWidth;
			const height = video.videoHeight;
			if (!this.offscreen || this.offscreen.width !== width || this.offscreen.height !== height) {
				this.offscreen = new OffscreenCanvas(width, height);
			}
			const ctx = this.offscreen.getContext('2d');
			if (!ctx) throw new Error('Canvas 2D tidak tersedia untuk capture frame.');
			ctx.drawImage(video, 0, 0, width, height);
			return this.offscreen.transferToImageBitmap();
		}
		throw new Error('createImageBitmap dan OffscreenCanvas tidak tersedia.');
	}

	private handleWorkerMessage(message: WorkerToMain): void {
		if (message.type === 'ready') {
			if (message.generation !== this.generation) return;
			this.workerReady = true;
			this.emitDiagnostic('worker-ready');
			this.updateStatus(
				{
					delegate: message.delegate,
					delegateFallbackReason: message.fallbackReason
				},
				false
			);
			const pending = this.pendingReady;
			if (pending) {
				clearTimeout(pending.timer);
				this.pendingReady = null;
				pending.resolve();
			}
			return;
		}
		if (message.generation !== this.generation) {
			// Stale worker result from a previous camera generation: ignore.
			if (message.type === 'result') {
				this.inFlight = false;
				this.staleWorkerResults += 1;
				this.emitDiagnostic('worker-result-stale', performance.now(), 'generation-mismatch');
			}
			if (message.type === 'frame-received') {
				this.staleWorkerFrames += 1;
				this.emitDiagnostic('worker-frame-stale', performance.now(), 'generation-mismatch');
			}
			return;
		}
		if (message.type === 'frame-received') {
			this.workerFramesReceived += 1;
			this.emitDiagnostic('worker-frame-received', performance.now());
			return;
		}
		if (message.type === 'delegate') {
			this.updateStatus(
				{ delegate: message.delegate, delegateFallbackReason: message.fallbackReason },
				true
			);
			return;
		}
		if (message.type === 'fault') {
			this.fail(message.message, message.fatal);
			return;
		}
		if (message.type === 'result') {
			this.inFlight = false;
			this.workerResults += 1;
			this.emitDiagnostic('worker-result', performance.now());
			const video = this.video;
			if (!video || !this.loopActive) return;
			const now = performance.now();
			this.metrics.onProcessed(now, message.inferenceMs);
			const frame: TrackingFrame = {
				source: 'mediapipe',
				generation: this.generation,
				captureTimestampMs: message.captureTimestampMs,
				inferenceMs: message.inferenceMs,
				imageWidth: video.videoWidth || this.status.actualWidth || 0,
				imageHeight: video.videoHeight || this.status.actualHeight || 0,
				hands: message.hands
			};
			for (const cb of this.frameCallbacks) cb(frame);
			this.emitStatusThrottled(now);
		}
	}

	private onVideoFrame(): void {
		if (!this.loopActive || !this.video || !this.worker || !this.workerReady || !this.settings)
			return;
		const now = performance.now();
		const minInterval = 1000 / Math.max(1, this.settings.maxInferenceFps);
		if (now - this.lastCaptureAt < minInterval - 0.5) return;
		if (this.inFlight) {
			this.metrics.onDropped(now);
			this.emitStatusThrottled(now);
			return;
		}
		this.lastCaptureAt = now;
		this.captureRequestCount += 1;
		this.emitDiagnostic('capture-request', now);
		const captureTimestampMs = now;
		this.inFlight = true;
		this.metrics.onCaptured(now);
		const video = this.video;
		const generation = this.generation;
		this.captureBitmap(video)
			.then((bitmap) => {
				if (
					!this.loopActive ||
					!this.worker ||
					!this.workerReady ||
					generation !== this.generation
				) {
					bitmap.close();
					this.inFlight = false;
					return;
				}
				try {
					this.worker.postMessage({ type: 'frame', generation, captureTimestampMs, bitmap }, [
						bitmap
					]);
					this.workerFramesPosted += 1;
					this.emitDiagnostic('worker-frame-posted', performance.now());
				} catch (error) {
					bitmap.close();
					this.inFlight = false;
					this.fail(
						`Transfer frame ImageBitmap gagal: ${error instanceof Error ? error.message : String(error)}`,
						true
					);
				}
			})
			.catch((error) => {
				this.inFlight = false;
				this.metrics.onDropped(performance.now());
				this.emitDiagnostic('frame-capture-failed', performance.now(), 'bitmap-capture-failed');
				this.emitStatusThrottled(performance.now());
				// A transient capture failure usually means the video has no frame yet; keep running.
				if (!this.loopActive) return;
				console.warn('Frame capture skipped', error);
			});
	}

	private scheduleNext(): void {
		if (!this.loopActive || !this.video) return;
		const video = this.video;
		if (typeof video.requestVideoFrameCallback === 'function') {
			this.videoFrameHandle = video.requestVideoFrameCallback(() => {
				this.noteVideoFrame(performance.now());
				this.onVideoFrame();
				this.scheduleNext();
			});
			return;
		}
		this.rafHandle = requestAnimationFrame(() => {
			const v = this.video;
			if (v && v.readyState >= 2 && v.currentTime !== this.lastVideoTime) {
				this.noteVideoFrame(performance.now());
				this.onVideoFrame();
			}
			this.scheduleNext();
		});
	}

	private isStartStale(token: number): boolean {
		return this.disposedDuringStart || token !== this.startToken;
	}

	private async acquireStream(camera: CameraSettings, token: number): Promise<MediaStream> {
		let lastError: unknown;
		for (let attempt = 0; attempt <= CAMERA_BUSY_RETRY_DELAYS_MS.length; attempt++) {
			if (attempt > 0) {
				await new Promise((resolve) =>
					setTimeout(resolve, CAMERA_BUSY_RETRY_DELAYS_MS[attempt - 1])
				);
				if (this.isStartStale(token)) {
					throw new DOMException('Provider dihentikan.', 'AbortError');
				}
			}
			try {
				try {
					return await navigator.mediaDevices.getUserMedia(
						buildConstraints(camera, Boolean(camera.deviceId))
					);
				} catch (error) {
					if (
						camera.deviceId &&
						error instanceof DOMException &&
						error.name === 'OverconstrainedError'
					) {
						return await navigator.mediaDevices.getUserMedia(buildConstraints(camera, false));
					}
					throw error;
				}
			} catch (error) {
				lastError = error;
				if (!isCameraBusyError(error) || attempt === CAMERA_BUSY_RETRY_DELAYS_MS.length) {
					throw error;
				}
			}
		}
		throw lastError;
	}

	async start(options: TrackingOptions): Promise<void> {
		if (this.status.state === 'running' || this.status.state === 'starting') await this.stop();
		const token = ++this.startToken;
		this.disposedDuringStart = false;
		this.settings = { ...options.camera };
		this.metrics.reset();
		this.videoFrameCallbackCount = 0;
		this.videoTimeAdvanceCount = 0;
		this.captureRequestCount = 0;
		this.workerFramesPosted = 0;
		this.workerFramesReceived = 0;
		this.staleWorkerFrames = 0;
		this.workerResults = 0;
		this.staleWorkerResults = 0;
		this.lastVideoTimeAdvancedAtMs = null;
		this.generation = allocateGeneration();
		this.lastCaptureAt = 0;
		this.inFlight = false;
		this.workerReady = false;
		this.updateStatus(
			{
				state: 'starting',
				delegate: 'unknown',
				delegateFallbackReason: undefined,
				error: undefined,
				...this.metrics.snapshot(performance.now()),
				requestedWidth: options.camera.width,
				requestedHeight: options.camera.height,
				requestedFrameRate: options.camera.frameRate
			},
			true
		);

		try {
			const features = detectBrowserFeatures();
			if (!canRunLiveTracking(features)) {
				const missing = features
					.filter((f) => f.required && !f.supported)
					.map((f) => f.label)
					.join(', ');
				throw new Error(`Browser tidak mendukung fitur wajib: ${missing}.`);
			}
			if (!navigator.mediaDevices?.getUserMedia) {
				throw new Error('navigator.mediaDevices.getUserMedia tidak tersedia.');
			}

			const stream = await this.acquireStream(options.camera, token);
			if (this.isStartStale(token)) {
				for (const track of stream.getTracks()) track.stop();
				return;
			}
			this.stream = stream;
			const track = stream.getVideoTracks()[0];
			if (!track) throw new Error('Stream kamera tidak memiliki video track.');
			this.track = track;
			track.addEventListener('ended', this.onTrackEnded);

			const video = document.createElement('video');
			video.muted = true;
			video.playsInline = true;
			video.autoplay = true;
			video.srcObject = stream;
			this.video = video;
			if (video.readyState < 1) {
				await new Promise<void>((resolve, reject) => {
					const timer = setTimeout(
						() => reject(new Error('Timeout menunggu metadata video kamera.')),
						10000
					);
					video.addEventListener(
						'loadedmetadata',
						() => {
							clearTimeout(timer);
							resolve();
						},
						{ once: true }
					);
				});
			}
			try {
				await video.play();
			} catch {
				// In headless/automated environments play() can reject; loadeddata is enough to capture.
			}
			if (this.isStartStale(token)) return;

			const trackSettings = track.getSettings();
			const actualWidth = video.videoWidth || trackSettings.width || options.camera.width;
			const actualHeight = video.videoHeight || trackSettings.height || options.camera.height;
			const actualFrameRate =
				trackSettings.frameRate ||
				(typeof video.getVideoPlaybackQuality === 'function'
					? Math.round(options.camera.frameRate)
					: options.camera.frameRate);

			const featuresNow = detectBrowserFeatures();
			const webgl2 = featuresNow.find((f) => f.id === 'webgl2')?.supported ?? false;

			const worker = new Worker('/workers/hand-landmarker.worker.js', {
				type: 'module'
			});
			this.worker = worker;
			worker.onmessage = (event: MessageEvent<WorkerToMain>) =>
				this.handleWorkerMessage(event.data);
			worker.onerror = this.onWorkerError;

			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(() => {
					this.pendingReady = null;
					reject(new Error('Timeout inisialisasi worker MediaPipe (30 detik).'));
				}, WORKER_INIT_TIMEOUT_MS);
				this.pendingReady = { resolve, reject, timer };
				const config: WorkerConfig = {
					numHands: options.camera.numHands,
					minHandDetectionConfidence: options.camera.minHandDetectionConfidence,
					minHandPresenceConfidence: options.camera.minHandPresenceConfidence,
					minTrackingConfidence: options.camera.minTrackingConfidence,
					preferGpu: webgl2
				};
				worker.postMessage({ type: 'init', generation: this.generation, config });
			});

			if (this.isStartStale(token)) return;

			this.updateStatus(
				{
					state: 'running',
					error: undefined,
					cameraLabel: track.label || undefined,
					actualWidth,
					actualHeight,
					actualFrameRate
				},
				true
			);
			this.loopActive = true;
			this.emitStatusThrottled(performance.now());
			this.scheduleNext();
		} catch (error) {
			if (this.isStartStale(token)) return;
			this.teardownResources();
			const message = describeCameraError(error);
			this.updateStatus({ state: 'error', error: message }, true);
			throw error instanceof Error ? error : new Error(message);
		}
	}

	async stop(): Promise<void> {
		this.startToken += 1;
		this.disposedDuringStart = true;
		this.teardownResources();
		this.rejectPendingReady(new Error('Provider dihentikan.'));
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
		this.settings = { ...settings };
		if (this.worker && this.workerReady && this.status.state === 'running') {
			this.worker.postMessage({
				type: 'options',
				config: {
					numHands: settings.numHands,
					minHandDetectionConfidence: settings.minHandDetectionConfidence,
					minHandPresenceConfidence: settings.minHandPresenceConfidence,
					minTrackingConfidence: settings.minTrackingConfidence
				}
			});
		}
	}
}

export function createMediaPipeTrackingProvider(): MediaPipeTrackingProvider {
	return new MediaPipeTrackingProvider();
}

export type { DelegateStatus };
