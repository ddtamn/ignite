import type { CameraRotation, CameraSettings } from '../domain/types';

export type TrackingSource = 'mediapipe' | 'simulated';
export type DelegateStatus = 'GPU' | 'CPU' | 'SIMULATED' | 'unknown';
export type ProviderState = 'idle' | 'starting' | 'running' | 'error' | 'stopped';

export interface NormalizedLandmark {
	x: number;
	y: number;
	z?: number;
}

/** One hand as returned by the inference backend, before mirror/rotation post-processing. */
export interface RawDetectedHand {
	/** 21 landmarks in raw camera coordinates [0,1]. */
	landmarks: NormalizedLandmark[];
	/** Handedness label from MediaPipe. Not an identity, not a detection/tracking confidence. */
	handednessLabel?: string;
	/** Label confidence for handedness only. Never use as detection/tracking confidence. */
	handednessScore: number;
}

export interface TrackingFrame {
	source: TrackingSource;
	generation: number;
	/** performance.now() at the moment capture started. */
	captureTimestampMs: number;
	inferenceMs: number;
	/** Raw (unrotated) frame dimensions in pixels. */
	imageWidth: number;
	imageHeight: number;
	hands: RawDetectedHand[];
}

export interface ProviderStatus {
	kind: TrackingSource;
	state: ProviderState;
	delegate: DelegateStatus;
	delegateFallbackReason?: string;
	error?: string;
	cameraLabel?: string;
	requestedWidth?: number;
	requestedHeight?: number;
	requestedFrameRate?: number;
	actualWidth?: number;
	actualHeight?: number;
	actualFrameRate?: number;
	captureFps: number;
	inferenceFps: number;
	dropRatio: number;
	lastCaptureAt?: number | null;
	lastProcessedAt?: number | null;
	framesCaptured: number;
	framesProcessed: number;
	framesDropped: number;
	avgInferenceMs: number;
	p95InferenceMs: number;
}

export interface TrackingOptions {
	camera: CameraSettings;
}

export interface TrackingProvider {
	readonly kind: TrackingSource;
	start(options: TrackingOptions): Promise<void>;
	stop(): Promise<void>;
	updateSettings(settings: CameraSettings): void;
	onFrame(cb: (frame: TrackingFrame) => void): () => void;
	onStatus(cb: (status: ProviderStatus) => void): () => void;
	getStatus(): ProviderStatus;
	getGeneration(): number;
}

export interface CameraTransform {
	mirrored: boolean;
	rotation: CameraRotation;
}
