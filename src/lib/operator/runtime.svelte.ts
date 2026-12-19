import {
	CHANNEL_NAME,
	type DisplayRuntimeSummary,
	type DisplaySnapshot,
	type DisplayStatus,
	type DisplayToOperator,
	HEARTBEAT_INTERVAL_MS,
	HEARTBEAT_TIMEOUT_MS,
	isDisplayMessage,
	type OperatorCommandArgs,
	type OperatorCommandName,
	type OperatorToDisplay,
	PROTOCOL_VERSION
} from '../comms/protocol';
import {
	createDefaultCalibration,
	createDefaultCameraSettings,
	createDefaultEvent,
	zoneDefaults
} from '../domain/defaults';
import { createId } from '../domain/ids';
import {
	createShowcaseEvent as makeShowcaseEvent,
	type ShowcasePresetId
} from '../domain/showcase-presets';
import type {
	ActivationMode,
	CalibrationProfile,
	CameraSettings,
	CeremonyState,
	EventProfile
} from '../domain/types';
import { buildDemoScenarioTargets, type DemoScenarioId } from '../engines/demo-scenarios';
import type { InternalLogEntry } from '../engines/internal-log';
import { describeVideoError } from '../media/video-status';
import { closeDatabase, getSetting, openDatabase, setSetting } from '../persistence/db';
import {
	deleteEvent as deleteEventRecord,
	ensureSeed,
	getActiveEventId,
	getAsset,
	getCalibration,
	parseEvent,
	putAsset,
	type StoredAsset,
	saveCalibration,
	saveEvent,
	setActiveEventId
} from '../persistence/repository';
import {
	type BundleAsset,
	detectAssetMime,
	exportEventBundle,
	extensionForMime,
	type ImportedBundle,
	importEventBundle,
	validateUploadFile
} from '../persistence/transfer';
import { canRunLiveTracking, detectBrowserFeatures } from '../tracking/features';
import { describeCameraError, MediaPipeTrackingProvider } from '../tracking/mediapipe-provider';
import { type PipelineResult, TrackingPipeline } from '../tracking/pipeline';
import {
	type CameraRuntimeDiagnostics,
	PipelineDiagnostics,
	type PipelineDiagnosticsSnapshot
} from '../tracking/pipeline-diagnostics';
import type { SimulatedTrackingProvider } from '../tracking/simulated-provider';
import type {
	ProviderStatus,
	TrackingFrame,
	TrackingProvider,
	TrackingSource
} from '../tracking/types';

export type ProviderMode = 'none' | 'live' | 'demo';

export interface AssetCheck {
	label: string;
	url: string;
	ok: boolean;
}

export interface ReadinessItem {
	id: string;
	label: string;
	status: 'ok' | 'warn' | 'fail';
	detail: string;
	blocking: boolean;
}

export interface OperatorPrefs {
	keyboardShortcuts: boolean;
	confirmResetActive: boolean;
	density: 'comfortable' | 'compact';
}

export const DEFAULT_PREFS: OperatorPrefs = {
	keyboardShortcuts: true,
	confirmResetActive: true,
	density: 'comfortable'
};

export const DEMO_SCENARIO_OPTIONS: { id: DemoScenarioId; label: string }[] = [
	{ id: 'one-open', label: '1 tangan terbuka' },
	{ id: 'two-open', label: '2 tangan terbuka' },
	{ id: 'two-fist', label: 'Tangan 1 kepalan' },
	{ id: 'two-pointing', label: 'Tangan 1 pointing' },
	{ id: 'moving', label: '2 tangan bergerak' },
	{ id: 'outside', label: 'Tangan di luar zone' }
];

export const RUNTIME_ASSETS = [
	{ label: 'Model hand tracking', url: '/models/hand_landmarker.task' },
	{ label: 'MediaPipe WASM', url: '/mediapipe/wasm/vision_wasm_internal.wasm' },
	{ label: 'Font Inter lokal', url: '/fonts/Inter-Variable-latin.woff2' },
	{ label: 'Lisensi audio lokal', url: '/audio/LICENSES.md' },
	{ label: 'SFX hold-complete', url: '/audio/hold-complete.wav' },
	{ label: 'SFX launch-impact', url: '/audio/launch-impact.wav' },
	{ label: 'SFX reveal', url: '/audio/reveal.wav' }
];

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	return copy.buffer;
}

