<script lang="ts">
	import { onMount } from 'svelte';
	import ThemeStage from '#lib/components/ThemeStage.svelte';
	import { AudioEngine } from '#lib/audio/audio-engine.js';
	import { acquireDisplayRole, type OperatorRole } from '#lib/comms/operator-lock.js';
	import {
		CHANNEL_NAME,
		HEARTBEAT_INTERVAL_MS,
		HEARTBEAT_TIMEOUT_MS,
		isOperatorMessage,
		PROTOCOL_VERSION,
		type DisplayRuntimeSummary,
		type DisplaySnapshot,
		type DisplayStatus,
		type DisplayToOperator,
		type OperatorCommandArgs,
		type OperatorCommandName,
		type OperatorRuntimeConfig,
		type OperatorToDisplay
	} from '#lib/comms/protocol.js';
	import { createDefaultCameraSettings, createDefaultCalibration, toCeremonyConfig } from '#lib/domain/defaults.js';
	import { createId } from '#lib/domain/ids.js';
	import type {
		CalibrationProfile,
		CameraSettings,
		CeremonyResult,
		CeremonyState,
		EventProfile,
		QualityLevel
	} from '#lib/domain/types.js';
	import { cameraSettingsSchema } from '#lib/domain/schemas.js';
	import { CeremonySession } from '#lib/engines/ceremony-session.js';
	import { buildDemoScenarioTargets, type DemoScenarioId } from '#lib/engines/demo-scenarios.js';
	import type { InternalLogEntry } from '#lib/engines/internal-log.js';
	import type { VideoStatus } from '#lib/media/video-status.js';
	import { closeDatabase, getSetting, openDatabase } from '#lib/persistence/db.js';
	import { ensureSeed, getAsset, parseCalibration, parseEvent } from '#lib/persistence/repository.js';
	import { describeCameraError, MediaPipeTrackingProvider } from '#lib/tracking/mediapipe-provider.js';
	import { PipelineDiagnostics } from '#lib/tracking/pipeline-diagnostics.js';
	import type { PipelineResult } from '#lib/tracking/pipeline.js';
	import { SimulatedTrackingProvider } from '#lib/tracking/simulated-provider.js';
	import type { ProviderStatus, TrackingFrame, TrackingProvider } from '#lib/tracking/types.js';
	import { buildDisplaySnapshot } from '#lib/comms/snapshot.js';

	const LAUNCH_HANDLED_KEY = 'weblwk-display.launchHandled';
	const REVEAL_HANDLED_KEY = 'weblwk-display.revealHandled';
	const VIDEO_FALLBACK_KEY = 'weblwk-display.videoFallback';
	const VIDEO_FALLBACK_REASON_KEY = 'weblwk-display.videoFallbackReason';
	const COMMITTED_CHECKPOINT_KEY = 'weblwk-display.committedCheckpoint.v1';

