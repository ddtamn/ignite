import type {
	ActivationMode,
	CalibrationProfile,
	CameraSettings,
	CeremonyState,
	CeremonyStateName,
	EventProfile
} from '../domain/types';
import type { InternalLogEntry } from '../engines/internal-log';
import type {
	CameraRuntimeDiagnostics,
	PipelineDiagnosticsSnapshot
} from '../tracking/pipeline-diagnostics';
import type { ProviderStatus } from '../tracking/types';

export const CHANNEL_NAME = 'weblwk-ils.v2';
export const PROTOCOL_VERSION = 2;
export const HEARTBEAT_INTERVAL_MS = 1000;
export const HEARTBEAT_TIMEOUT_MS = 3000;
export const ACTIVE_SNAPSHOT_HZ = 30;
export const IDLE_SNAPSHOT_HZ = 2;

export interface DisplayZoneSnapshot {
	id: string;
	x: number;
	y: number;
	radius: number;
	occupied: boolean;
	status?: 'empty' | 'occupied' | 'grace';
	inGrace?: boolean;
	handPos?: { x: number; y: number };
	boundHandTrackId?: string;
}

export interface DisplaySnapshot {
	state: CeremonyStateName;
	mode: ActivationMode;
	eventId: string;
	configRevision: number;
	event: EventProfile;
	calibration: CalibrationProfile;
	zones: DisplayZoneSnapshot[];
	holdProgress: number;
	holdComplete: boolean;
	awaitingOperatorConfirm: boolean;
	countdownRemainingMs?: number;
	countdownTotalMs?: number;
	launchId?: string;
	launchElapsedMs?: number;
	revealElapsedMs?: number;
	sentAt: number;
	/** Only present when the operator window is Demo Mode; display never trusts it for ceremony logic. */
	watermarkDemo?: boolean;
}

export interface OperatorRuntimeConfig {
	event: EventProfile;
	calibration: CalibrationProfile;
	camera: CameraSettings;
	configRevision: number;
	mode: ActivationMode;
}

export type OperatorCommandName =
	| 'start-live'
	| 'start-demo'
	| 'stop-provider'
	| 'restart-provider'
	| 'release-camera'
	| 'camera-preview'
	| 'arm'
	| 'disarm'
	| 'start-countdown'
	| 'trigger-launch'
	| 'cancel-countdown'
	| 'reset'
	| 'emergency-stop'
	| 'set-mode'
	| 'set-demo-scenario'
	| 'simulate-loss';

export interface OperatorCommandArgs {
	mode?: ActivationMode;
	providerMode?: 'live' | 'demo';
	scenarioId?: string;
	previewEnabled?: boolean;
}

export interface DisplayRuntimeSummary {
	runtimeOwner: boolean;
	providerMode: 'none' | 'live' | 'demo';
	providerStatus: ProviderStatus;
	cameraDiagnostics: CameraRuntimeDiagnostics | null;
	activation: 'valid' | 'grace' | 'invalid';
	detectedHandCount: number;
	openHandCount: number;
	rejectedFrames: Record<string, number>;
	trackingLossEvents: number;
	allRequiredValid: boolean;
	anyGrace: boolean;
	holdAccumulatedMs: number;
	handAssignments: Record<string, string>;
	lostTrackerIds: string[];
	lastPipelineAccepted: boolean;
	lastPipelineRejectReason?: string;
	internalLog: InternalLogEntry[];
}

export interface DisplayStatus {
	displayId: string;
	rendererFps: number;
	quality: 'low' | 'balanced' | 'high';
	fullscreen: boolean;
	audioUnlocked: boolean;
	visibility: 'visible' | 'hidden';
	focused?: boolean;
	runtimeOwner?: boolean;
	controllerConnected?: boolean;
	controllerVisibility?: DocumentVisibilityState;
	controllerFocused?: boolean;
	controllerFullscreen?: boolean;
	controllerSnapshotReceipts?: number;
	configRevision?: number;
	providerMode?: 'none' | 'live' | 'demo';
	providerStatus?: ProviderStatus;
	cameraDiagnostics?: CameraRuntimeDiagnostics | null;
	diagnostics?: PipelineDiagnosticsSnapshot;
	ceremonyState?: CeremonyState;
	activation?: 'valid' | 'grace' | 'invalid';
	lastOperatorSeq?: number;
	lastOperatorState?: CeremonyStateName;
	acceptedSnapshotCount?: number;
	rejectedSnapshotCount?: number;
	lastSnapshotSeq?: number;
	lastSnapshotAgeMs?: number | null;
	snapshotRateHz?: number;
	renderedFrameCount?: number;
	videoReadiness?: 'unconfigured' | 'loading' | 'ready' | 'error';
	videoError?: string;
	videoDurationSec?: number;
	videoWidth?: number;
	videoHeight?: number;
	rendererError?: string;
	recoveryWarning?: string;
}