function idleProviderStatus(kind: TrackingSource = 'mediapipe'): ProviderStatus {
	return {
		kind,
		state: 'idle',
		delegate: kind === 'simulated' ? 'SIMULATED' : 'unknown',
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

function initialCeremonyState(): CeremonyState {
	return {
		name: 'READY',
		mode: 'automatic',
		sessionId: '',
		launchSeq: 0,
		holdAccumulatedMs: 0,
		holdProgress: 0,
		holdComplete: false
	};
}

function cameraFromCalibration(
	calibration: CalibrationProfile,
	event: EventProfile
): CameraSettings {
	const base = createDefaultCameraSettings();
	return {
		...base,
		...(calibration.camera.deviceId ? { deviceId: calibration.camera.deviceId } : {}),
		width: calibration.camera.width,
		height: calibration.camera.height,
		frameRate: calibration.camera.frameRate,
		mirrored: calibration.camera.mirrored,
		rotation: calibration.camera.rotation,
		numHands: Math.min(2, Math.max(1, event.ceremony.zoneCount))
	};
}

function ceremonyFieldsKey(config: EventProfile['ceremony']): string {
	return JSON.stringify(config);
}

function remapAssetIds(event: EventProfile, map: Map<string, string>): EventProfile {
	const remap = (id: string | undefined): string | undefined =>
		id ? (map.get(id) ?? id) : undefined;
	const cues = Object.fromEntries(
		Object.entries(event.audio.cues).map(([cue, assetId]) => [cue, remap(assetId)])
	) as EventProfile['audio']['cues'];
	const next: EventProfile = {
		...event,
		branding: {
			...event.branding,
			eventLogoAssetId: remap(event.branding.eventLogoAssetId),
			organizerLogoAssetId: remap(event.branding.organizerLogoAssetId),
			backgroundAssetId: remap(event.branding.backgroundAssetId)
		},
		launch: {
			...event.launch,
			mediaAssetId: remap(event.launch.mediaAssetId)
		},
		audio: { ...event.audio, cues }
	};
	return next;
}

/**
 * Single authoritative operator runtime shared by all operator pages.
 * UI reads state and guards from CeremonySession/CeremonyEngine and never re-implements them.
 */
export class OperatorRuntime {
	ceremonyState = $state<CeremonyState>(initialCeremonyState());
	activeEvent = $state<EventProfile | null>(null);
	calibration = $state<CalibrationProfile | null>(null);
	events = $state<EventProfile[]>([]);
	cameraSettings = $state<CameraSettings>(createDefaultCameraSettings());
	providerStatus = $state<ProviderStatus>(idleProviderStatus());
	providerMode = $state<ProviderMode>('none');
	startingProvider = $state(false);
	cameraError = $state<string | null>(null);
	errorMessage = $state<string | null>(null);
	displayConnected = $state(false);
	displayId = $state<string | null>(null);
	displayStatus = $state<DisplayStatus | null>(null);
	remotePreviewUrl = $state<string | null>(null);
	lastPipeline = $state.raw<PipelineResult | null>(null);
	lastActivation = $state<'valid' | 'grace' | 'invalid'>('invalid');
	internalLog = $state<InternalLogEntry[]>([]);
	readiness = $state<ReadinessItem[]>([]);
	assetChecks = $state<AssetCheck[]>([]);
	demoScenarioId = $state<DemoScenarioId>('two-open');
	prefs = $state<OperatorPrefs>({ ...DEFAULT_PREFS });
	windowVisible = $state(true);
	pipelineContinuity = $state<PipelineDiagnosticsSnapshot | null>(null);
	initialized = $state(false);
	initError = $state<string | null>(null);
	popupBlocked = $state(false);
	configRevision = $state(0);
	cameraDevices = $state<MediaDeviceInfo[]>([]);

	private db: IDBDatabase | null = null;
	private channel: BroadcastChannel | null = null;
	private provider: TrackingProvider | null = null;
	private liveProvider: MediaPipeTrackingProvider | null = null;
	private simProvider: SimulatedTrackingProvider | null = null;
	private previewPipeline: TrackingPipeline | null = null;
	private frameUnsub: (() => void) | null = null;
	private statusUnsub: (() => void) | null = null;
	private diagnosticUnsub: (() => void) | null = null;
	private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	private providerCommandQueue: Promise<void> = Promise.resolve();
	private seq = 0;
	private controllerSessionId = createId('operator-controller');
	private displaySessionId = '';
	private remotePreviewObjectUrl: string | null = null;
	private displayPreviewWanted = false;
	private displayPreviewActive = false;
	private pendingCommands = new Map<
		string,
		{
			resolve: (ack: { accepted: boolean; detail?: string }) => void;
			timer: ReturnType<typeof setTimeout> | null;
			attempts: number;
			message: OperatorToDisplay;
			command: string;
		}
	>();
	private lastDisplaySeen = 0;
	private lastDisplayRenderCount = 0;
	private lastDisplayStateSeq = 0;
	private receivedDisplayStateCount = 0;
	private lastContinuitySyncAt = 0;
	private continuityProbe = new PipelineDiagnostics();
	private displayDiagnosticsSnapshot: PipelineDiagnosticsSnapshot | null = null;
	private lastCameraDiagnostics: CameraRuntimeDiagnostics | null = null;
	private handlingFailure = false;
	private startingToken = 0;
	private calibrationPreviewStarting = false;
	private assetUrlCache = new Map<string, string>();
	private visibilityListener: (() => void) | null = null;
	private focusListener: (() => void) | null = null;
	private blurListener: (() => void) | null = null;
	private fullscreenListener: (() => void) | null = null;
	private beforeUnloadListener: (() => void) | null = null;
	private initPromise: Promise<void> | null = null;
	cameraOwner = $state<'none' | 'operator-preview' | 'display'>('none');
	diagnosticsProviderActive = $state(false);
	detectedHandCount = $state(0);
	openHandCount = $state(0);

	init(): Promise<void> {
		if (this.initialized) return Promise.resolve();
		if (this.initPromise) return this.initPromise;
		this.initPromise = this.initialize();
		return this.initPromise;
	}

	private async initialize(): Promise<void> {
		try {
			this.db = await openDatabase();
			const seed = await ensureSeed(this.db);
			this.events = seed.events;
			this.activeEvent = seed.activeEvent;
			this.calibration = seed.activeCalibration;
			const storedCamera = await getSetting<CameraSettings>(this.db, 'cameraSettings');
			this.cameraSettings = storedCamera
				? { ...cameraFromCalibration(seed.activeCalibration, seed.activeEvent), ...storedCamera }
				: cameraFromCalibration(seed.activeCalibration, seed.activeEvent);
			const storedPrefs = await getSetting<Partial<OperatorPrefs>>(this.db, 'operatorPrefs');
			this.prefs = { ...DEFAULT_PREFS, ...(storedPrefs ?? {}) };
			this.ceremonyState = {
				...initialCeremonyState(),
				mode: seed.activeEvent.ceremony.activationMode
			};
			this.configRevision = 1;
			this.assetChecks = await this.runAssetChecks();
			this.refreshReadiness();
			this.setupChannel();
			this.heartbeatTimer = setInterval(() => {
				const now = performance.now();
				if (
					this.lastDisplaySeen > 0 &&
					now - this.lastDisplaySeen > HEARTBEAT_TIMEOUT_MS &&
					this.displayConnected
				) {
					this.displayConnected = false;
					this.displayStatus = null;
					this.cameraOwner = this.provider ? 'operator-preview' : 'none';
					this.syncDisplayPreviewRequest();
					this.refreshReadiness();
				}
				this.sendHeartbeat();
				this.updateContinuity(now);
			}, HEARTBEAT_INTERVAL_MS);
			this.windowVisible = document.visibilityState === 'visible';
			this.visibilityListener = () => {
				this.windowVisible = document.visibilityState === 'visible';
				this.refreshReadiness();
				this.syncDisplayPreviewRequest();
				this.recordLifecycle('operator-visibility-change');
				this.updateContinuity();
			};
			document.addEventListener('visibilitychange', this.visibilityListener);
			this.focusListener = () => {
				this.syncDisplayPreviewRequest();
				this.recordLifecycle('operator-focus');
				this.updateContinuity();
			};
			this.blurListener = () => {
				this.syncDisplayPreviewRequest();
				this.recordLifecycle('operator-blur');
				this.updateContinuity();
			};
			this.fullscreenListener = () => {
				this.recordLifecycle('operator-fullscreen-change');
				this.updateContinuity();
			};
			window.addEventListener('focus', this.focusListener);
			window.addEventListener('blur', this.blurListener);
			document.addEventListener('fullscreenchange', this.fullscreenListener);
			this.beforeUnloadListener = () => this.disposeChannel();
			window.addEventListener('beforeunload', this.beforeUnloadListener);
			this.sendConfiguration();
			this.sendHeartbeat();
			this.updateContinuity();
			this.initialized = true;
		} catch (error) {
			this.initError = error instanceof Error ? error.message : 'Gagal memuat operator.';
			this.initPromise = null;
		}
	}

	dispose(): void {
		if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
		this.heartbeatTimer = null;
		if (this.visibilityListener)
			document.removeEventListener('visibilitychange', this.visibilityListener);
		if (this.focusListener) window.removeEventListener('focus', this.focusListener);
		if (this.blurListener) window.removeEventListener('blur', this.blurListener);
		if (this.fullscreenListener)
			document.removeEventListener('fullscreenchange', this.fullscreenListener);
		if (this.beforeUnloadListener)
			window.removeEventListener('beforeunload', this.beforeUnloadListener);
		this.detachProvider();
		const current = this.provider;
		this.provider = null;
		if (current) void current.stop().catch(() => {});
		this.clearRemotePreview();
		for (const pending of this.pendingCommands.values()) {
			if (pending.timer) clearTimeout(pending.timer);
			pending.resolve({ accepted: false, detail: 'Operator window closed.' });
		}
		this.pendingCommands.clear();
		this.disposeChannel();
		for (const url of this.assetUrlCache.values()) URL.revokeObjectURL(url);
		this.assetUrlCache.clear();
		if (this.db) {
			closeDatabase(this.db);
			this.db = null;
		}
	}

	private disposeChannel(): void {
		if (!this.channel) return;
		const message: OperatorToDisplay = {
			v: PROTOCOL_VERSION,
			sessionId: this.displaySessionId,
			seq: ++this.seq,
			from: 'operator',
			type: 'bye',
			controllerSessionId: this.controllerSessionId
		};
		try {
			this.channel.postMessage(message);
		} catch {
			// channel already closed
		}
		this.channel.onmessage = null;
		this.channel.close();
		this.channel = null;
	}

	private setupChannel(): void {
		this.channel = new BroadcastChannel(CHANNEL_NAME);
		this.channel.onmessage = (event) => this.handleDisplayMessage(event.data);
	}

	private handleDisplayMessage(data: unknown): void {
		if (!isDisplayMessage(data)) return;
		const message = data as DisplayToOperator;
		if (message.type === 'hello') {
			this.displayId = message.displayId;
			if (this.displaySessionId !== message.sessionId) this.lastDisplayStateSeq = 0;
			this.displaySessionId = message.sessionId;
			this.lastDisplaySeen = performance.now();
			this.displayConnected = true;
			this.recordLifecycle('display-hello');
			this.sendConfiguration();
			this.syncDisplayPreviewRequest();
			this.refreshReadiness();
			this.updateContinuity();
			return;
		}
		if (message.type === 'preview-frame') {
			if (this.cameraOwner !== 'display' || !this.displayPreviewActive) return;
			if (this.remotePreviewObjectUrl) URL.revokeObjectURL(this.remotePreviewObjectUrl);
			this.remotePreviewObjectUrl = URL.createObjectURL(message.image);
			this.remotePreviewUrl = this.remotePreviewObjectUrl;
			return;
		}
		if (message.type === 'state') {
			if (
				!message.runtime.runtimeOwner ||
				(message.displayId !== this.displayId && this.displayId !== null)
			)
				return;
			if (message.sessionId !== this.displaySessionId) {
				this.displaySessionId = message.sessionId;
				this.lastDisplayStateSeq = 0;
			}
			if (message.seq <= this.lastDisplayStateSeq) return;
			this.lastDisplayStateSeq = message.seq;
			this.displayId = message.displayId;
			this.lastDisplaySeen = performance.now();
			this.displayConnected = true;
			this.applyDisplayState(message.snapshot, message.ceremonyState, message.runtime);
			if (this.displayStatus?.diagnostics) this.pipelineContinuity = this.displayStatus.diagnostics;
			this.receivedDisplayStateCount += 1;
			this.continuityProbe.record('snapshot-receive', this.lastDisplaySeen, {
				sequence: message.seq,
				state: message.snapshot.state
			});
			this.refreshReadiness();
			this.updateContinuity();
			return;
		}
		if (message.type === 'ack') {
			const pending = this.pendingCommands.get(message.commandId);
			if (pending) {
				if (pending.timer) clearTimeout(pending.timer);
				this.pendingCommands.delete(message.commandId);
				if (!message.accepted)
					this.errorMessage = message.detail ?? `Display menolak ${message.command}.`;
				pending.resolve({ accepted: message.accepted, detail: message.detail });
			}
			this.lastDisplaySeen = performance.now();
			this.displayConnected = true;
			this.updateContinuity();
			return;
		}
		if (message.type === 'heartbeat') {
			const previousStatus = this.displayStatus;
			this.displayId = message.displayId;
			if (message.sessionId !== this.displaySessionId) {
				this.displaySessionId = message.sessionId;
				this.lastDisplayStateSeq = 0;
			}
			this.lastDisplaySeen = performance.now();
			this.displayConnected = message.status.runtimeOwner !== false;
			this.displayStatus = message.status;
			if (message.status.recoveryWarning) this.errorMessage = message.status.recoveryWarning;
			if (message.status.diagnostics) {
				this.displayDiagnosticsSnapshot = message.status.diagnostics;
				this.pipelineContinuity = message.status.diagnostics;
			}
			if (this.cameraOwner !== 'operator-preview' && message.status.providerStatus) {
				this.providerStatus = message.status.providerStatus;
				this.providerMode = message.status.providerMode ?? 'none';
				this.cameraOwner = this.providerStatus.state === 'running' ? 'display' : 'none';
				this.lastCameraDiagnostics = message.status.cameraDiagnostics ?? null;
			}
			this.syncDisplayPreviewRequest();
			if (message.status.ceremonyState) this.ceremonyState = message.status.ceremonyState;
			this.continuityProbe.record('display-heartbeat', this.lastDisplaySeen, {
				sequence: message.status.lastSnapshotSeq ?? message.seq,
				state: message.status.ceremonyState?.name ?? this.ceremonyState.name
			});
			const renderedFrameCount = message.status.renderedFrameCount ?? 0;
			const renderedDelta = Math.max(0, renderedFrameCount - this.lastDisplayRenderCount);
			this.lastDisplayRenderCount = renderedFrameCount;
			if (renderedDelta > 0) {
				this.continuityProbe.record('display-render', this.lastDisplaySeen, {
					state: message.status.lastOperatorState ?? this.ceremonyState.name,
					count: renderedDelta
				});
			}
			if (previousStatus?.fullscreen !== message.status.fullscreen) {
				this.recordLifecycle(`display-fullscreen-${message.status.fullscreen ? 'on' : 'off'}`);
			}
			if (previousStatus?.focused !== message.status.focused) {
				this.recordLifecycle(`display-${message.status.focused ? 'focus' : 'blur'}`);
			}
			if (
				message.status.configRevision !== undefined &&
				message.status.configRevision !== this.configRevision
			) {
				this.sendConfiguration();
			}
			this.refreshReadiness();
			this.updateContinuity();
			return;
		}
		if (message.type === 'bye' && message.displayId === this.displayId) {
			this.displayConnected = false;
			this.displayStatus = null;
			this.displayDiagnosticsSnapshot = null;
			this.displaySessionId = '';
			this.cameraOwner = this.provider ? 'operator-preview' : 'none';
			this.recordLifecycle('display-bye');
			this.refreshReadiness();
			this.updateContinuity();
		}
	}

	private applyDisplayState(
		snapshot: DisplaySnapshot,
		state: CeremonyState,
		runtime: DisplayRuntimeSummary
	): void {
		this.ceremonyState = state;
		this.activeEvent = snapshot.event;
		this.calibration = snapshot.calibration;
		this.configRevision = Math.max(this.configRevision, snapshot.configRevision);
		this.internalLog = runtime.internalLog;
		if (this.cameraOwner === 'operator-preview') return;
		this.providerStatus = runtime.providerStatus;
		this.providerMode = runtime.providerMode;
		this.cameraOwner = runtime.providerStatus.state === 'running' ? 'display' : 'none';
		this.lastActivation = runtime.activation;
		this.detectedHandCount = runtime.detectedHandCount;
		this.openHandCount = runtime.openHandCount;
		this.lastPipeline = {
			accepted: runtime.lastPipelineAccepted,
			...(runtime.lastPipelineRejectReason
				? { rejectReason: runtime.lastPipelineRejectReason as PipelineResult['rejectReason'] }
				: {}),
			now: performance.now(),
			hands: [],
			zones: snapshot.zones.map((zone) => ({
				id: zone.id,
				x: zone.x,
				y: zone.y,
				radius: zone.radius,
				status: zone.status ?? (zone.inGrace ? 'grace' : zone.occupied ? 'occupied' : 'empty'),
				occupied: zone.occupied,
				inGrace: zone.inGrace ?? false,
				...(zone.boundHandTrackId ? { handId: zone.boundHandTrackId } : {}),
				...(zone.handPos ? { handPosition: zone.handPos } : {})
			})),
			allRequiredValid: runtime.allRequiredValid,
			anyGrace: runtime.anyGrace,
			validHandCount: runtime.detectedHandCount,
			handAssignments: runtime.handAssignments,
			lostTrackerIds: runtime.lostTrackerIds,
			hold: {
				status: runtime.activation,
				accumulatedMs: runtime.holdAccumulatedMs,
				progress: snapshot.holdProgress,
				holdComplete: snapshot.holdComplete
			}
		};
		this.syncDisplayPreviewRequest();
	}

	private send(message: OperatorToDisplay): void {
		try {
			this.channel?.postMessage(message);
		} catch {
			// ignore if channel closed during unload
		}
	}

	private sendHeartbeat(): void {
		if (!this.channel) return;
		this.send({
			v: PROTOCOL_VERSION,
			sessionId: this.displaySessionId,
			seq: ++this.seq,
			from: 'operator',
			type: 'heartbeat',
			controllerSessionId: this.controllerSessionId,
			sentAt: Date.now(),
			visibility: document.visibilityState,
			focused: document.hasFocus(),
			fullscreen: Boolean(document.fullscreenElement),
			stateReceipts: this.receivedDisplayStateCount
		});
	}

	private sendConfiguration(): void {
		if (!this.channel || !this.activeEvent || !this.calibration) return;
		const commandId = createId('cfg');
		const message: OperatorToDisplay = {
			v: PROTOCOL_VERSION,
			sessionId: this.displaySessionId,
			seq: ++this.seq,
			from: 'operator',
			type: 'config',
			commandId,
			controllerSessionId: this.controllerSessionId,
			config: {
				event: $state.snapshot(this.activeEvent),
				calibration: $state.snapshot(this.calibration),
				camera: $state.snapshot(this.cameraSettings),
				configRevision: this.configRevision,
				mode: this.ceremonyState.mode
			}
		};
		void this.sendWithAck(message, 'config');
	}

	private sendWithAck(
		message: OperatorToDisplay,
		command: string
	): Promise<{ accepted: boolean; detail?: string }> {
		if (!this.channel || !this.displayConnected) {
			return Promise.resolve({ accepted: false, detail: 'Ceremony Display belum terhubung.' });
		}
		const commandId =
			message.type === 'command' || message.type === 'config' ? message.commandId : '';
		if (!commandId)
			return Promise.resolve({ accepted: false, detail: 'ID command tidak tersedia.' });
		return new Promise((resolve) => {
			this.pendingCommands.set(commandId, { resolve, timer: null, attempts: 0, message, command });
			this.retryRemoteMessage(commandId);
		});
	}

	private retryRemoteMessage(commandId: string): void {
		const pending = this.pendingCommands.get(commandId);
		if (!pending) return;
		if (pending.attempts >= 5) {
			this.pendingCommands.delete(commandId);
			pending.resolve({
				accepted: false,
				detail: `Display tidak mengirim ACK untuk ${pending.command}.`
			});
			this.errorMessage = `Status ${pending.command} belum terkonfirmasi dari Display.`;
			return;
		}
		pending.attempts += 1;
		this.send(pending.message);
		pending.timer = setTimeout(() => this.retryRemoteMessage(commandId), 350);
	}

	private async commandDisplay(
		command: OperatorCommandName,
		args?: OperatorCommandArgs
	): Promise<{ accepted: boolean; detail?: string }> {
		if (!this.displaySessionId)
			return { accepted: false, detail: 'Display runtime belum membuat sesi.' };
		const commandId = createId('cmd');
		const message: OperatorToDisplay = {
			v: PROTOCOL_VERSION,
			sessionId: this.displaySessionId,
			seq: ++this.seq,
			from: 'operator',
			type: 'command',
			commandId,
			controllerSessionId: this.controllerSessionId,
			command,
			...(args ? { args } : {})
		};
		return this.sendWithAck(message, command);
	}

	private commandProviderLifecycle(
		command: Extract<
			OperatorCommandName,
			'start-live' | 'start-demo' | 'stop-provider' | 'restart-provider' | 'release-camera'
		>,
		args?: OperatorCommandArgs
	): Promise<{ accepted: boolean; detail?: string }> {
		const task = this.providerCommandQueue.then(() => this.commandDisplay(command, args));
		this.providerCommandQueue = task.then(
			() => undefined,
			() => undefined
		);
		return task;
	}

	setCameraPreviewWanted(enabled: boolean): void {
		this.displayPreviewWanted = enabled;
		this.syncDisplayPreviewRequest();
	}

	private syncDisplayPreviewRequest(): void {
		const enabled = Boolean(
			this.displayPreviewWanted &&
				this.cameraOwner === 'display' &&
				this.providerMode === 'live' &&
				this.displayConnected &&
				document.visibilityState === 'visible' &&
				document.hasFocus()
		);
		if (enabled === this.displayPreviewActive) return;
		this.displayPreviewActive = enabled;
		if (!enabled) this.clearRemotePreview();
		if (this.displayConnected)
			void this.commandDisplay('camera-preview', { previewEnabled: enabled });
	}

	private clearRemotePreview(): void {
		this.remotePreviewUrl = null;
		if (this.remotePreviewObjectUrl) URL.revokeObjectURL(this.remotePreviewObjectUrl);
		this.remotePreviewObjectUrl = null;
	}

	publishNow(): void {
		this.sendConfiguration();
	}

	// ---------------------------------------------------------------- preferences
	async savePrefs(next: Partial<OperatorPrefs>): Promise<void> {
		this.prefs = { ...this.prefs, ...next };
		if (this.db) await setSetting(this.db, 'operatorPrefs', { ...this.prefs }).catch(() => {});
	}

	// ---------------------------------------------------------------- readiness
	private async runAssetChecks(): Promise<AssetCheck[]> {
		const results = await Promise.all(
			RUNTIME_ASSETS.map(async (asset) => {
				try {
					const response = await fetch(asset.url, { method: 'HEAD', cache: 'no-store' });
					return { ...asset, ok: response.ok };
				} catch {
					return { ...asset, ok: false };
				}
			})
		);
		return results;
	}

	private offlineClean(): boolean {
		if (typeof performance === 'undefined') return true;
		const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
		return resources.every((entry) => {
			try {
				const url = new URL(entry.name);
				return url.protocol !== 'http:' && url.protocol !== 'https:'
					? true
					: url.hostname === '127.0.0.1' || url.hostname === 'localhost';
			} catch {
				return true;
			}
		});
	}

	refreshReadiness(): void {
		const event = this.activeEvent;
		const calibration = this.calibration;
		const mode = this.ceremonyState.mode;
		const videoConfigured =
			event?.launch.mediaKind === 'video' && Boolean(event.launch.mediaAssetId);
		const providerRunning = this.providerStatus.state === 'running';
		const assetsOk = this.assetChecks.length > 0 && this.assetChecks.every((asset) => asset.ok);
		const calibrationOk = Boolean(
			event &&
				calibration &&
				calibration.zones.length === event.ceremony.zoneCount &&
				calibration.zones.every(
					(zone) =>
						zone.x - zone.radius >= -0.05 &&
						zone.x + zone.radius <= 1.05 &&
						zone.y - zone.radius >= -0.05 &&
						zone.y + zone.radius <= 1.05
				)
		);
		const items: ReadinessItem[] = [
			{
				id: 'event',
				label: 'Event aktif valid',
				status: event ? 'ok' : 'fail',
				detail: event
					? `${this.events.length} event tersimpan; aktif: ${event.name}`
					: 'Event belum dimuat.',
				blocking: true
			},
			{
				id: 'assets',
				label: 'Aset lokal lengkap',
				status: assetsOk ? 'ok' : 'fail',
				detail: assetsOk
					? 'Model, WASM, font, dan SFX lokal tersedia.'
					: 'Ada aset lokal yang gagal dimuat. Periksa Diagnostics.',
				blocking: false
			},
			{
				id: 'camera',
				label: mode === 'manual' ? 'Mode Manual aktif' : 'Kamera terhubung',
				status: mode === 'manual' ? 'ok' : providerRunning ? 'ok' : 'fail',
				detail:
					mode === 'manual'
						? 'Kamera tidak diperlukan di mode Manual.'
						: providerRunning
							? `${this.providerMode === 'demo' ? 'Demo Mode' : 'Live camera'}; ${this.providerStatus.delegate}`
							: 'Kamera belum berjalan atau sedang error.',
				blocking: mode !== 'manual'
			},
			{
				id: 'model',
				label: 'Model hand tracking siap',
				status:
					mode === 'manual'
						? 'ok'
						: providerRunning && this.providerStatus.delegate !== 'unknown'
							? 'ok'
							: 'fail',
				detail:
					mode === 'manual'
						? 'Tidak diperlukan di mode Manual.'
						: providerRunning
							? `Delegate ${this.providerStatus.delegate}`
							: 'Worker/model belum berjalan.',
				blocking: false
			},
			{
				id: 'display',
				label: 'Koneksi display',
				status: this.displayConnected
					? this.displayStatus?.audioUnlocked
						? 'ok'
						: 'warn'
					: 'warn',
				detail: this.displayConnected
					? this.displayStatus?.audioUnlocked
						? 'Display aktif dan audio sudah dibuka.'
						: 'Display aktif. Audio belum dibuka di overlay layar.'
					: 'Belum terhubung. Buka /display di window terpisah.',
				blocking: false
			},
			{
				id: 'calibration',
				label: 'Kalibrasi valid',
				status: calibrationOk ? 'ok' : 'fail',
				detail: calibrationOk
					? `${calibration?.zones.length ?? 0} zone di dalam batas display.`
					: 'Jumlah zone tidak cocok dengan event atau zone keluar batas.',
				blocking: true
			},
			{
				id: 'visible',
				label: 'Visibilitas operator',
				status: this.windowVisible ? 'ok' : 'warn',
				detail: this.windowVisible
					? 'Visible dan fokus dicatat untuk diagnostik.'
					: 'Hidden atau tidak fokus. Status pipeline dicatat; visibilitas tidak menjadi guard ceremony.',
				blocking: false
			},
			{
				id: 'video',
				label: videoConfigured ? 'Video reveal siap' : 'Native Reveal aktif',
				status: videoConfigured
					? this.displayConnected && this.displayStatus?.videoReadiness === 'ready'
						? 'ok'
						: 'fail'
					: 'ok',
				detail: videoConfigured
					? this.displayStatus?.videoReadiness === 'ready'
						? `${this.displayStatus.videoWidth ?? '?'}×${this.displayStatus.videoHeight ?? '?'}; ${this.displayStatus.videoDurationSec?.toFixed(1) ?? '?'} detik.`
						: this.displayStatus?.videoError
							? `${describeVideoError(this.displayStatus.videoError)} Perbaiki atau hapus video untuk memakai Native Reveal.`
							: 'Buka Ceremony Display dan tunggu video selesai dimuat sebelum Arm.'
					: 'Tidak ada video reveal yang dipilih.',
				blocking: videoConfigured
			},
			{
				id: 'performance',
				label: 'Performa cukup',
				status:
					providerRunning && this.providerStatus.inferenceFps > 0
						? this.providerStatus.inferenceFps >= 10
							? 'ok'
							: 'warn'
						: 'warn',
				detail:
					providerRunning && this.providerStatus.inferenceFps > 0
						? `Inference ${this.providerStatus.inferenceFps.toFixed(1)} FPS; drop ${(this.providerStatus.dropRatio * 100).toFixed(1)}%.`
						: 'Belum ada sampel performa inference.',
				blocking: false
			},
			{
				id: 'offline',
				label: 'Offline siap',
				status: this.offlineClean() ? 'ok' : 'warn',
				detail: this.offlineClean()
					? 'Tidak ada request eksternal terdeteksi.'
					: 'Terdeteksi resource non-lokal di Performance API.',
				blocking: false
			},
			{
				id: 'demo',
				label: 'Demo Mode mati',
				status: this.providerMode === 'demo' ? 'warn' : 'ok',
				detail: this.providerMode === 'demo' ? 'DEMO MODE ACTIVE (data sintetis).' : 'Mode live.',
				blocking: false
			}
		];
		this.readiness = items;
	}

	// ---------------------------------------------------------------- provider lifecycle
	getVideoElement(): HTMLVideoElement | null {
		return this.liveProvider?.getVideoElement() ?? null;
	}

	private detachProvider(): void {
		if (this.frameUnsub) {
			this.frameUnsub();
			this.frameUnsub = null;
		}
		if (this.statusUnsub) {
			this.statusUnsub();
			this.statusUnsub = null;
		}
		if (this.diagnosticUnsub) {
			this.diagnosticUnsub();
			this.diagnosticUnsub = null;
		}
	}

	private handleFrame(frame: TrackingFrame): void {
		if (!this.previewPipeline) return;
		const now = performance.now();
		if (frame.source === 'simulated') {
			this.continuityProbe.record('simulated-frame', now, {
				state: this.ceremonyState.name,
				generation: frame.generation
			});
		}
		const pipeline = this.previewPipeline.process(frame, now);
		this.continuityProbe.record(pipeline.accepted ? 'tracking' : 'frame-rejected', now, {
			state: this.ceremonyState.name,
			generation: frame.generation,
			reason: pipeline.rejectReason
		});
		this.continuityProbe.record('activation', now, { state: this.ceremonyState.name });
		this.lastPipeline = pipeline;
		this.lastActivation =
			pipeline.allRequiredValid && !pipeline.anyGrace
				? 'valid'
				: pipeline.anyGrace
					? 'grace'
					: 'invalid';
		this.detectedHandCount = pipeline.hands.length;
		this.openHandCount = pipeline.hands.filter((hand) => hand.openPalm).length;
		this.cameraOwner = 'operator-preview';
		if (now - this.lastContinuitySyncAt >= 250) this.updateContinuity(now);
	}

	private updateContinuity(now = performance.now()): void {
		this.lastContinuitySyncAt = now;
		if (this.displayDiagnosticsSnapshot) {
			this.pipelineContinuity = this.displayDiagnosticsSnapshot;
			return;
		}
		if (this.liveProvider) this.lastCameraDiagnostics = this.liveProvider.getDiagnosticsSnapshot();
		this.pipelineContinuity = this.continuityProbe.snapshot({
			now,
			visibility: typeof document !== 'undefined' ? document.visibilityState : 'unavailable',
			focused: typeof document !== 'undefined' ? document.hasFocus() : false,
			operatorFullscreen:
				typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false,
			displayFullscreen: this.displayStatus?.fullscreen ?? false,
			displayVisibility: this.displayStatus?.visibility ?? 'unknown',
			connected: this.displayConnected,
			state: this.ceremonyState.name,
			sessionId: this.ceremonyState.sessionId,
			snapshotSequence: this.seq,
			camera: this.lastCameraDiagnostics,
			display: this.displayStatus
				? {
						focused: this.displayStatus.focused ?? false,
						acceptedSnapshotCount: this.displayStatus.acceptedSnapshotCount ?? 0,
						rejectedSnapshotCount: this.displayStatus.rejectedSnapshotCount ?? 0,
						lastSnapshotSeq: this.displayStatus.lastSnapshotSeq ?? 0,
						lastSnapshotAgeMs: this.displayStatus.lastSnapshotAgeMs ?? null,
						snapshotRateHz: this.displayStatus.snapshotRateHz ?? 0,
						renderedFrameCount: this.displayStatus.renderedFrameCount ?? 0,
						rendererFps: this.displayStatus.rendererFps
					}
				: null
		});
	}

	private recordLifecycle(reason: string): void {
		const now = performance.now();
		this.continuityProbe.record('lifecycle-marker', now, {
			state: `${reason}; visibility=${document.visibilityState}; focused=${document.hasFocus()}; displayFullscreen=${this.displayStatus?.fullscreen ?? false}; provider=${this.providerMode}; ceremony=${this.ceremonyState.name}`
		});
	}

	private handleProviderStatus(status: ProviderStatus): void {
		this.providerStatus = status;
		if (this.liveProvider && status.state !== 'error') {
			this.lastCameraDiagnostics = this.liveProvider.getDiagnosticsSnapshot();
		}
		if (status.state === 'error') {
			this.cameraError = status.error ?? 'Kamera gagal.';
			if (!this.handlingFailure) void this.handleProviderFailure();
			this.refreshReadiness();
		}
	}

	private async handleProviderFailure(): Promise<void> {
		if (this.handlingFailure) return;
		this.handlingFailure = true;
		try {
			await this.stopLocalPreview();
			this.refreshReadiness();
		} finally {
			this.handlingFailure = false;
		}
	}

	async refreshCameraDevices(): Promise<void> {
		if (!navigator.mediaDevices?.enumerateDevices) return;
		try {
			const list = await navigator.mediaDevices.enumerateDevices();
			this.cameraDevices = list.filter((device) => device.kind === 'videoinput');
		} catch {
			this.cameraDevices = [];
		}
	}

	private canChangeProvider(): boolean {
		if (!['IDLE', 'READY'].includes(this.ceremonyState.name)) {
			this.errorMessage =
				'Disarm atau reset seremoni dulu sebelum mengganti kamera atau mode Demo.';
			return false;
		}
		return true;
	}

	private async stopLocalPreview(): Promise<void> {
		const wasLocalOwner = this.cameraOwner === 'operator-preview';
		this.detachProvider();
		const current = this.provider;
		const live = this.liveProvider;
		if (live) this.lastCameraDiagnostics = live.getDiagnosticsSnapshot();
		this.provider = null;
		this.liveProvider = null;
		this.simProvider = null;
		this.previewPipeline = null;
		if (wasLocalOwner) {
			this.cameraOwner = 'none';
			this.providerMode = 'none';
		}
		if (current) await current.stop().catch(() => {});
		if (live && live.getStatus().state === 'stopped') {
			this.lastCameraDiagnostics = live.getDiagnosticsSnapshot();
		}
		this.providerStatus = idleProviderStatus();
		this.syncDisplayPreviewRequest();
		this.refreshReadiness();
		this.updateContinuity();
	}

	async releaseDisplayCameraForLocalUse(): Promise<boolean> {
		if (this.cameraOwner === 'operator-preview') {
			await this.stopLocalPreview();
		}
		if (this.diagnosticsProviderActive) {
			this.errorMessage = 'Hentikan preview Diagnostics sebelum menyerahkan kamera.';
			return false;
		}
		await this.providerCommandQueue;
		const displayMayOwnCamera =
			this.cameraOwner === 'display' || this.displayStatus?.providerStatus?.state === 'running';
		const displayReady =
			(this.displayStatus?.ceremonyState?.name ?? this.ceremonyState.name) === 'READY';
		const canConfirmDisplayOwnership =
			this.displayConnected && Boolean(this.displaySessionId) && displayReady;
		if (!canConfirmDisplayOwnership && !displayMayOwnCamera) return true;
		if (!this.displayConnected || !this.displaySessionId) {
			this.errorMessage = 'Koneksi Display belum tersedia untuk memastikan pelepasan kamera.';
			return false;
		}
		if (!displayReady) {
			this.errorMessage =
				'Kamera Display hanya dapat diserahkan untuk kalibrasi saat seremoni READY.';
			return false;
		}
		const ack = await this.commandProviderLifecycle('release-camera');
		if (!ack.accepted) {
			this.errorMessage = ack.detail ?? 'Display belum melepas kamera.';
			return false;
		}
		this.cameraOwner = 'none';
		this.providerMode = 'none';
		this.providerStatus = idleProviderStatus();
		return true;
	}

	async stopCalibrationPreview(): Promise<void> {
		if (!this.calibrationPreviewStarting && this.cameraOwner !== 'operator-preview') return;
		this.startingToken += 1;
		this.calibrationPreviewStarting = false;
		this.startingProvider = false;
		await this.stopLocalPreview();
	}

	async startLive(): Promise<void> {
		if (this.startingProvider) return;
		if (this.diagnosticsProviderActive) {
			this.errorMessage = 'Hentikan preview Diagnostics sebelum memulai Live Mode.';
			return;
		}
		if (!this.canChangeProvider()) return;
		this.startingProvider = true;
		try {
			if (
				this.cameraOwner === 'operator-preview' &&
				!(await this.releaseDisplayCameraForLocalUse())
			)
				return;
			if (!this.displayConnected || this.displayStatus?.runtimeOwner === false) {
				this.errorMessage = 'Buka Ceremony Display agar runtime Live dapat memiliki kamera.';
				return;
			}
			const ack = await this.commandProviderLifecycle('start-live');
			if (!ack.accepted) this.errorMessage = ack.detail ?? 'Display gagal memulai Live Mode.';
		} finally {
			this.startingProvider = false;
		}
	}

	async startCalibrationPreview(): Promise<void> {
		if (!this.canChangeProvider() || this.startingProvider || this.diagnosticsProviderActive)
			return;
		const token = ++this.startingToken;
		this.calibrationPreviewStarting = true;
		this.startingProvider = true;
		this.errorMessage = null;
		this.cameraError = null;
		try {
			if (!(await this.releaseDisplayCameraForLocalUse())) return;
			await this.stopLocalPreview();
			if (token !== this.startingToken) return;
			const features = detectBrowserFeatures();
			if (!canRunLiveTracking(features)) {
				throw new Error('Browser ini belum mendukung fitur wajib live camera.');
			}
			if (!this.calibration) throw new Error('Kalibrasi belum siap.');
			this.previewPipeline = new TrackingPipeline({
				source: 'mediapipe',
				calibration: this.calibration,
				camera: this.cameraSettings,
				holdDurationMs: this.activeEvent?.ceremony.holdDurationMs,
				graceMs: this.activeEvent?.ceremony.graceMs
			});
			const provider = new MediaPipeTrackingProvider();
			this.lastCameraDiagnostics = null;
			this.provider = provider;
			this.liveProvider = provider;
			this.frameUnsub = provider.onFrame((frame) => this.handleFrame(frame));
			this.diagnosticUnsub = provider.onDiagnostic((event) =>
				this.continuityProbe.record(event.stage, event.monotonicAtMs, {
					generation: event.generation,
					reason: event.reason
				})
			);
			this.statusUnsub = provider.onStatus((status) => this.handleProviderStatus(status));
			this.providerMode = 'live';
			this.cameraOwner = 'operator-preview';
			this.syncDisplayPreviewRequest();
			this.providerStatus = { ...provider.getStatus() };
			await provider.start({ camera: { ...this.cameraSettings } });
			if (token !== this.startingToken) return;
			this.providerStatus = provider.getStatus();
			await this.refreshCameraDevices();
			this.refreshReadiness();
		} catch (error) {
			if (token !== this.startingToken) return;
			this.cameraError = describeCameraError(error);
			this.errorMessage = this.cameraError;
			await this.stopLocalPreview();
			this.providerStatus = idleProviderStatus('mediapipe');
			this.refreshReadiness();
		} finally {
			if (token === this.startingToken) {
				this.calibrationPreviewStarting = false;
				this.startingProvider = false;
			}
		}
	}

	async startDemo(): Promise<void> {
		if (this.startingProvider) return;
		if (this.diagnosticsProviderActive) {
			this.errorMessage = 'Hentikan preview Diagnostics sebelum memulai Demo Mode pada Display.';
			return;
		}
		if (!this.canChangeProvider()) return;
		this.startingProvider = true;
		try {
			if (
				this.cameraOwner === 'operator-preview' &&
				!(await this.releaseDisplayCameraForLocalUse())
			)
				return;
			if (!this.displayConnected || this.displayStatus?.runtimeOwner === false) {
				this.errorMessage =
					'Buka Ceremony Display agar Demo Mode dapat dikendalikan runtime tunggal.';
				return;
			}
			const ack = await this.commandProviderLifecycle('start-demo', {
				scenarioId: this.demoScenarioId
			});
			if (!ack.accepted) this.errorMessage = ack.detail ?? 'Display gagal memulai Demo Mode.';
		} finally {
			this.startingProvider = false;
		}
	}

	async stopProvider(): Promise<void> {
		if (!this.canChangeProvider()) return;
		if (this.cameraOwner === 'display') {
			const ack = await this.commandProviderLifecycle('stop-provider');
			if (!ack.accepted) this.errorMessage = ack.detail ?? 'Display menolak Stop Provider.';
			return;
		}
		this.startingToken += 1;
		this.startingProvider = false;
		await this.stopLocalPreview();
		this.cameraError = null;
		this.errorMessage = null;
		this.refreshReadiness();
	}

	async restartLive(): Promise<void> {
		if (!['IDLE', 'READY'].includes(this.ceremonyState.name)) return;
		if (this.cameraOwner === 'display') {
			const ack = await this.commandProviderLifecycle('restart-provider');
			if (!ack.accepted) this.errorMessage = ack.detail ?? 'Display gagal me-restart kamera.';
			return;
		}
		if (this.cameraOwner === 'operator-preview' && this.providerMode === 'live') {
			await this.startCalibrationPreview();
		}
	}

	setDiagnosticsProviderActive(active: boolean): void {
		this.diagnosticsProviderActive = active;
	}

	setDemoScenario(id: DemoScenarioId): void {
		this.demoScenarioId = id;
		this.applyDemoScenario();
		if (this.cameraOwner === 'display')
			void this.commandDisplay('set-demo-scenario', { scenarioId: id });
		this.previewPipeline?.reset(false);
	}

	private applyDemoScenario(): void {
		if (!this.simProvider || !this.calibration) return;
		this.simProvider.setHands(buildDemoScenarioTargets(this.demoScenarioId, this.calibration));
	}

	simulateTrackingLoss(): void {
		if (this.simProvider) this.simProvider.simulateLoss(800);
		else if (this.cameraOwner === 'display') void this.commandDisplay('simulate-loss');
	}

	// ---------------------------------------------------------------- ceremony commands
	async arm(): Promise<void> {
		if (this.startingProvider) {
			this.errorMessage = 'Tunggu proses kamera selesai sebelum Arm.';
			return;
		}
		if (this.diagnosticsProviderActive) {
			this.errorMessage = 'Hentikan preview Diagnostics sebelum Arm.';
			return;
		}
		await this.providerCommandQueue;
		if (!this.displayConnected || this.displayStatus?.runtimeOwner === false) {
			this.errorMessage = 'Display runtime belum terhubung atau bukan pemilik aktif.';
			this.refreshReadiness();
			return;
		}
		if (this.displayStatus?.recoveryWarning) {
			this.errorMessage = this.displayStatus.recoveryWarning;
			return;
		}
		const videoConfigured =
			this.activeEvent?.launch.mediaKind === 'video' &&
			Boolean(this.activeEvent.launch.mediaAssetId);
		if (
			videoConfigured &&
			(!this.displayConnected || this.displayStatus?.videoReadiness !== 'ready')
		) {
			this.errorMessage =
				'Video reveal belum siap di Ceremony Display. Perbaiki atau hapus video sebelum Arm.';
			this.refreshReadiness();
			return;
		}
		const wantedMode = this.ceremonyState.mode;
		const providerMode =
			wantedMode === 'manual' ? undefined : this.providerMode === 'demo' ? 'demo' : 'live';
		if (this.cameraOwner === 'operator-preview') await this.stopLocalPreview();
		const ack = await this.commandDisplay(
			'arm',
			providerMode
				? {
						mode: wantedMode,
						providerMode,
						...(providerMode === 'demo' ? { scenarioId: this.demoScenarioId } : {})
					}
				: undefined
		);
		if (!ack.accepted) this.errorMessage = ack.detail ?? 'Display tidak dapat Arm.';
	}

	disarm(): void {
		void this.commandDisplay('disarm');
	}

	startCountdown(): void {
		void this.commandDisplay('start-countdown');
	}

	confirmLaunch(): void {
		this.errorMessage =
			'CONFIRM_LAUNCH tidak digunakan; hold lengkap sudah memulai countdown otomatis.';
	}

	triggerLaunch(): void {
		void this.commandDisplay('trigger-launch');
	}

	cancelCountdown(): void {
		void this.commandDisplay('cancel-countdown');
	}

	resetCeremony(): void {
		void this.commandDisplay('reset');
	}

	emergencyStop(): void {
		void this.commandDisplay('emergency-stop');
	}

	setMode(mode: ActivationMode): void {
		void this.commandDisplay('set-mode', { mode });
	}

	// ---------------------------------------------------------------- event / config
	private async persistCameraSettings(): Promise<void> {
		if (this.db)
			await setSetting(this.db, 'cameraSettings', { ...this.cameraSettings }).catch(() => {});
	}

	async updateCameraSettings(
		next: CameraSettings,
		opts: { restartLive?: boolean } = {}
	): Promise<void> {
		if (this.ceremonyState.name !== 'READY') {
			this.errorMessage = 'Pengaturan kamera hanya dapat diubah saat READY.';
			return;
		}
		const restartNeeded =
			opts.restartLive &&
			this.providerMode === 'live' &&
			(next.deviceId !== this.cameraSettings.deviceId ||
				next.width !== this.cameraSettings.width ||
				next.height !== this.cameraSettings.height ||
				next.frameRate !== this.cameraSettings.frameRate);
		this.cameraSettings = { ...next };
		this.previewPipeline?.setCameraSettings(this.cameraSettings);
		this.liveProvider?.updateSettings(this.cameraSettings);
		this.simProvider?.updateSettings(this.cameraSettings);
		await this.persistCameraSettings();
		this.configRevision += 1;
		this.publishNow();
		if (restartNeeded && this.cameraOwner === 'operator-preview') await this.restartLive();
	}

	async saveCalibration(
		next: CalibrationProfile,
		persist = true
	): Promise<{ ok: boolean; error?: string }> {
		if (this.ceremonyState.name !== 'READY') {
			return { ok: false, error: 'Kalibrasi hanya dapat diubah saat state READY.' };
		}
		if (!this.activeEvent) return { ok: false, error: 'Event belum siap.' };
		if (next.zones.length !== this.activeEvent.ceremony.zoneCount) {
			return { ok: false, error: 'Jumlah zone harus sama dengan jumlah peserta di event.' };
		}
		const updated = { ...next, updatedAt: new Date().toISOString() };
		this.calibration = updated;
		this.previewPipeline?.setCalibration(updated);
		this.previewPipeline?.reset(false);
		const prevCamera = { ...this.cameraSettings };
		const nextCamera: CameraSettings = {
			...this.cameraSettings,
			...(updated.camera.deviceId ? { deviceId: updated.camera.deviceId } : {}),
			width: updated.camera.width,
			height: updated.camera.height,
			frameRate: updated.camera.frameRate,
			mirrored: updated.camera.mirrored,
			rotation: updated.camera.rotation
		};
		if (!updated.camera.deviceId) delete nextCamera.deviceId;
		this.cameraSettings = nextCamera;
		this.previewPipeline?.setCameraSettings(nextCamera);
		this.liveProvider?.updateSettings(nextCamera);
		this.simProvider?.updateSettings(nextCamera);
		if (this.providerMode === 'demo') this.applyDemoScenario();
		if (persist && this.db) {
			try {
				await saveCalibration(this.db, updated);
				await this.persistCameraSettings();
			} catch (error) {
				return {
					ok: false,
					error: error instanceof Error ? error.message : 'Gagal menyimpan kalibrasi.'
				};
			}
		}
		const cameraRestart =
			this.cameraOwner !== 'none' &&
			this.providerMode === 'live' &&
			(prevCamera.deviceId !== nextCamera.deviceId ||
				prevCamera.width !== nextCamera.width ||
				prevCamera.height !== nextCamera.height ||
				prevCamera.frameRate !== nextCamera.frameRate);
		this.configRevision += 1;
		this.publishNow();
		if (cameraRestart && this.cameraOwner === 'operator-preview') await this.restartLive();
		return { ok: true };
	}

	async updateEvent(eventId: string, next: EventProfile): Promise<{ ok: boolean; error?: string }> {
		if (!this.db) return { ok: false, error: 'Penyimpanan lokal tidak tersedia.' };
		let parsed: EventProfile;
		try {
			parsed = parseEvent({ ...next, updatedAt: new Date().toISOString() });
		} catch (error) {
			return { ok: false, error: error instanceof Error ? error.message : 'Event tidak valid.' };
		}
		const isActive = this.activeEvent?.id === eventId;
		if (isActive && this.activeEvent) {
			if (
				parsed.theme.themeId !== this.activeEvent.theme.themeId &&
				this.ceremonyState.name !== 'READY'
			) {
				return { ok: false, error: 'Theme hanya dapat diganti saat seremoni READY.' };
			}
			const ceremonyChanged =
				ceremonyFieldsKey(parsed.ceremony) !== ceremonyFieldsKey(this.activeEvent.ceremony);
			if (ceremonyChanged && this.ceremonyState.name !== 'READY') {
				return { ok: false, error: 'Pengaturan seremoni hanya dapat diubah saat state READY.' };
			}
			const zoneCountChanged =
				parsed.ceremony.zoneCount !== (this.calibration?.zones.length ?? parsed.ceremony.zoneCount);
			const saved = await saveEvent(this.db, parsed);
			this.events = this.events.map((item) => (item.id === saved.id ? saved : item));
			this.activeEvent = saved;
			if (this.ceremonyState.name === 'READY')
				this.ceremonyState = { ...this.ceremonyState, mode: saved.ceremony.activationMode };
			if (zoneCountChanged && this.calibration) {
				const calibration: CalibrationProfile = {
					...this.calibration,
					zones: zoneDefaults(saved.ceremony.zoneCount),
					updatedAt: new Date().toISOString()
				};
				const result = await this.saveCalibration(calibration, true);
				if (!result.ok) return result;
			} else {
				this.configRevision += 1;
				this.publishNow();
			}
			return { ok: true };
		}
		const saved = await saveEvent(this.db, parsed);
		this.events = this.events.map((item) => (item.id === saved.id ? saved : item));
		return { ok: true };
	}

	async createEvent(name: string): Promise<EventProfile | null> {
		if (!this.db) return null;
		const base = createDefaultEvent(new Date(), createId('evt'));
		const event: EventProfile = {
			...base,
			name: name.trim() || 'Event Baru',
			subtitle: '',
			organizer: 'weblwk'
		};
		try {
			parseEvent(event);
			const saved = await saveEvent(this.db, event);
			await saveCalibration(this.db, createDefaultCalibration(saved.id, saved.ceremony.zoneCount));
			this.events = [...this.events, saved];
			return saved;
		} catch (error) {
			this.errorMessage = error instanceof Error ? error.message : 'Gagal membuat event.';
			return null;
		}
	}

	async createShowcaseEvent(presetId: ShowcasePresetId): Promise<EventProfile | null> {
		if (!this.db) return null;
		const now = new Date();
		const event = makeShowcaseEvent(presetId, now, createId('evt'));
		try {
			parseEvent(event);
			const saved = await saveEvent(this.db, event);
			await saveCalibration(this.db, createDefaultCalibration(saved.id, saved.ceremony.zoneCount));
			this.events = [...this.events, saved];
			return saved;
		} catch (error) {
			this.errorMessage = error instanceof Error ? error.message : 'Gagal menambahkan showcase.';
			return null;
		}
	}

	async duplicateEvent(id: string): Promise<EventProfile | null> {
		if (!this.db) return null;
		const source = this.events.find((item) => item.id === id);
		if (!source) return null;
		const now = new Date().toISOString();
		const copy: EventProfile = {
			...source,
			id: createId('evt'),
			name: `${source.name} (salinan)`.slice(0, 120),
			createdAt: now,
			updatedAt: now
		};
		try {
			const saved = await saveEvent(this.db, copy);
			const sourceCalibration =
				(await getCalibration(this.db, source.id)) ??
				createDefaultCalibration(source.id, source.ceremony.zoneCount);
			await saveCalibration(this.db, {
				...sourceCalibration,
				eventId: saved.id,
				updatedAt: now
			});
			this.events = [...this.events, saved];
			return saved;
		} catch (error) {
			this.errorMessage = error instanceof Error ? error.message : 'Gagal menduplikasi event.';
			return null;
		}
	}

	async deleteEvent(id: string): Promise<{ ok: boolean; error?: string }> {
		if (!this.db) return { ok: false, error: 'Penyimpanan lokal tidak tersedia.' };
		if (this.events.length <= 1) return { ok: false, error: 'Event terakhir tidak dapat dihapus.' };
		const isActive = this.activeEvent?.id === id;
		if (isActive && this.ceremonyState.name !== 'READY') {
			return { ok: false, error: 'Disarm seremoni dulu sebelum menghapus event aktif.' };
		}
		try {
			await deleteEventRecord(this.db, id);
			const seed = await ensureSeed(this.db);
			this.events = seed.events;
			if (isActive) {
				await this.applyLoadedEvent(seed.activeEvent, seed.activeCalibration);
			}
			return { ok: true };
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : 'Gagal menghapus event.'
			};
		}
	}

	async selectEvent(id: string): Promise<{ ok: boolean; error?: string }> {
		if (!this.db) return { ok: false, error: 'Penyimpanan lokal tidak tersedia.' };
		if (this.ceremonyState.name !== 'READY') {
			return { ok: false, error: 'Disarm seremoni dulu sebelum mengganti event aktif.' };
		}
		const event = this.events.find((item) => item.id === id);
		if (!event) return { ok: false, error: 'Event tidak ditemukan.' };
		const calibration =
			(await getCalibration(this.db, id)) ?? createDefaultCalibration(id, event.ceremony.zoneCount);
		await setActiveEventId(this.db, id);
		await this.applyLoadedEvent(event, calibration);
		return { ok: true };
	}

	private async applyLoadedEvent(
		event: EventProfile,
		calibration: CalibrationProfile
	): Promise<void> {
		this.activeEvent = event;
		this.calibration = calibration;
		const nextCamera = cameraFromCalibration(calibration, event);
		this.cameraSettings = nextCamera;
		this.previewPipeline?.setCalibration(calibration);
		this.previewPipeline?.setCameraSettings(nextCamera);
		this.previewPipeline?.reset(false);
		this.ceremonyState = { ...initialCeremonyState(), mode: event.ceremony.activationMode };
		this.syncProviderSettings();
		this.configRevision += 1;
		this.publishNow();
	}

	private syncProviderSettings(): void {
		this.liveProvider?.updateSettings({ ...this.cameraSettings });
		this.simProvider?.updateSettings({ ...this.cameraSettings });
		if (this.providerMode === 'demo') this.applyDemoScenario();
		if (
			this.cameraOwner === 'operator-preview' &&
			this.providerMode === 'live' &&
			this.providerStatus.state === 'running'
		) {
			void this.restartLive();
		}
	}

	// ---------------------------------------------------------------- assets / transfer
	async uploadAsset(
		kind: 'image' | 'audio' | 'video',
		file: File
	): Promise<{ ok: true; assetId: string; name: string } | { ok: false; error: string }> {
		if (!this.db) return { ok: false, error: 'Penyimpanan lokal tidak tersedia.' };
		const check = validateUploadFile(file, kind);
		if (!check.ok) return { ok: false, error: check.error };
		const data = new Uint8Array(await file.arrayBuffer());
		if (detectAssetMime(file.name, data, check.mime) !== check.mime) {
			return { ok: false, error: 'Isi file tidak cocok dengan ekstensinya.' };
		}
		const assetId = createId('asset');
		const asset: StoredAsset = {
			assetId,
			eventId: this.activeEvent?.id ?? '',
			kind,
			mime: check.mime,
			name: file.name,
			size: file.size,
			blob: new Blob([data], { type: check.mime }),
			createdAt: new Date().toISOString()
		};
		try {
			await putAsset(this.db, asset);
			const url = URL.createObjectURL(asset.blob);
			this.assetUrlCache.set(assetId, url);
			return { ok: true, assetId, name: asset.name };
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : 'Gagal menyimpan asset.'
			};
		}
	}

	async getAssetUrl(assetId: string): Promise<string | null> {
		const cached = this.assetUrlCache.get(assetId);
		if (cached) return cached;
		if (!this.db) return null;
		const asset = await getAsset(this.db, assetId);
		if (!asset) return null;
		const url = URL.createObjectURL(asset.blob);
		this.assetUrlCache.set(assetId, url);
		return url;
	}

	async exportActiveBundle(): Promise<{ ok: boolean; error?: string }> {
		if (!this.db || !this.activeEvent) return { ok: false, error: 'Data belum siap.' };
		const event = this.activeEvent;
		const ids = new Set<string>();
		const pushId = (id?: string) => {
			if (id) ids.add(id);
		};
		pushId(event.branding.eventLogoAssetId);
		pushId(event.branding.organizerLogoAssetId);
		pushId(event.branding.backgroundAssetId);
		pushId(event.launch.mediaAssetId);
		for (const id of Object.values(event.audio.cues)) pushId(id);
		const assets: BundleAsset[] = [];
		for (const id of ids) {
			const stored = await getAsset(this.db, id);
			if (!stored) continue;
			const ext = extensionForMime(stored.mime);
			const data = new Uint8Array(await stored.blob.arrayBuffer());
			assets.push({
				assetId: stored.assetId,
				name: stored.name || `${id}.${ext}`,
				mime: stored.mime,
				kind: stored.kind,
				data
			});
		}
		try {
			const bytes = exportEventBundle(event, this.calibration ?? undefined, assets);
			const blob = new Blob([toArrayBuffer(bytes)], { type: 'application/zip' });
			const url = URL.createObjectURL(blob);
			const link = document.createElement('a');
			link.href = url;
			link.download = `${event.id}.weblwk`;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			return { ok: true };
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : 'Gagal mengekspor bundle.'
			};
		}
	}

	async parseImportFile(
		file: File
	): Promise<{ ok: true; bundle: ImportedBundle } | { ok: false; error: string }> {
		if (file.size > 250 * 1024 * 1024)
			return { ok: false, error: 'Ukuran file melebihi batas 250 MB.' };
		try {
			const bytes = new Uint8Array(await file.arrayBuffer());
			return { ok: true, bundle: importEventBundle(bytes) };
		} catch (error) {
			return { ok: false, error: error instanceof Error ? error.message : 'Bundle tidak valid.' };
		}
	}

	async commitImport(
		bundle: ImportedBundle
	): Promise<{ ok: boolean; eventId?: string; error?: string }> {
		if (!this.db) return { ok: false, error: 'Penyimpanan lokal tidak tersedia.' };
		const idTaken = this.events.some((item) => item.id === bundle.event.id);
		const newEventId = idTaken ? createId('evt') : bundle.event.id;
		const assetMap = new Map<string, string>();
		try {
			for (const asset of bundle.assets) {
				const newAssetId = createId('asset');
				assetMap.set(asset.assetId, newAssetId);
				const blob = new Blob([toArrayBuffer(asset.data)], { type: asset.mime });
				await putAsset(this.db, {
					assetId: newAssetId,
					eventId: newEventId,
					kind: asset.kind,
					mime: asset.mime,
					name: asset.name,
					size: asset.data.byteLength,
					blob,
					createdAt: new Date().toISOString()
				});
			}
			let event = remapAssetIds({ ...bundle.event }, assetMap);
			event = {
				...event,
				id: newEventId,
				updatedAt: new Date().toISOString(),
				...(idTaken ? { name: `${event.name} (impor)`.slice(0, 120) } : {})
			};
			parseEvent(event);
			await saveEvent(this.db, event);
			const calibration = bundle.calibration
				? { ...bundle.calibration, eventId: newEventId, updatedAt: new Date().toISOString() }
				: createDefaultCalibration(newEventId, event.ceremony.zoneCount);
			await saveCalibration(this.db, calibration);
			this.events = [...this.events.filter((item) => item.id !== newEventId), event];
			return { ok: true, eventId: newEventId };
		} catch (error) {
			return {
				ok: false,
				error: error instanceof Error ? error.message : 'Gagal mengimpor bundle.'
			};
		}
	}

	openDisplay(): boolean {
		const win = window.open('/display', 'weblwk-display', 'popup=yes,width=1280,height=720');
		this.popupBlocked = !win;
		if (win) win.focus();
		return Boolean(win);
	}

	/** Read current active event id helper for diagnostics. */
	async activeEventId(): Promise<string | null> {
		return this.db ? getActiveEventId(this.db) : null;
	}
}