interface CommittedRuntimeCheckpoint {
	version: 1;
	eventId: string;
	configSignature: string;
	configRevision: number;
	savedAtMonotonicEpochMs: number;
	state: CeremonyState;
	countdownRemainingMs?: number;
	launchElapsedMs?: number;
	revealElapsedMs?: number;
}

	let cachedEvent = $state<EventProfile | null>(null);
	let snapshot = $state<DisplaySnapshot | null>(null);
	let operatorActive = $state(false);
	let runtimeOwner = $state(false);
	let overlayVisible = $state(true);
	let cursorHidden = $state(false);
	let rendererFps = $state(0);
	let renderQuality = $state<QualityLevel>('balanced');
	let errorState = $state(false);
	let logoUrl = $state<string | null>(null);
	let organizerLogoUrl = $state<string | null>(null);
	let backgroundUrl = $state<string | null>(null);
	let mediaUrl = $state<string | null>(null);
	let videoStatus = $state<VideoStatus>({ readiness: 'unconfigured' });
	let videoFallbackLaunchId = $state<string | null>(null);
	let mediaAssetError = $state<string | null>(null);
	let assetUrls: string[] = [];
	let assetKey = '';

	const displayId = createId('display');
	const displaySessionId = createId('display-session');
	let displayRole: OperatorRole | null = null;
	let channel: BroadcastChannel | null = null;
	let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	let tickTimer: ReturnType<typeof setInterval> | null = null;
	let controllerPresenceTimer: ReturnType<typeof setInterval> | null = null;
	let previewTimer: ReturnType<typeof setInterval> | null = null;
	let previewCaptureCanvas: HTMLCanvasElement | null = null;
	let previewFramePending = false;
	let cameraPreviewRequested = false;
	let cursorTimer: ReturnType<typeof setTimeout> | null = null;
	let frameCounter = 0;
	let fpsWindowStart = performance.now();
	let renderedFrameCount = 0;
	let acceptedSnapshotCount = 0;
	let rejectedSnapshotCount = 0;
	let audio: AudioEngine | null = null;
	let disposed = false;
	let db: IDBDatabase | null = null;
	let displaySeq = 0;
	let lastOperatorSeq = 0;
	let lastOperatorState: DisplaySnapshot['state'] | undefined;
	let lastOperatorAt = 0;
	let lastControllerLockAt = 0;
	let controllerConnected = false;
	let controllerSessionId = '';
	let lastControllerCommandSeq = 0;
	let controllerVisibility: DocumentVisibilityState = 'visible';
	let controllerFocused = true;
	let controllerFullscreen = false;
	let controllerSnapshotReceipts = 0;
	let lastControllerSnapshotReceipts = 0;
	let lastConfigId = '';
	let commandAcks = new Map<string, { accepted: boolean; detail?: string }>();
	let inFlightCommands = new Map<string, Promise<{ accepted: boolean; detail?: string }>>();
	let controllerMessageQueue = Promise.resolve();
	let providerStartGeneration = 0;
	let emergencyStopEpoch = 0;
	let providerStartPromise: Promise<boolean> | null = null;
	let providerStopPromise: Promise<void> | null = null;
	let ceremony: CeremonySession | null = null;
	let ceremonyState = $state<CeremonyState | null>(null);
	let provider: TrackingProvider | null = null;
	let liveProvider: MediaPipeTrackingProvider | null = null;
	let simulatedProvider: SimulatedTrackingProvider | null = null;
	let providerMode = $state<'none' | 'live' | 'demo'>('none');
	let providerStatus = $state<ProviderStatus>({ kind: 'mediapipe', state: 'idle', delegate: 'unknown', captureFps: 0, inferenceFps: 0, dropRatio: 0, framesCaptured: 0, framesProcessed: 0, framesDropped: 0, avgInferenceMs: 0, p95InferenceMs: 0 });
	let calibration = $state<CalibrationProfile | null>(null);
	let cameraSettings = $state<CameraSettings>(createDefaultCameraSettings());
	let configRevision = $state(0);
	let lastPipeline = $state.raw<PipelineResult | null>(null);
	let lastActivation = $state<'valid' | 'grace' | 'invalid'>('invalid');
	let internalLog = $state<InternalLogEntry[]>([]);
	let rejectedFrames = $state<Record<string, number>>({});
	let trackingLossEvents = $state(0);
	let diagnosticUnsubscribe: (() => void) | null = null;
	let frameUnsubscribe: (() => void) | null = null;
	let statusUnsubscribe: (() => void) | null = null;
	let runtimeDiagnostics = new PipelineDiagnostics();
	let lastStateSentAt = 0;
	let recentSentStateTimes: number[] = [];
	let runtimeStartedAt = 0;
	let operatorLockCheckPending = false;
	let statusMessage = $state('');
	let recoveryWarning = $state<string | undefined>(undefined);
	let lastCheckpointWriteAt = 0;
	let lastCheckpointStateKey = '';
	let prevCountdownSecond: number | null = null;
	let prevZonesOccupied = new Map<string, boolean>();
	let prevHoldComplete = false;
	let lastZoneCueAt = 0;

	const activeEvent = $derived(cachedEvent);
	const activeMediaKind = $derived(
		activeEvent?.launch.mediaAssetId ? (activeEvent.launch.mediaKind ?? null) : null
	);
	const safeStandby = $derived(!runtimeOwner || !snapshot);
	const videoRevealActive = $derived(
		!safeStandby &&
		snapshot?.state === 'REVEALED' &&
		activeEvent?.launch.mediaKind === 'video' &&
		Boolean(activeEvent.launch.mediaAssetId)
	);

	function buildContinuitySnapshot() {
		const now = performance.now();
		return runtimeDiagnostics.snapshot({
			now,
			visibility: controllerVisibility,
			focused: controllerFocused,
			operatorFullscreen: controllerFullscreen,
			displayFullscreen: Boolean(document.fullscreenElement),
			displayVisibility: document.visibilityState === 'hidden' ? 'hidden' : 'visible',
			connected: controllerConnected,
			state: ceremonyState?.name ?? 'IDLE',
			sessionId: displaySessionId,
			snapshotSequence: displaySeq,
			camera: liveProvider?.getDiagnosticsSnapshot() ?? null,
			display: {
				focused: document.hasFocus(),
				acceptedSnapshotCount,
				rejectedSnapshotCount,
				lastSnapshotSeq: displaySeq,
				lastSnapshotAgeMs: lastStateSentAt > 0 ? Math.max(0, now - lastStateSentAt) : null,
				snapshotRateHz: recentSentStateTimes.filter((time) => now - time <= 1000).length,
				renderedFrameCount,
				rendererFps
			}
		});
	}

	function committedConfigSignature(event: EventProfile): string {
		return JSON.stringify({ ceremony: event.ceremony, launch: event.launch });
	}

	function readCommittedCheckpoint(): CommittedRuntimeCheckpoint | null {
		try {
			const raw = sessionStorage.getItem(COMMITTED_CHECKPOINT_KEY);
			if (!raw) return null;
			const value = JSON.parse(raw) as Partial<CommittedRuntimeCheckpoint>;
			if (
				value.version !== 1 ||
				typeof value.eventId !== 'string' ||
				typeof value.configSignature !== 'string' ||
				typeof value.savedAtMonotonicEpochMs !== 'number' ||
				!value.state ||
				!['COUNTDOWN', 'LAUNCHING', 'REVEALED'].includes(value.state.name)
			) {
				recoveryWarning = 'Display recovery record is invalid. Ceremony is held in READY; operator review is required before Arm.';
				return null;
			}
			return value as CommittedRuntimeCheckpoint;
		} catch {
			recoveryWarning = 'Display recovery record could not be read. Ceremony is held in READY; operator review is required before Arm.';
			return null;
		}
	}

	function restoreCommittedCheckpoint(
		checkpoint: CommittedRuntimeCheckpoint | null,
		event: EventProfile,
		now: number
	): boolean {
		if (!checkpoint || !ceremony) return false;
		if (checkpoint.eventId !== event.id || checkpoint.configSignature !== committedConfigSignature(event)) {
			recoveryWarning = 'Saved commitment does not match the active event configuration. Ceremony is held in READY; operator review is required before Arm.';
			try { sessionStorage.removeItem(COMMITTED_CHECKPOINT_KEY); } catch { /* local recovery is optional */ }
			return false;
		}
		const absoluteNow = performance.timeOrigin + now;
		const elapsedSinceCheckpoint = absoluteNow - checkpoint.savedAtMonotonicEpochMs;
		if (!Number.isFinite(elapsedSinceCheckpoint) || elapsedSinceCheckpoint < -1000) {
			recoveryWarning = 'Committed timer clock could not be reconciled after Display reload. Ceremony is held in READY; operator review is required before Arm.';
			try { sessionStorage.removeItem(COMMITTED_CHECKPOINT_KEY); } catch { /* local recovery is optional */ }
			return false;
		}
		const elapsed = Math.max(0, elapsedSinceCheckpoint);
		if (checkpoint.state.name !== 'REVEALED' && elapsed > 5 * 60_000) {
			recoveryWarning = 'Committed countdown/launch checkpoint is older than five minutes; automatic launch is blocked pending operator review.';
			try { sessionStorage.removeItem(COMMITTED_CHECKPOINT_KEY); } catch { /* local recovery is optional */ }
			return false;
		}
		const restored: CeremonyState = { ...checkpoint.state, lastTickAt: now };
		if (restored.name === 'COUNTDOWN') {
			const remaining = Math.max(0, (checkpoint.countdownRemainingMs ?? restored.countdownRemainingMs ?? 0) - elapsed);
			restored.countdownRemainingMs = remaining;
			restored.countdownStartedAt = now - Math.max(0, (event.ceremony.countdownDurationMs - remaining));
			restored.countdownLastSecond = Math.ceil(remaining / 1000);
		} else if (restored.name === 'LAUNCHING') {
			const elapsedLaunch = (checkpoint.launchElapsedMs ?? 0) + elapsed;
			if (elapsedLaunch >= event.ceremony.launchDurationMs) {
				restored.name = 'REVEALED';
				restored.launchStartedAt = undefined;
				restored.revealStartedAt = now - (elapsedLaunch - event.ceremony.launchDurationMs);
			} else {
				restored.launchStartedAt = now - elapsedLaunch;
			}
		} else if (restored.name === 'REVEALED') {
			restored.revealStartedAt = now - ((checkpoint.revealElapsedMs ?? 0) + elapsed);
		}
		if (!ceremony.restoreCommittedState(restored, now)) {
			recoveryWarning = 'Display refused to restore the saved commitment. Ceremony is held in READY; operator review is required before Arm.';
			try { sessionStorage.removeItem(COMMITTED_CHECKPOINT_KEY); } catch { /* local recovery is optional */ }
			return false;
		}
		runtimeDiagnostics.record('lifecycle-marker', now, { state: `committed-state-restored-${restored.name}` });
		recoveryWarning = undefined;
		return true;
	}

	function persistCommittedCheckpoint(): void {
		if (!ceremony || !cachedEvent) return;
		const state = ceremony.getState();
		if (!['COUNTDOWN', 'LAUNCHING', 'REVEALED'].includes(state.name)) {
			if (['READY', 'RESETTING', 'ERROR'].includes(state.name)) {
				try { sessionStorage.removeItem(COMMITTED_CHECKPOINT_KEY); } catch { /* best effort */ }
				lastCheckpointStateKey = '';
			}
			return;
		}
		const now = performance.now();
		const stateKey = `${state.sessionId}:${state.name}:${state.launchId ?? 'pending'}`;
		const transitioned = stateKey !== lastCheckpointStateKey;
		if (!transitioned && now - lastCheckpointWriteAt < 250) return;
		try {
			const snapshotNow = buildRuntimeSnapshot(now);
			const checkpoint: CommittedRuntimeCheckpoint = {
				version: 1,
				eventId: cachedEvent.id,
				configSignature: committedConfigSignature(cachedEvent),
				configRevision,
				savedAtMonotonicEpochMs: performance.timeOrigin + now,
				state,
				...(snapshotNow?.countdownRemainingMs !== undefined ? { countdownRemainingMs: snapshotNow.countdownRemainingMs } : {}),
				...(snapshotNow?.launchElapsedMs !== undefined ? { launchElapsedMs: snapshotNow.launchElapsedMs } : {}),
				...(snapshotNow?.revealElapsedMs !== undefined ? { revealElapsedMs: snapshotNow.revealElapsedMs } : {})
			};
			sessionStorage.setItem(COMMITTED_CHECKPOINT_KEY, JSON.stringify(checkpoint));
			lastCheckpointWriteAt = now;
			lastCheckpointStateKey = stateKey;
		} catch {
			recoveryWarning = 'Display could not persist the committed recovery checkpoint. Ceremony continues, but a Display reload needs operator recovery.';
		}
	}

	function readSessionFlag(key: string): string | null {
		try {
			return sessionStorage.getItem(key);
		} catch {
			return null;
		}
	}

	function writeSessionFlag(key: string, value: string): void {
		try {
			sessionStorage.setItem(key, value);
		} catch {
			// sessionStorage can be disabled; in-memory tracking still works
		}
	}

	function currentStatus(): DisplayStatus {
		const now = performance.now();
		return {
			displayId,
			rendererFps: Math.round(rendererFps),
			quality: renderQuality,
			fullscreen: typeof document !== 'undefined' && document.fullscreenElement !== null,
			audioUnlocked: audio?.isUnlocked ?? false,
			runtimeOwner,
			controllerConnected,
			configRevision,
			controllerVisibility,
			controllerFocused,
			controllerFullscreen,
			controllerSnapshotReceipts,
			providerMode,
			providerStatus: $state.snapshot(providerStatus),
			cameraDiagnostics: liveProvider?.getDiagnosticsSnapshot() ?? null,
			recoveryWarning,
			ceremonyState: ceremonyState ? $state.snapshot(ceremonyState) : undefined,
			activation: lastActivation,
			visibility:
				typeof document !== 'undefined' && document.visibilityState === 'hidden' ? 'hidden' : 'visible',
			focused: typeof document !== 'undefined' ? document.hasFocus() : false,
			lastOperatorSeq,
			lastOperatorState,
			diagnostics: buildContinuitySnapshot(),
			acceptedSnapshotCount,
			rejectedSnapshotCount,
			lastSnapshotSeq: displaySeq,
			lastSnapshotAgeMs:
				lastStateSentAt === 0
					? null
					: Math.max(0, now - lastStateSentAt),
			snapshotRateHz: recentSentStateTimes.filter((time) => now - time <= 1000).length,
			renderedFrameCount,
			videoReadiness: activeEvent?.launch.mediaKind === 'video'
				? videoStatus.readiness
				: 'unconfigured',
			...(videoStatus.error ? { videoError: videoStatus.error } : {}),
			...(videoStatus.durationSec !== undefined ? { videoDurationSec: videoStatus.durationSec } : {}),
			...(videoStatus.width !== undefined ? { videoWidth: videoStatus.width } : {}),
			...(videoStatus.height !== undefined ? { videoHeight: videoStatus.height } : {})
		};
	}

	function handleVideoStatus(status: VideoStatus): void {
		if (videoFallbackLaunchId && videoFallbackLaunchId === snapshot?.launchId) {
			videoStatus = {
				...videoStatus,
				readiness: 'error',
				error: readSessionFlag(VIDEO_FALLBACK_REASON_KEY) ?? videoStatus.error ?? 'video-playback-failed'
			};
			sendHeartbeat();
			return;
		}
		if (mediaAssetError) {
			videoStatus = { readiness: 'error', error: mediaAssetError };
			sendHeartbeat();
			return;
		}
		videoStatus = { ...status };
		sendHeartbeat();
	}

	function handleVideoFailure(launchId: string, reason: string): void {
		videoFallbackLaunchId = launchId;
		writeSessionFlag(VIDEO_FALLBACK_KEY, launchId);
		writeSessionFlag(VIDEO_FALLBACK_REASON_KEY, reason);
		videoStatus = { ...videoStatus, readiness: 'error', error: reason };
		audio?.stopAll(120);
		sendHeartbeat();
	}

	function send(message: DisplayToOperator): void {
		try {
			channel?.postMessage(message);
		} catch {
			// channel may be unavailable while the page is closing
		}
	}

	function sendHello(): void {
		send({
			v: PROTOCOL_VERSION,
			sessionId: displaySessionId,
			seq: 0,
			from: 'display',
			type: 'hello',
			displayId
		});
	}

	function sendHeartbeat(): void {
		send({
			v: PROTOCOL_VERSION,
			sessionId: displaySessionId,
			seq: ++displaySeq,
			from: 'display',
			type: 'heartbeat',
			displayId,
			status: currentStatus()
		});
	}

	function buildRuntimeSnapshot(now = performance.now()): DisplaySnapshot | null {
		if (!ceremony || !activeEvent || !calibration) return null;
		const state = ceremony.getState();
		const pipeline = ceremony.getLastPipelineResult();
		const zones = pipeline.zones.map((zone) => ({
			id: zone.id,
			x: zone.x,
			y: zone.y,
			radius: zone.radius,
			occupied: zone.occupied,
			status: zone.status,
			inGrace: zone.inGrace,
			...(zone.handPosition ? { handPos: { ...zone.handPosition } } : {}),
			...(zone.handId ? { boundHandTrackId: zone.handId } : {})
		}));
		return buildDisplaySnapshot({
			event: $state.snapshot(activeEvent),
			calibration: $state.snapshot(calibration),
			state: $state.snapshot(state),
			configRevision,
			zones,
			launchElapsedMs:
				state.name === 'LAUNCHING' && state.launchStartedAt !== undefined
					? Math.max(0, now - state.launchStartedAt)
					: undefined,
			revealElapsedMs:
				state.name === 'REVEALED' && state.revealStartedAt !== undefined
					? Math.max(0, now - state.revealStartedAt)
					: undefined,
			sentAt: Date.now(),
			watermarkDemo: providerMode === 'demo'
		});
	}

	function sendRuntimeState(force = false): void {
		if (!runtimeOwner || !channel || !ceremony) return;
		const now = performance.now();
		const state = ceremony.getState();
		const active = ['ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN', 'LAUNCHING'].includes(state.name);
		const minGap = active ? 33 : 500;
		if (!force && now - lastStateSentAt < minGap) return;
		const snapshot = buildRuntimeSnapshot(now);
		if (!snapshot) return;
		lastStateSentAt = now;
		recentSentStateTimes.push(now);
		recentSentStateTimes = recentSentStateTimes.filter((time) => now - time <= 1000);
		const pipeline = ceremony.getLastPipelineResult();
		runtimeDiagnostics.record('snapshot-send', now, { state: state.name, sequence: ++displaySeq });
		acceptedSnapshotCount += 1;
		lastOperatorState = state.name;
		send({
			v: PROTOCOL_VERSION,
			sessionId: displaySessionId,
			seq: displaySeq,
			from: 'display',
			type: 'state',
			displayId,
			snapshot,
			ceremonyState: $state.snapshot(state),
			runtime: {
				runtimeOwner,
				providerMode,
				providerStatus: $state.snapshot(providerStatus),
				cameraDiagnostics: liveProvider?.getDiagnosticsSnapshot() ?? null,
				activation: lastActivation,
				detectedHandCount: pipeline.hands.length,
				openHandCount: pipeline.hands.filter((hand) => hand.openPalm).length,
				rejectedFrames: $state.snapshot(rejectedFrames),
				trackingLossEvents,
				allRequiredValid: pipeline.allRequiredValid,
				anyGrace: pipeline.anyGrace,
				holdAccumulatedMs: pipeline.hold.accumulatedMs,
				handAssignments: pipeline.handAssignments,
				lostTrackerIds: pipeline.lostTrackerIds,
				lastPipelineAccepted: pipeline.accepted,
				...(pipeline.rejectReason ? { lastPipelineRejectReason: pipeline.rejectReason } : {}),
				internalLog: ceremony.getLog()
			}
		});
	}

	function sendAck(commandId: string, command: string, accepted: boolean, detail?: string): void {
		send({
			v: PROTOCOL_VERSION,
			sessionId: displaySessionId,
			seq: ++displaySeq,
			from: 'display',
			type: 'ack',
			displayId,
			commandId,
			command,
			accepted,
			ceremonyState: ceremony?.getState().name ?? 'IDLE',
			...(detail ? { detail } : {})
		});
	}

	function publishRuntimeUpdate(force = false, sessionChanged = false): void {
		if (!ceremony) return;
		const previous = snapshot;
		ceremonyState = ceremony.getState();
		lastPipeline = ceremony.getLastPipelineResult();
		lastActivation = ceremony.getActivationStatus();
		const next = buildRuntimeSnapshot();
		if (!next) return;
		snapshot = next;
		cachedEvent = next.event;
		operatorActive = controllerConnected;
		handleSnapshot(previous, next, sessionChanged || previous?.eventId !== next.eventId);
		persistCommittedCheckpoint();
		sendRuntimeState(force);
	}

	function detachTrackingProvider(): void {
		frameUnsubscribe?.();
		statusUnsubscribe?.();
		diagnosticUnsubscribe?.();
		frameUnsubscribe = null;
		statusUnsubscribe = null;
		diagnosticUnsubscribe = null;
	}

	async function stopRuntimeProvider(reason = 'provider-stop'): Promise<void> {
		providerStartGeneration += 1;
		if (providerStopPromise) return providerStopPromise;
		const task = stopRuntimeProviderInner(reason);
		providerStopPromise = task;
		try {
			await task;
		} finally {
			if (providerStopPromise === task) providerStopPromise = null;
		}
	}

	async function stopRuntimeProviderInner(reason: string): Promise<void> {
		cameraPreviewRequested = false;
		detachTrackingProvider();
		const current = provider;
		provider = null;
		liveProvider = null;
		simulatedProvider = null;
		providerMode = 'none';
		if (current) await current.stop().catch(() => {});
		const now = performance.now();
		if (ceremony) {
			const state = ceremony.getState();
			if (state.mode !== 'manual' && ['ARMED', 'TRACKING', 'HOLDING'].includes(state.name)) {
				ceremony.trackingFault(now);
			} else {
				ceremony.setProviderRunning(false, now);
			}
		}
		providerStatus = { ...providerStatus, state: 'stopped' };
		runtimeDiagnostics.record('lifecycle-marker', now, { state: reason });
		publishRuntimeUpdate(true);
	}

	async function startRuntimeProvider(mode: 'live' | 'demo', demoScenarioId: string = 'two-open'): Promise<boolean> {
		if (provider && providerMode === mode && providerStatus.state === 'running') return true;
		if (providerStartPromise) return providerStartPromise;
		const task = startRuntimeProviderInner(mode, demoScenarioId);
		providerStartPromise = task;
		try {
			return await task;
		} finally {
			if (providerStartPromise === task) providerStartPromise = null;
		}
	}

	async function startRuntimeProviderInner(mode: 'live' | 'demo', demoScenarioId: string): Promise<boolean> {
		if (!runtimeOwner || !ceremony) return false;
		if (ceremony.getState().name !== 'READY') {
			return false;
		}
		if (providerStopPromise) await providerStopPromise;
		await stopRuntimeProviderInner('provider-replaced');
		const generation = ++providerStartGeneration;
		const next: TrackingProvider = mode === 'live' ? new MediaPipeTrackingProvider() : new SimulatedTrackingProvider();
		provider = next;
		liveProvider = mode === 'live' ? (next as MediaPipeTrackingProvider) : null;
		simulatedProvider = mode === 'demo' ? (next as SimulatedTrackingProvider) : null;
		providerMode = mode;
		ceremony.setSource(mode === 'live' ? 'mediapipe' : 'simulated');
		if (mode === 'demo' && calibration) {
			simulatedProvider?.setHands(buildDemoScenarioTargets(demoScenarioId as DemoScenarioId, calibration));
		}
		frameUnsubscribe = next.onFrame((frame) => {
			if (!ceremony) return;
			const now = performance.now();
			const previousActivation = lastActivation;
			const result = ceremony.processFrame(frame, now);
			lastPipeline = result.pipeline;
			lastActivation = result.activation;
			if (frame.source === 'simulated') runtimeDiagnostics.record('simulated-frame', now, { state: ceremony.getState().name });
			runtimeDiagnostics.record(result.pipeline.accepted ? 'tracking' : 'frame-rejected', now, {
				state: result.ceremony.state.name,
				generation: frame.generation,
				reason: result.pipeline.rejectReason
			});
			runtimeDiagnostics.record('activation', now, { state: result.activation });
			if (result.activation === 'invalid' && previousActivation !== 'invalid') trackingLossEvents += 1;
			if (result.pipeline.rejectReason) {
				rejectedFrames = { ...rejectedFrames, [result.pipeline.rejectReason]: (rejectedFrames[result.pipeline.rejectReason] ?? 0) + 1 };
			}
			ceremonyState = ceremony.getState();
			publishRuntimeUpdate();
		});
		statusUnsubscribe = next.onStatus((status) => {
			providerStatus = status;
			if (status.state === 'error') {
				statusMessage = status.error ?? 'Provider tracking gagal.';
				void stopRuntimeProvider('provider-error');
			}
			sendHeartbeat();
		});
		if (mode === 'live') {
			diagnosticUnsubscribe = liveProvider?.onDiagnostic((item) =>
				runtimeDiagnostics.record(item.stage, item.monotonicAtMs, {
					generation: item.generation,
					reason: item.reason
				})
			) ?? null;
		}
		try {
			await next.start({ camera: { ...cameraSettings } });
			if (disposed || !runtimeOwner || generation !== providerStartGeneration || provider !== next) {
				await next.stop().catch(() => {});
				return false;
			}
			ceremony.setProviderRunning(true, performance.now());
			providerStatus = next.getStatus();
			statusMessage = mode === 'live' ? 'Live camera berjalan pada Ceremony Display.' : 'Demo Mode aktif pada Ceremony Display.';
			runtimeDiagnostics.record('lifecycle-marker', performance.now(), { state: `provider-${mode}-started` });
			publishRuntimeUpdate(true);
			sendHeartbeat();
			return true;
		} catch (error) {
			providerStatus = { ...providerStatus, state: 'error', error: describeCameraError(error) };
			statusMessage = providerStatus.error ?? 'Provider gagal dimulai.';
			await stopRuntimeProvider('provider-start-failed');
			return false;
		}
	}

	async function applyOperatorConfig(config: OperatorRuntimeConfig): Promise<{ accepted: boolean; detail?: string }> {
		if (!ceremony) return { accepted: false, detail: 'Ceremony Display runtime belum siap.' };
		const commandEpoch = emergencyStopEpoch;
		try {
			const event = parseEvent(config.event);
			const nextCalibration = parseCalibration(config.calibration);
			const parsedCamera = cameraSettingsSchema.safeParse(config.camera);
			if (!parsedCamera.success) return { accepted: false, detail: 'Pengaturan kamera tidak valid.' };
			if (nextCalibration.eventId !== event.id || nextCalibration.zones.length !== event.ceremony.zoneCount) {
				return { accepted: false, detail: 'Kalibrasi tidak cocok dengan event aktif.' };
			}
			const nextCamera = parsedCamera.data;
			if (ceremony.getState().name !== 'READY') {
				const safetyConfigUnchanged =
					JSON.stringify(event.ceremony) === JSON.stringify(cachedEvent?.ceremony) &&
					JSON.stringify(event.launch) === JSON.stringify(cachedEvent?.launch) &&
					JSON.stringify(nextCalibration) === JSON.stringify(calibration) &&
					JSON.stringify(nextCamera) === JSON.stringify(cameraSettings);
				if (!safetyConfigUnchanged) return { accepted: false, detail: 'Timing, camera, calibration, and reveal settings are locked until READY; the active ceremony mode remains authoritative.' };
				cachedEvent = event;
				configRevision = Math.max(configRevision, config.configRevision);
				void resolveAssets(event);
				publishRuntimeUpdate(true);
				return { accepted: true };
			}
			const previousMode = providerMode;
			const cameraChanged = JSON.stringify(cameraSettings) !== JSON.stringify(nextCamera);
			cachedEvent = event;
			calibration = nextCalibration;
			cameraSettings = nextCamera;
			configRevision = config.configRevision;
			ceremony.setCalibration(nextCalibration);
			ceremony.setCameraSettings(nextCamera);
			ceremony.updateConfig(toCeremonyConfig(event, config.mode), performance.now());
			if (ceremony.getState().mode !== config.mode) ceremony.setMode(config.mode, performance.now());
			if (cameraChanged && previousMode !== 'none') {
				await stopRuntimeProvider('configuration-camera-change');
				if (commandEpoch !== emergencyStopEpoch) return { accepted: false, detail: 'Configuration cancelled by Emergency Stop.' };
				if (!(await startRuntimeProvider(previousMode))) {
					return { accepted: false, detail: 'Display camera could not restart with the updated settings.' };
				}
				if (commandEpoch !== emergencyStopEpoch) return { accepted: false, detail: 'Configuration cancelled by Emergency Stop.' };
			}
			void resolveAssets(event);
			publishRuntimeUpdate(true, true);
			return { accepted: true };
		} catch (error) {
			return { accepted: false, detail: error instanceof Error ? error.message : 'Konfigurasi Display gagal diterapkan.' };
		}
	}

	async function applyOperatorCommand(command: OperatorCommandName, args?: OperatorCommandArgs): Promise<{ accepted: boolean; detail?: string }> {
		if (!ceremony) return { accepted: false, detail: 'Ceremony Display runtime belum siap.' };
		const now = performance.now();
		if (command === 'camera-preview') {
			if (!args?.previewEnabled) {
				cameraPreviewRequested = false;
				return { accepted: true };
			}
			if (providerMode !== 'live' || providerStatus.state !== 'running') {
				return { accepted: false, detail: 'Camera preview remote hanya tersedia saat Live Mode berjalan pada Display.' };
			}
			cameraPreviewRequested = true;
			return { accepted: true };
		}
		if (command === 'start-live' || command === 'start-demo') {
			const started = await startRuntimeProvider(command === 'start-live' ? 'live' : 'demo', args?.scenarioId);
			return started ? { accepted: true } : { accepted: false, detail: 'Provider hanya dapat dimulai saat READY.' };
		}
		if (command === 'restart-provider') {
			if (ceremony.getState().name !== 'READY') return { accepted: false, detail: 'Restart hanya dapat dilakukan saat READY.' };
			const mode = providerMode === 'none' ? 'live' : providerMode;
			const started = await startRuntimeProvider(mode);
			return started ? { accepted: true } : { accepted: false, detail: 'Provider gagal direstart.' };
		}
		if (command === 'stop-provider' || command === 'release-camera') {
			if (command === 'release-camera' && ceremony.getState().name !== 'READY') {
				return { accepted: false, detail: 'Kamera hanya dapat diserahkan saat READY.' };
			}
			if (['ARMED', 'TRACKING', 'HOLDING'].includes(ceremony.getState().name)) {
				return { accepted: false, detail: 'Disarm sebelum melepas kamera.' };
			}
			await stopRuntimeProvider(command);
			return { accepted: true };
		}
		if (command === 'arm') {
			if (recoveryWarning) return { accepted: false, detail: recoveryWarning };
			const commandEpoch = emergencyStopEpoch;
			const mode = args?.mode ?? ceremony.getState().mode;
			const videoConfigured = activeEvent?.launch.mediaKind === 'video' && Boolean(activeEvent.launch.mediaAssetId);
			if (videoConfigured && videoStatus.readiness !== 'ready') return { accepted: false, detail: 'Video Reveal belum siap; Arm ditolak.' };
			if (mode !== 'manual' && providerStatus.state !== 'running') {
				const startMode = args?.providerMode ?? 'live';
				const started = await startRuntimeProvider(startMode, args?.scenarioId);
				if (!started) return { accepted: false, detail: 'Kamera/Demo belum siap; Arm ditolak.' };
			}
			if (commandEpoch !== emergencyStopEpoch) return { accepted: false, detail: 'Arm dibatalkan oleh Emergency Stop.' };
			const result = ceremony.arm(now);
			if (!result.changed) return { accepted: false, detail: result.effects.find((effect) => effect.type === 'log')?.code ?? 'Arm guard menolak command.' };
			publishRuntimeUpdate(true);
			return { accepted: true };
		}
		let result: CeremonyResult | undefined;
		if (command === 'disarm') result = ceremony.disarm(now);
		else if (command === 'start-countdown') result = ceremony.startCountdown(now);
		else if (command === 'trigger-launch') result = ceremony.triggerLaunch(now);
		else if (command === 'cancel-countdown') result = ceremony.cancelCountdown(now);
		else if (command === 'reset') {
			if (ceremony.getState().name === 'READY' && recoveryWarning) {
				recoveryWarning = undefined;
				try { sessionStorage.removeItem(COMMITTED_CHECKPOINT_KEY); } catch { /* best effort */ }
				return { accepted: true };
			}
			result = ceremony.reset(now);
		}
		else if (command === 'emergency-stop') {
			emergencyStopEpoch += 1;
			providerStartGeneration += 1;
			result = ceremony.emergencyStop(now);
			await stopRuntimeProvider('emergency-stop');
		}
		else if (command === 'set-mode') {
			if (!args?.mode) return { accepted: false, detail: 'Mode tidak tersedia.' };
			if (ceremony.getState().mode === args.mode) return { accepted: true };
			result = ceremony.setMode(args.mode, now);
		} else if (command === 'set-demo-scenario') {
			if (providerMode !== 'demo' || !args?.scenarioId) return { accepted: false, detail: 'Demo Mode belum aktif.' };
			const scenario = args.scenarioId as DemoScenarioId;
			simulatedProvider?.setHands(buildDemoScenarioTargets(scenario, calibration ?? createDefaultCalibration(cachedEvent?.id ?? 'evt_runtime', 2)));
		} else if (command === 'simulate-loss') {
			if (!simulatedProvider) return { accepted: false, detail: 'Demo Mode belum aktif.' };
			simulatedProvider.simulateLoss(800);
		}
		else return { accepted: false, detail: `Command ${command} tidak didukung.` };
		if (result && !result.changed) {
			if (command === 'emergency-stop' && ceremony.getState().name === 'READY') return { accepted: true };
			return { accepted: false, detail: result.effects.find((effect) => effect.type === 'log')?.code ?? `${command}-rejected-in-${ceremony.getState().name}` };
		}
		runtimeDiagnostics.record('lifecycle-marker', now, { state: `operator-command-${command}` });
		publishRuntimeUpdate(true);
		return { accepted: true };
	}

	async function handleOperatorMessage(data: unknown): Promise<void> {
		if (!isOperatorMessage(data) || !runtimeOwner || !ceremony) return;
		const message = data as OperatorToDisplay;
		if (message.type === 'state') return;
		if (message.sessionId !== displaySessionId) return;
		const ownerAvailable = await hasOperatorLock();
		if (!ownerAvailable) return;
		if (controllerSessionId !== message.controllerSessionId) {
			const replacedController = controllerSessionId !== '';
			controllerSessionId = message.controllerSessionId;
			lastControllerCommandSeq = 0;
			commandAcks.clear();
			if (replacedController) {
				const state = ceremony.getState();
				if (['ARMED', 'TRACKING', 'HOLDING'].includes(state.name)) {
					if (state.mode === 'manual') ceremony.disarm(performance.now());
					else ceremony.trackingFault(performance.now());
					if (provider) await stopRuntimeProvider('operator-controller-session-replaced-before-commitment');
					else publishRuntimeUpdate(true);
				}
			}
		}
		lastOperatorAt = performance.now();
		controllerConnected = true;
		controllerVisibility = message.type === 'heartbeat' ? message.visibility ?? controllerVisibility : controllerVisibility;
		controllerFocused = message.type === 'heartbeat' ? message.focused ?? controllerFocused : controllerFocused;
		controllerFullscreen = message.type === 'heartbeat' ? message.fullscreen ?? controllerFullscreen : controllerFullscreen;
		if (message.type === 'heartbeat') {
			lastOperatorSeq = message.seq;
			const receipts = message.stateReceipts ?? lastControllerSnapshotReceipts;
			const delta = Math.max(0, receipts - lastControllerSnapshotReceipts);
			lastControllerSnapshotReceipts = receipts;
			if (delta > 0) runtimeDiagnostics.record('snapshot-receive', lastOperatorAt, { count: delta, state: ceremony.getState().name });
			return;
		}
		if (message.type === 'bye') return;
		const commandId = message.commandId;
		const cachedAck = commandAcks.get(commandId);
		if (cachedAck) {
			sendAck(commandId, message.type === 'config' ? 'config' : message.command, cachedAck.accepted, cachedAck.detail);
			return;
		}
		const inFlight = inFlightCommands.get(commandId);
		if (inFlight) {
			const result = await inFlight;
			sendAck(commandId, message.type === 'config' ? 'config' : message.command, result.accepted, result.detail);
			return;
		}
		if (message.seq <= lastControllerCommandSeq) {
			const detail = 'duplicate-or-old-sequence';
			commandAcks.set(commandId, { accepted: false, detail });
			sendAck(commandId, message.type === 'config' ? 'config' : message.command, false, detail);
			return;
		}
		lastControllerCommandSeq = message.seq;
		const operation = message.type === 'config'
			? applyOperatorConfig(message.config)
			: message.type === 'command'
				? applyOperatorCommand(message.command, message.args)
				: Promise.resolve({ accepted: false, detail: 'Legacy operator state snapshot rejected by Display-owned runtime.' });
		inFlightCommands.set(commandId, operation);
		const result = await operation;
		inFlightCommands.delete(commandId);
		commandAcks.set(commandId, result);
		if (commandAcks.size > 500) commandAcks.delete(commandAcks.keys().next().value as string);
		lastOperatorSeq = message.seq;
		sendAck(commandId, message.type === 'config' ? 'config' : message.command, result.accepted, result.detail);
		sendHeartbeat();
	}

	async function hasOperatorLock(): Promise<boolean> {
		if (!navigator.locks?.query) return controllerConnected && performance.now() - lastOperatorAt < HEARTBEAT_TIMEOUT_MS;
		try {
			const locks = await navigator.locks.query();
			return locks.held?.some((lock) => lock.name === 'weblwk-ils-operator') ?? false;
		} catch {
			return false;
		}
	}

	async function checkControllerOwnership(): Promise<void> {
		if (!runtimeOwner || operatorLockCheckPending || !ceremony) return;
		operatorLockCheckPending = true;
		try {
			const present = await hasOperatorLock();
			const now = performance.now();
			if (present) {
				controllerConnected = true;
				lastControllerLockAt = now;
			} else if (controllerConnected && now - lastControllerLockAt >= HEARTBEAT_TIMEOUT_MS) {
				controllerConnected = false;
				runtimeDiagnostics.record('lifecycle-marker', now, { state: 'operator-lock-lost' });
				const state = ceremony.getState();
				if (['ARMED', 'TRACKING', 'HOLDING'].includes(state.name)) {
					if (state.mode === 'manual') ceremony.disarm(now);
					else ceremony.trackingFault(now);
					if (provider) await stopRuntimeProvider('operator-disconnected-before-commitment');
				} else if (provider && ['COUNTDOWN', 'LAUNCHING', 'REVEALED'].includes(state.name)) {
					await stopRuntimeProvider('operator-disconnected-after-commitment');
				} else if (provider) {
					await stopRuntimeProvider('operator-disconnected-idle');
				}
				publishRuntimeUpdate(true);
			}
		} finally {
			operatorLockCheckPending = false;
		}
	}

	function handleSnapshot(previous: DisplaySnapshot | null, next: DisplaySnapshot, sessionChanged: boolean): void {
		if (!audio) return;
		audio.setEnabled(next.event.audio.enabled);
		audio.setVolume(next.event.audio.volume);

		if (sessionChanged) {
			audio.stopAll(120);
			prevZonesOccupied = new Map();
			prevHoldComplete = false;
			prevCountdownSecond = null;
		}

		// Launch impact plays once per launchId across reloads in this display window.
		if (next.launchId) {
			const handledLaunch = readSessionFlag(LAUNCH_HANDLED_KEY);
			if (handledLaunch !== next.launchId && next.state === 'LAUNCHING') {
				audio.play('launch-impact');
				writeSessionFlag(LAUNCH_HANDLED_KEY, next.launchId);
			}
		}

		const videoReveal =
			next.state === 'REVEALED' &&
			next.event.launch.mediaKind === 'video' &&
			Boolean(next.event.launch.mediaAssetId);
		if (videoReveal && next.launchId) {
			audio.stopAll(120);
			writeSessionFlag(REVEAL_HANDLED_KEY, next.launchId);
		} else if (next.state === 'REVEALED' && next.launchId) {
			const handledReveal = readSessionFlag(REVEAL_HANDLED_KEY);
			if (handledReveal !== next.launchId) {
				audio.play('reveal');
				writeSessionFlag(REVEAL_HANDLED_KEY, next.launchId);
			}
		}

		// Hold complete rising edge; the video owns reveal audio once it takes over.
		if (next.holdComplete && !prevHoldComplete && !videoReveal) audio.play('hold-complete');
		prevHoldComplete = next.holdComplete;

		// Countdown tick once per second change.
		const second =
			next.state === 'COUNTDOWN' && next.countdownRemainingMs !== undefined && next.countdownRemainingMs > 0
				? Math.ceil(next.countdownRemainingMs / 1000)
				: null;
		if (second !== null && prevCountdownSecond !== null && second < prevCountdownSecond && !videoReveal) {
			audio.play('countdown-tick');
		}
		prevCountdownSecond = second;

		// Independent zone enter/exit cues with a 300 ms rate limit.
		if (previous) {
			const now = performance.now();
			let wanted: 'zone-enter' | 'zone-exit' | null = null;
			for (const zone of next.zones) {
				const was = prevZonesOccupied.get(zone.id) ?? false;
				if (zone.occupied && !was && wanted === null) wanted = 'zone-enter';
				if (!zone.occupied && was) wanted = 'zone-exit';
			}
			if (wanted && now - lastZoneCueAt >= 300 && !videoReveal) {
				lastZoneCueAt = now;
				audio.play(wanted);
			}
		}
		prevZonesOccupied = new Map(next.zones.map((zone) => [zone.id, zone.occupied]));

		// Cancel, reset, and emergency stop stop running audio.
		const activePrev = previous && ['ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN', 'LAUNCHING'].includes(previous.state);
		if (next.state === 'RESETTING' && previous?.state === 'REVEALED') {
			audio.stopAll(300);
		} else if (activePrev && (next.state === 'READY' || next.state === 'RESETTING')) {
			audio.stopAll(200);
		} else if (previous && previous.launchId && !next.launchId && next.state === 'READY') {
			audio.stopAll(200);
		}
	}

	async function resolveAssets(event: EventProfile | null): Promise<void> {
		if (!event || !db) return;
		const key = [
			event.branding.eventLogoAssetId ?? '',
			event.branding.organizerLogoAssetId ?? '',
			event.branding.backgroundAssetId ?? '',
			event.launch.mediaAssetId ?? ''
		].join('|');
		if (key === assetKey) return;
		assetKey = key;
		for (const url of assetUrls) URL.revokeObjectURL(url);
		assetUrls = [];
		const resolve = async (id: string | undefined) => {
			if (!id) return null;
			try {
				const asset = await getAsset(db as IDBDatabase, id);
				if (!asset) return null;
				const url = URL.createObjectURL(asset.blob);
				assetUrls.push(url);
				return { url, mime: asset.mime };
			} catch {
				return null;
			}
		};
		const [logo, organizerLogo, bg, media] = await Promise.all([
			resolve(event.branding.eventLogoAssetId),
			resolve(event.branding.organizerLogoAssetId),
			resolve(event.branding.backgroundAssetId),
			resolve(event.launch.mediaAssetId)
		]);
		if (disposed) return;
		logoUrl = logo?.url ?? null;
		organizerLogoUrl = organizerLogo?.url ?? null;
		backgroundUrl = bg?.url ?? null;
		mediaUrl = media?.url ?? null;
		if (event.launch.mediaKind === 'video' && event.launch.mediaAssetId) {
			mediaAssetError = media ? null : 'asset-missing';
			videoStatus = media
				? { readiness: 'loading' }
				: { readiness: 'error', error: 'asset-missing' };
			if (!media) {
				if (snapshot?.state === 'REVEALED' && snapshot.launchId) {
					handleVideoFailure(snapshot.launchId, 'asset-missing');
				} else {
					sendHeartbeat();
				}
			}
		} else {
			mediaAssetError = null;
			videoStatus = { readiness: 'unconfigured' };
		}
	}

	function handleChannelMessage(data: unknown): void {
		if (!isOperatorMessage(data)) return;
		if (data.type === 'heartbeat') {
			void handleOperatorMessage(data);
			return;
		}
		if (data.type === 'command' && data.command === 'emergency-stop') {
			void hasOperatorLock().then((present) => {
				if (!present || data.sessionId !== displaySessionId) return;
				providerStartGeneration += 1;
				return handleOperatorMessage(data);
			});
			return;
		}
		controllerMessageQueue = controllerMessageQueue
			.then(() => handleOperatorMessage(data))
			.then(() => undefined)
			.catch((error) => {
				statusMessage = error instanceof Error ? error.message : 'Display gagal memproses command operator.';
			});
	}

	function tickRuntime(): void {
		if (!runtimeOwner || !ceremony) return;
		const now = performance.now();
		runtimeDiagnostics.record('ceremony-tick', now, { state: ceremony.getState().name });
		const result = ceremony.tick(now);
		ceremonyState = result.ceremony.state;
		lastPipeline = result.pipeline;
		lastActivation = result.activation;
		internalLog = ceremony.getLog();
		publishRuntimeUpdate(result.ceremony.changed || ceremonyState.name === 'COUNTDOWN');
	}

	async function enableDisplay(): Promise<void> {
		overlayVisible = false;
		try {
			if (audio) await audio.unlock();
		} catch {
			// silent audio fallback
		}
		try {
			if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
		} catch {
			// Fullscreen may be denied; windowed display still works (F11).
		}
		resetCursorTimer();
		sendHeartbeat();
	}

	function resetCursorTimer(): void {
		cursorHidden = false;
		if (cursorTimer) clearTimeout(cursorTimer);
		cursorTimer = setTimeout(() => {
			if (!overlayVisible) cursorHidden = true;
		}, 2000);
	}

	function handleFullscreenChange(): void {
		sendHeartbeat();
	}

	function handleVisibilityChange(): void {
		sendHeartbeat();
	}

	function handleDisplayFocusChange(): void {
		sendHeartbeat();
	}

	function handleDisplayEmergencyShortcut(event: KeyboardEvent): void {
		if (!runtimeOwner || event.repeat || !event.ctrlKey || !event.altKey || !event.shiftKey || event.code !== 'KeyE') return;
		event.preventDefault();
		void applyOperatorCommand('emergency-stop').then((result) => {
			if (!result.accepted) statusMessage = result.detail ?? 'Local Emergency Stop gagal diproses.';
		});
	}

	async function acquireDisplayRoleWithRetry(timeoutMs = 1800): Promise<OperatorRole> {
		const startedAt = performance.now();
		let role = await acquireDisplayRole();
		while (!role.acquired && performance.now() - startedAt < timeoutMs) {
			await new Promise((resolve) => window.setTimeout(resolve, 150));
			role = await acquireDisplayRole();
		}
		return role;
	}

	function recordRenderFrame(now: number): void {
		frameCounter += 1;
		renderedFrameCount += 1;
		runtimeDiagnostics.record('display-render', now, { state: ceremonyState?.name ?? 'IDLE' });
		if (now - fpsWindowStart >= 1000) {
			rendererFps = Math.round((frameCounter * 1000) / (now - fpsWindowStart));
			frameCounter = 0;
			fpsWindowStart = now;
		}
	}

	function sendCameraPreviewFrame(): void {
		if (
			!runtimeOwner || !controllerConnected || !controllerFocused || controllerVisibility !== 'visible' ||
			!cameraPreviewRequested || providerMode !== 'live' || previewFramePending || !channel
		) return;
		const video = liveProvider?.getVideoElement();
		if (!video || video.readyState < 2 || video.videoWidth < 1 || video.videoHeight < 1) return;
		const canvas = previewCaptureCanvas ?? (previewCaptureCanvas = document.createElement('canvas'));
		canvas.width = 320;
		canvas.height = 180;
		const context = canvas.getContext('2d');
		if (!context) return;
		try {
			context.drawImage(video, 0, 0, canvas.width, canvas.height);
		} catch {
			return;
		}
		previewFramePending = true;
		canvas.toBlob((image) => {
			previewFramePending = false;
			if (!image || disposed || !runtimeOwner || !cameraPreviewRequested || !channel) return;
			try {
				const message: DisplayToOperator = {
					v: PROTOCOL_VERSION,
					sessionId: displaySessionId,
					seq: ++displaySeq,
					from: 'display',
					type: 'preview-frame',
					displayId,
					image,
					width: canvas.width,
					height: canvas.height
				};
				channel.postMessage(message);
			} catch {
				// Preview is optional; state snapshots and ceremony commands remain independent.
			}
		}, 'image/jpeg', 0.52);
	}

	onMount(() => {
		document.documentElement.removeAttribute('data-mode');
		document.documentElement.style.removeProperty('color-scheme');
		audio = new AudioEngine();
		window.addEventListener('fullscreenchange', handleFullscreenChange);
		window.addEventListener('focus', handleDisplayFocusChange);
		window.addEventListener('blur', handleDisplayFocusChange);
		window.addEventListener('keydown', handleDisplayEmergencyShortcut);
		document.addEventListener('visibilitychange', handleVisibilityChange);

		let mounted = true;
		void acquireDisplayRoleWithRetry().then(async (role) => {
			if (!mounted || disposed) {
				role.release();
				return;
			}
			displayRole = role;
			runtimeOwner = role.acquired;
			if (!role.acquired) {
				statusMessage = 'Ceremony Display runtime sudah dimiliki window lain. Window ini tidak akan membuka kamera atau ceremony engine kedua.';
				errorState = true;
				return;
			}
			try {
				db = await openDatabase();
				const seed = await ensureSeed(db);
				cachedEvent = seed.activeEvent;
				calibration = seed.activeCalibration;
				const storedCamera = await getSetting<CameraSettings>(db, 'cameraSettings');
				cameraSettings = storedCamera ?? createDefaultCameraSettings();
				const checkpoint = readCommittedCheckpoint();
				const checkpointCompatible = Boolean(
					checkpoint && checkpoint.eventId === seed.activeEvent.id &&
					checkpoint.configSignature === committedConfigSignature(seed.activeEvent)
				);
				ceremony = new CeremonySession({
					sessionId: checkpointCompatible && checkpoint ? checkpoint.state.sessionId : displaySessionId,
					calibration,
					camera: cameraSettings,
					config: toCeremonyConfig(seed.activeEvent, seed.activeEvent.ceremony.activationMode),
					source: 'mediapipe',
					eventReady: true,
					providerRunning: false
				});
				ceremony.initialize(performance.now());
				ceremonyState = ceremony.getState();
				lastPipeline = ceremony.getLastPipelineResult();
				configRevision = checkpointCompatible && checkpoint ? checkpoint.configRevision : 1;
				if (checkpoint) restoreCommittedCheckpoint(checkpoint, seed.activeEvent, performance.now());
				operatorActive = false;
				void resolveAssets(seed.activeEvent);
				channel = new BroadcastChannel(CHANNEL_NAME);
				channel.onmessage = (event) => handleChannelMessage(event.data);
				runtimeStartedAt = performance.now();
				runtimeDiagnostics.record('lifecycle-marker', runtimeStartedAt, { state: 'display-runtime-owner-started' });
			tickTimer = setInterval(tickRuntime, 50);
			controllerPresenceTimer = setInterval(() => void checkControllerOwnership(), 500);
				previewTimer = setInterval(sendCameraPreviewFrame, 200);
			heartbeatTimer = setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
			sendHello();
			publishRuntimeUpdate(true, true);
			resetCursorTimer();
			} catch (error) {
				errorState = true;
				statusMessage = error instanceof Error ? error.message : 'Ceremony Display runtime gagal dimulai.';
			}
		});

		return () => {
			disposed = true;
			window.removeEventListener('fullscreenchange', handleFullscreenChange);
			window.removeEventListener('focus', handleDisplayFocusChange);
			window.removeEventListener('blur', handleDisplayFocusChange);
			window.removeEventListener('keydown', handleDisplayEmergencyShortcut);
			document.removeEventListener('visibilitychange', handleVisibilityChange);
			if (heartbeatTimer) clearInterval(heartbeatTimer);
			if (tickTimer) clearInterval(tickTimer);
			if (controllerPresenceTimer) clearInterval(controllerPresenceTimer);
			if (previewTimer) clearInterval(previewTimer);
			if (cursorTimer) clearTimeout(cursorTimer);
			const currentProvider = provider;
			provider = null;
			liveProvider = null;
			simulatedProvider = null;
			detachTrackingProvider();
			if (channel) {
				send({
					v: PROTOCOL_VERSION,
					sessionId: displaySessionId,
					seq: ++displaySeq,
					from: 'display',
					type: 'bye',
					displayId
				});
				channel.onmessage = null;
				channel.close();
				channel = null;
			}
			audio?.dispose();
			audio = null;
			for (const url of assetUrls) URL.revokeObjectURL(url);
			assetUrls = [];
			if (db) {
				closeDatabase(db);
				db = null;
			}
			if (currentProvider) void currentProvider.stop().finally(() => displayRole?.release());
			else displayRole?.release();
			displayRole = null;
			runtimeOwner = false;
		};
	});