interface Envelope {
	v: typeof PROTOCOL_VERSION;
	sessionId: string;
	seq: number;
}

export type OperatorToDisplay =
	| (Envelope & { from: 'operator'; type: 'state'; snapshot: DisplaySnapshot })
	| (Envelope & {
			from: 'operator';
			type: 'config';
			controllerSessionId: string;
			config: OperatorRuntimeConfig;
			commandId: string;
	  })
	| (Envelope & {
			from: 'operator';
			type: 'command';
			controllerSessionId: string;
			commandId: string;
			command: OperatorCommandName;
			args?: OperatorCommandArgs;
	  })
	| (Envelope & {
			from: 'operator';
			type: 'heartbeat';
			controllerSessionId: string;
			sentAt: number;
			visibility?: DocumentVisibilityState;
			focused?: boolean;
			fullscreen?: boolean;
			stateReceipts?: number;
	  })
	| (Envelope & { from: 'operator'; type: 'bye'; controllerSessionId: string });

export type DisplayToOperator =
	| (Envelope & { from: 'display'; type: 'hello'; displayId: string })
	| (Envelope & {
			from: 'display';
			type: 'state';
			displayId: string;
			snapshot: DisplaySnapshot;
			ceremonyState: CeremonyState;
			runtime: DisplayRuntimeSummary;
	  })
	| (Envelope & {
			from: 'display';
			type: 'ack';
			displayId: string;
			commandId: string;
			command: string;
			accepted: boolean;
			ceremonyState: CeremonyStateName;
			detail?: string;
	  })
	| (Envelope & {
			from: 'display';
			type: 'preview-frame';
			displayId: string;
			image: Blob;
			width: number;
			height: number;
	  })
	| (Envelope & { from: 'display'; type: 'heartbeat'; displayId: string; status: DisplayStatus })
	| (Envelope & { from: 'display'; type: 'bye'; displayId: string });

export type ChannelMessage = OperatorToDisplay | DisplayToOperator;

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

export function isEnvelope(value: unknown): value is Envelope & { from: string; type: string } {
	return (
		isRecord(value) &&
		value.v === PROTOCOL_VERSION &&
		typeof value.sessionId === 'string' &&
		typeof value.seq === 'number' &&
		(value.from === 'operator' || value.from === 'display') &&
		typeof value.type === 'string'
	);
}

export function isOperatorMessage(value: unknown): value is OperatorToDisplay {
	if (!isEnvelope(value) || value.from !== 'operator') return false;
	if (value.type === 'state') {
		return isRecord((value as { snapshot?: unknown }).snapshot);
	}
	if (value.type === 'config') {
		return (
			typeof (value as { commandId?: unknown }).commandId === 'string' &&
			typeof (value as { controllerSessionId?: unknown }).controllerSessionId === 'string' &&
			isRecord((value as { config?: unknown }).config)
		);
	}
	if (value.type === 'command') {
		return (
			typeof (value as { commandId?: unknown }).commandId === 'string' &&
			typeof (value as { controllerSessionId?: unknown }).controllerSessionId === 'string' &&
			typeof (value as { command?: unknown }).command === 'string'
		);
	}
	if (value.type === 'heartbeat') {
		return (
			typeof (value as { controllerSessionId?: unknown }).controllerSessionId === 'string' &&
			typeof (value as { sentAt?: unknown }).sentAt === 'number'
		);
	}
	if (value.type === 'bye') {
		return typeof (value as { controllerSessionId?: unknown }).controllerSessionId === 'string';
	}
	return false;
}

