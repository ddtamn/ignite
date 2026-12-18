export const RUNTIME_POC_CHANNEL = 'weblwk-ils.runtime-poc.v1';
export const RUNTIME_POC_VERSION = 1;
export const RUNTIME_POC_OPERATOR_LOCK = 'weblwk-ils-runtime-poc-operator';

export type RuntimePocProviderMode = 'none' | 'live' | 'demo';

export type RuntimePocCommand =
	| 'start-live'
	| 'start-demo'
	| 'stop-provider'
	| 'arm'
	| 'disarm'
	| 'cancel-countdown'
	| 'reset'
	| 'emergency-stop';

export interface RuntimePocDiagnosticsSummary {
	runtimeOwner: boolean;
	operatorConnected: boolean;
	providerMode: RuntimePocProviderMode;
	providerState: string;
	ceremonyState: string;
	activation: string;
	validZones: number;
	requiredZones: number;
	holdProgress: number;
	countdownRemainingMs: number | null;
	visibility: DocumentVisibilityState | 'unavailable';
	focused: boolean;
	fullscreen: boolean;
	cameraTrackState: MediaStreamTrackState | 'unavailable';
	cameraStreamActive: boolean;
	videoFrameAdvances: number;
	captureFps: number;
	inferenceFps: number;
	workerFramesPosted: number;
	workerFramesReceived: number;
	staleWorkerFrames: number;
	workerResults: number;
	staleWorkerResults: number;
	lastSnapshotSeq: number;
	snapshotSendCount: number;
	renderedFrameCount: number;
	renderFps: number;
	remoteCommandCount: number;
}

export type RuntimePocMessage =
	| {
			v: typeof RUNTIME_POC_VERSION;
			from: 'operator';
			type: 'command';
			clientId: string;
			seq: number;
			command: RuntimePocCommand;
	  }
	| {
			v: typeof RUNTIME_POC_VERSION;
			from: 'operator';
			type: 'diagnostics-request';
			clientId: string;
			requestId: string;
	  }
	| {
			v: typeof RUNTIME_POC_VERSION;
			from: 'display';
			type: 'status';
			displayId: string;
			status: RuntimePocDiagnosticsSummary;
	  }
	| {
			v: typeof RUNTIME_POC_VERSION;
			from: 'display';
			type: 'command-ack';
			displayId: string;
			clientId: string;
			seq: number;
			command: RuntimePocCommand;
			accepted: boolean;
			state: string;
			detail?: string;
	  }
	| {
			v: typeof RUNTIME_POC_VERSION;
			from: 'display';
			type: 'diagnostics-result';
			displayId: string;
			clientId: string;
			requestId: string;
			generatedAt: string;
			diagnostics: RuntimePocFullDiagnostics;
	  };

export interface RuntimePocFullDiagnostics {
	version: string;
	startedAt: string;
	generatedAt: string;
	providerMode: RuntimePocProviderMode;
	ceremonyState: string;
	visibility: DocumentVisibilityState | 'unavailable';
	focused: boolean;
	fullscreen: boolean;
	camera: {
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
		scheduler: string;
	} | null;
	status: RuntimePocDiagnosticsSummary;
	stages: Record<
		string,
		{
			count: number;
			lastAtMs: number | null;
			lastGapMs: number | null;
			maxGapMs: number;
			gapCount: number;
		}
	>;
	events: Array<{
		stage: string;
		monotonicAtMs: number;
		wallAt: string;
		gapMs: number | null;
		detail?: string;
	}>;
	cameraFramesIncluded: false;
	handLandmarksIncluded: false;
	handPositionsIncluded: false;
}

export function isRuntimePocMessage(value: unknown): value is RuntimePocMessage {
	if (typeof value !== 'object' || value === null) return false;
	const record = value as Record<string, unknown>;
	return (
		record.v === RUNTIME_POC_VERSION &&
		(record.from === 'operator' || record.from === 'display') &&
		typeof record.type === 'string'
	);
}