</script>

<svelte:head>
	<title>Ignite | Ceremony Display</title>
</svelte:head>

<svelte:window onpointermove={resetCursorTimer} />

<main
	class={['display-root', { 'cursor-none': cursorHidden && !overlayVisible }]}
	data-operator-active={operatorActive}
	data-error={errorState}
	data-runtime-owner={runtimeOwner}
	data-provider-state={providerStatus.state}
	data-provider-mode={providerMode}
>
	<ThemeStage
		event={activeEvent}
		state={snapshot?.state ?? 'READY'}
		zones={snapshot?.zones ?? []}
		holdProgress={snapshot?.holdProgress ?? 0}
		holdComplete={snapshot?.holdComplete ?? false}
		awaitingOperatorConfirm={snapshot?.awaitingOperatorConfirm ?? false}
		countdownRemainingMs={snapshot?.countdownRemainingMs}
		launchId={snapshot?.launchId}
		launchElapsedMs={snapshot?.launchElapsedMs}
		revealElapsedMs={snapshot?.revealElapsedMs}
		quality={activeEvent?.theme.renderingQuality ?? 'balanced'}
		safeStandby={safeStandby}
		logoUrl={logoUrl}
		organizerLogoUrl={organizerLogoUrl}
		backgroundUrl={backgroundUrl}
		mediaUrl={mediaUrl}
		mediaKind={activeMediaKind}
		videoFallback={videoFallbackLaunchId === snapshot?.launchId}
		audioEnabled={activeEvent?.audio.enabled ?? true}
		audioVolume={activeEvent?.audio.volume ?? 0.8}
		onVideoStatus={handleVideoStatus}
		onVideoFailure={handleVideoFailure}
		onRenderFrame={recordRenderFrame}
		onQualityChange={(quality) => {
			renderQuality = quality;
		}}
	/>

	{#if overlayVisible && !videoRevealActive}
		<div class="overlay" role="dialog" aria-label="Aktifkan display">
			<p class="overlay-brand">ignite.</p>
			<p class="overlay-text">{runtimeOwner ? 'Klik untuk mengaktifkan audio dan layar penuh.' : 'Display runtime sudah aktif di window lain. Gunakan window tersebut.'}</p>
			{#if runtimeOwner}<button type="button" class="overlay-button" onclick={enableDisplay}>Aktifkan layar penuh</button>{/if}
		</div>
	{/if}
</main>

<style>
	:global(body:has(.display-root)) {
		margin: 0;
		overflow: hidden;
		background: #0a0a0b;
	}

	.display-root {
		position: fixed;
		inset: 0;
		overflow: hidden;
		background: #0a0a0b;
		color: #f4f2ec;
		font-family: var(--font-display);
	}

	.display-root.cursor-none {
		cursor: none;
	}

	.overlay {
		position: absolute;
		inset: 0;
		z-index: 10;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 2.2vh;
		padding: 6vh 8vw;
		background: #0a0a0b;
		text-align: center;
		cursor: auto;
	}

	.overlay-brand {
		margin: 0;
		font-size: clamp(16px, 3vh, 34px);
		font-weight: 600;
		letter-spacing: -0.035em;
	}

	.overlay-text {
		margin: 0;
		max-width: 48ch;
		font-size: clamp(14px, 2vh, 24px);
		color: #c9c5bc;
	}

	.overlay-button {
		margin-top: 1vh;
		min-height: 48px;
		padding: 1.4vh 3.2vh;
		border: 1px solid rgba(244, 242, 236, 0.5);
		border-radius: 6px;
		background: transparent;
		color: #f4f2ec;
		font: inherit;
		font-size: clamp(14px, 2vh, 22px);
		font-weight: 500;
		cursor: pointer;
	}

	.overlay-button:hover {
		border-color: #f2c230;
		background: rgba(242, 194, 48, 0.08);
	}

	.overlay-button:focus-visible {
		outline: 2px solid #f2c230;
		outline-offset: 4px;
	}
</style>