export function isDisplayMessage(value: unknown): value is DisplayToOperator {
	if (!isEnvelope(value) || value.from !== 'display') return false;
	if (value.type === 'state') {
		return (
			isRecord((value as { snapshot?: unknown }).snapshot) &&
			isRecord((value as { runtime?: unknown }).runtime)
		);
	}
	if (value.type === 'ack') return typeof (value as { commandId?: unknown }).commandId === 'string';
	if (value.type === 'preview-frame') {
		return typeof Blob !== 'undefined' && (value as { image?: unknown }).image instanceof Blob;
	}
	return value.type === 'hello' || value.type === 'heartbeat' || value.type === 'bye';
}

export interface DisplayReceiverState {
	sessionId: string | null;
	lastSeq: number;
	handledLaunchId: string | null;
	lastOperatorAt: number | null;
	safeStandby: boolean;
	lastSnapshot: DisplaySnapshot | null;
}

export function createDisplayReceiverState(): DisplayReceiverState {
	return {
		sessionId: null,
		lastSeq: 0,
		handledLaunchId: null,
		lastOperatorAt: null,
		safeStandby: true,
		lastSnapshot: null
	};
}

export interface ReceiveResult {
	state: DisplayReceiverState;
	accepted: boolean;
	/** True exactly once per launchId when a new launch state is first accepted. */
	startLaunch: boolean;
	sessionChanged: boolean;
}

export function receiveOperatorMessage(
	state: DisplayReceiverState,
	message: OperatorToDisplay,
	now: number
): ReceiveResult {
	if (!isOperatorMessage(message)) {
		return { state, accepted: false, startLaunch: false, sessionChanged: false };
	}

	if (message.type === 'bye') {
		if (state.sessionId !== message.sessionId) {
			return { state, accepted: false, startLaunch: false, sessionChanged: false };
		}
		return {
			state: {
				...state,
				sessionId: null,
				lastSeq: 0,
				handledLaunchId: null,
				safeStandby: true
			},
			accepted: true,
			startLaunch: false,
			sessionChanged: true
		};
	}

	if (message.type === 'heartbeat') {
		if (state.sessionId !== message.sessionId) {
			return { state, accepted: false, startLaunch: false, sessionChanged: false };
		}
		return {
			state: {
				...state,
				lastOperatorAt: now,
				safeStandby: false
			},
			accepted: true,
			startLaunch: false,
			sessionChanged: false
		};
	}
	if (message.type !== 'state') {
		return { state, accepted: false, startLaunch: false, sessionChanged: false };
	}

	// state snapshot
	const snapshot = message.snapshot;
	const sessionChanged = state.sessionId !== message.sessionId;
	const base: DisplayReceiverState = sessionChanged
		? {
				sessionId: message.sessionId,
				lastSeq: 0,
				handledLaunchId: null,
				lastOperatorAt: now,
				safeStandby: false,
				lastSnapshot: null
			}
		: state;

	if (!sessionChanged && message.seq <= state.lastSeq) {
		return { state, accepted: false, startLaunch: false, sessionChanged: false };
	}

	const launchId = snapshot.launchId;
	const startLaunch = Boolean(launchId) && launchId !== base.handledLaunchId;

	return {
		state: {
			...base,
			lastSeq: message.seq,
			handledLaunchId: startLaunch && launchId ? launchId : base.handledLaunchId,
			lastOperatorAt: now,
			safeStandby: false,
			lastSnapshot: snapshot
		},
		accepted: true,
		startLaunch,
		sessionChanged
	};
}

export function checkOperatorTimeout(
	state: DisplayReceiverState,
	now: number,
	timeoutMs = HEARTBEAT_TIMEOUT_MS
): { state: DisplayReceiverState; timedOut: boolean } {
	if (state.lastOperatorAt === null) {
		return { state, timedOut: state.safeStandby };
	}
	const timedOut = now - state.lastOperatorAt > timeoutMs;
	if (timedOut === state.safeStandby) return { state, timedOut };
	return { state: { ...state, safeStandby: timedOut }, timedOut };
}
