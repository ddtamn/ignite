<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { createDefaultCalibration, createDefaultCameraSettings, createDefaultEvent, toCeremonyConfig } from '#lib/domain/defaults.js';
	import { createId } from '#lib/domain/ids.js';
	import type { CeremonyState, EventProfile } from '#lib/domain/types.js';
	import { CeremonySession } from '#lib/engines/ceremony-session.js';
	import { buildDemoScenarioTargets } from '#lib/engines/demo-scenarios.js';
	import { describeCameraError, MediaPipeTrackingProvider } from '#lib/tracking/mediapipe-provider.js';
	import type { PipelineResult } from '#lib/tracking/pipeline.js';
	import { SimulatedTrackingProvider } from '#lib/tracking/simulated-provider.js';
	import type { ProviderStatus, TrackingProvider, TrackingSource } from '#lib/tracking/types.js';
	import type { RuntimePocCommand, RuntimePocDiagnosticsSummary, RuntimePocMessage } from '#lib/runtime-poc/protocol.js';
	import { isRuntimePocMessage, RUNTIME_POC_CHANNEL, RUNTIME_POC_VERSION } from '#lib/runtime-poc/protocol.js';
	import { RuntimePocRecorder } from '#lib/runtime-poc/recorder.js';

	const event: EventProfile = createDefaultEvent(new Date(), 'evt_runtime_poc');
	const calibration = createDefaultCalibration(event.id, 2);
	const cameraSettings = createDefaultCameraSettings();
	const displayId = createId('runtime-poc-display');
	const recorder = new RuntimePocRecorder();
	const startedAt = new Date().toISOString();

	let ceremony: CeremonySession | null = null;
	let channel: BroadcastChannel | null = null;
	let provider: TrackingProvider | null = null;
	let liveProvider = $state<MediaPipeTrackingProvider | null>(null);
	let frameUnsubscribe: (() => void) | null = null;
	let statusUnsubscribe: (() => void) | null = null;
	let diagnosticUnsubscribe: (() => void) | null = null;
	let tickTimer: ReturnType<typeof setInterval> | null = null;
	let statusTimer: ReturnType<typeof setInterval> | null = null;
	let presenceTimer: ReturnType<typeof setInterval> | null = null;
	let renderRaf = 0;
	let previewVideo: HTMLVideoElement | null = null;
	let lastCommandSeqByClient = new SvelteMap<string, number>();
	let commandAckCache = new SvelteMap<string, Extract<RuntimePocMessage, { type: 'command-ack' }>>();
	let lastStatusSentAt = 0;
	let snapshotSeq = 0;
	let remoteCommandCount = 0;
	let snapshotSendCount = 0;
	let renderedFrameCount = 0;
	let renderWindowFrames = 0;
	let renderWindowStart = 0;
	let disposed = false;
	let releaseRuntimeLock: (() => void) | null = null;
	let focusHandler: (() => void) | null = null;
	let blurHandler: (() => void) | null = null;
	let fullscreenHandler: (() => void) | null = null;
	let visibilityHandler: (() => void) | null = null;
	let runtimeOwner = $state(false);
	let providerMode = $state<'none' | 'live' | 'demo'>('none');
	let providerStatus = $state<ProviderStatus>({
		kind: 'mediapipe', state: 'idle', delegate: 'unknown', captureFps: 0, inferenceFps: 0,
		dropRatio: 0, framesCaptured: 0, framesProcessed: 0, framesDropped: 0,
		avgInferenceMs: 0, p95InferenceMs: 0
	});
	let providerError = $state<string | null>(null);
	let ceremonyState = $state<CeremonyState | null>(null);
	let pipeline = $state.raw<PipelineResult | null>(null);
	let activation = $state<'valid' | 'grace' | 'invalid'>('invalid');
	let statusMessage = $state('PoC siap. Kamera belum dimulai.');
	let fullscreen = $state(false);
	let focused = $state(true);
	let visibility: DocumentVisibilityState | 'unavailable' = $state('visible');
	let lastSnapshotSent = $state(0);
	let renderFps = $state(0);
	let operatorConnected = $state(false);
	let lastOperatorLockSeenAt = 0;
	let checkingOperatorLock = false;

	function syncSessionState(): void {
		if (!ceremony) return;
		const next = ceremony.getState();
		if (next.name !== ceremonyState?.name) {
			recorder.record('ceremony-state', performance.now(), `${ceremonyState?.name ?? 'IDLE'} -> ${next.name}`);
		}
		ceremonyState = next;
		pipeline = ceremony.getLastPipelineResult();
		activation = ceremony.getActivationStatus();
	}

	function diagnosticsSummary(): RuntimePocDiagnosticsSummary {
		const camera = liveProvider?.getDiagnosticsSnapshot();
		const lastState = ceremonyState;
		return {
			runtimeOwner,
			operatorConnected,
			providerMode,
			providerState: providerStatus.state,
			ceremonyState: lastState?.name ?? 'IDLE',
			activation,
			validZones: pipeline?.zones.filter((zone) => zone.occupied && !zone.inGrace).length ?? 0,
			requiredZones: calibration.zones.length,
			holdProgress: lastState?.holdProgress ?? 0,
			countdownRemainingMs: lastState?.countdownRemainingMs ?? null,
			visibility,
			focused,
			fullscreen,
			cameraTrackState: camera?.trackState ?? 'unavailable',
			cameraStreamActive: camera?.streamActive ?? false,
			videoFrameAdvances: camera?.videoTimeAdvanceCount ?? 0,
			captureFps: providerStatus.captureFps,
			inferenceFps: providerStatus.inferenceFps,
			workerFramesPosted: camera?.workerFramesPosted ?? 0,
			workerFramesReceived: camera?.workerFramesReceived ?? 0,
			staleWorkerFrames: camera?.staleWorkerFrames ?? 0,
			workerResults: camera?.workerResults ?? 0,
			staleWorkerResults: camera?.staleWorkerResults ?? 0,
			lastSnapshotSeq: snapshotSeq,
			snapshotSendCount,
			renderedFrameCount,
		renderFps,
			remoteCommandCount
		};
	}

	function post(message: RuntimePocMessage): void {
		try {
			channel?.postMessage(message);
		} catch {
			statusMessage = 'BroadcastChannel tidak tersedia pada origin ini.';
		}
	}

	function sendStatus(force = false): void {
		const now = performance.now();
		const state = ceremonyState?.name ?? 'IDLE';
		const active = ['ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN', 'LAUNCHING'].includes(state);
		const minimumGap = active ? 100 : 1000;
		if (!force && now - lastStatusSentAt < minimumGap) return;
		lastStatusSentAt = now;
		snapshotSeq += 1;
		lastSnapshotSent = snapshotSeq;
		recorder.record('snapshot-send', now, `seq=${snapshotSeq}; state=${state}`);
		snapshotSendCount += 1;
		post({
			v: RUNTIME_POC_VERSION,
			from: 'display',
			type: 'status',
			displayId,
			status: diagnosticsSummary()
		});
	}

	function updatePreview(): void {
		if (!previewVideo) return;
		const source = liveProvider?.getVideoElement();
		previewVideo.srcObject = source?.srcObject ?? null;
	}

	function renderPulse(now: number): void {
		renderedFrameCount += 1;
		renderWindowFrames += 1;
		recorder.record('display-raf', now);
		if (now - renderWindowStart >= 1000) {
			renderFps = Math.round((renderWindowFrames * 1000) / (now - renderWindowStart));
			renderWindowStart = now;
			renderWindowFrames = 0;
		}
		renderRaf = requestAnimationFrame(renderPulse);
	}

	function attachPreviewVideo(node: HTMLVideoElement): () => void {
		previewVideo = node;
		updatePreview();
		return () => {
			if (previewVideo === node) previewVideo = null;
		};
	}

	function detachProvider(): void {
		frameUnsubscribe?.();
		statusUnsubscribe?.();
		diagnosticUnsubscribe?.();
		frameUnsubscribe = null;
		statusUnsubscribe = null;
		diagnosticUnsubscribe = null;
	}

	async function stopProvider(): Promise<void> {
		detachProvider();
		const current = provider;
		provider = null;
		liveProvider = null;
		providerMode = 'none';
		if (previewVideo) previewVideo.srcObject = null;
		if (current) await current.stop().catch(() => {});
		providerStatus = { ...providerStatus, state: 'stopped' };
		if (ceremony && ceremonyState && !['READY', 'COUNTDOWN', 'LAUNCHING', 'REVEALED'].includes(ceremonyState.name)) {
			ceremony.trackingFault(performance.now());
		}
		ceremony?.setProviderRunning(false, performance.now());
		syncSessionState();
		recorder.record('lifecycle-marker', performance.now(), 'provider-stopped');
		sendStatus(true);
	}

	async function startProvider(mode: 'live' | 'demo'): Promise<boolean> {
		if (!runtimeOwner) {
			statusMessage = 'Runtime PoC lain sudah menjadi pemilik tunggal. Tutup window itu sebelum mengulang.';
			return false;
		}
		if (!ceremony) return false;
		if (ceremony.getState().name !== 'READY') {
			statusMessage = 'Disarm atau reset sebelum mengganti mode runtime.';
			return false;
		}
		await stopProvider();
		const next: TrackingProvider = mode === 'live' ? new MediaPipeTrackingProvider() : new SimulatedTrackingProvider();
		provider = next;
		liveProvider = mode === 'live' ? (next as MediaPipeTrackingProvider) : null;
		providerMode = mode;
		const source: TrackingSource = mode === 'live' ? 'mediapipe' : 'simulated';
		ceremony.setSource(source);
		frameUnsubscribe = next.onFrame((frame) => {
			const now = performance.now();
			if (frame.source === 'simulated') recorder.record('simulated-frame', now);
			const result = ceremony?.processFrame(frame, now);
			if (result) {
				recorder.record(result.pipeline.accepted ? 'tracking' : 'frame-rejected', now, result.pipeline.rejectReason);
				recorder.record('activation', now, result.activation);
				syncSessionState();
				sendStatus();
			}
		});
		statusUnsubscribe = next.onStatus((status) => {
			providerStatus = status;
			if (status.state === 'error') providerError = status.error ?? 'Kamera/worker error';
			updatePreview();
			sendStatus(true);
		});
		if (mode === 'live') {
			const mp = next as MediaPipeTrackingProvider;
			diagnosticUnsubscribe = mp.onDiagnostic((item) => recorder.record(item.stage, item.monotonicAtMs, item.reason));
		} else {
			const sim = next as SimulatedTrackingProvider;
			sim.setHands(buildDemoScenarioTargets('two-open', calibration));
		}
		try {
			await next.start({ camera: cameraSettings });
			if (disposed) return false;
			ceremony.setProviderRunning(true, performance.now());
			providerStatus = next.getStatus();
			providerError = null;
			updatePreview();
			statusMessage = mode === 'live' ? 'Live kamera aktif pada halaman Display.' : 'Demo Mode aktif; kamera tidak digunakan.';
			recorder.record('lifecycle-marker', performance.now(), `provider-${mode}-started`);
			syncSessionState();
			sendStatus(true);
			return true;
		} catch (error) {
			providerError = mode === 'live' ? describeCameraError(error) : (error instanceof Error ? error.message : String(error));
			statusMessage = providerError;
			await stopProvider();
			return false;
		}
	}

	function applyCommand(command: RuntimePocCommand): { accepted: boolean; detail?: string } {
		if (!ceremony) return { accepted: false, detail: 'Runtime belum siap.' };
		if (command === 'arm' && !operatorConnected) {
			return { accepted: false, detail: 'Operator ownership lock belum terdeteksi.' };
		}
		const now = performance.now();
		if (command === 'start-live' || command === 'start-demo') {
			void startProvider(command === 'start-live' ? 'live' : 'demo');
			return { accepted: true };
		}
		if (command === 'stop-provider') {
			void stopProvider();
			return { accepted: true };
		}
		if (command === 'arm') ceremony.arm(now);
		else if (command === 'disarm') ceremony.disarm(now);
		else if (command === 'cancel-countdown') ceremony.cancelCountdown(now);
		else if (command === 'reset') ceremony.reset(now);
		else if (command === 'emergency-stop') ceremony.emergencyStop(now);
		else return { accepted: false, detail: 'Command tidak dikenal.' };
		syncSessionState();
		recorder.record('command', now, command);
		sendStatus(true);
		return { accepted: true };
	}

	function localEmergencyStop(): void {
		applyCommand('emergency-stop');
		statusMessage = 'Emergency Stop lokal pada Display diterapkan.';
	}

	function buildFullDiagnostics() {
		const now = performance.now();
		return {
			version: 'weblwk-ils.runtime-poc.v1',
			startedAt,
			generatedAt: new Date().toISOString(),
			providerMode,
			ceremonyState: ceremonyState?.name ?? 'IDLE',
			visibility,
			focused,
			fullscreen,
			camera: liveProvider?.getDiagnosticsSnapshot() ?? null,
			status: diagnosticsSummary(),
			...recorder.snapshot(),
			cameraFramesIncluded: false as const,
			handLandmarksIncluded: false as const,
			handPositionsIncluded: false as const,
			monotonicAtMs: now
		};
	}

	function onMessage(event: MessageEvent<unknown>): void {
		if (!isRuntimePocMessage(event.data) || event.data.from !== 'operator') return;
		const message = event.data;
		if (message.type === 'diagnostics-request') {
			post({
				v: RUNTIME_POC_VERSION,
				from: 'display',
				type: 'diagnostics-result',
				displayId,
				clientId: message.clientId,
				requestId: message.requestId,
				generatedAt: new Date().toISOString(),
				diagnostics: buildFullDiagnostics()
			});
			return;
		}
		if (message.type !== 'command') return;
		remoteCommandCount += 1;
		const cacheKey = `${message.clientId}:${message.seq}`;
		const cachedAck = commandAckCache.get(cacheKey);
		if (cachedAck) {
			post(cachedAck);
			return;
		}
		const previousSeq = lastCommandSeqByClient.get(message.clientId) ?? 0;
		if (message.seq <= previousSeq) {
			const rejectedAck = { v: RUNTIME_POC_VERSION, from: 'display', type: 'command-ack', displayId, clientId: message.clientId, seq: message.seq, command: message.command, accepted: false, state: ceremonyState?.name ?? 'IDLE', detail: 'duplicate-or-old-sequence' } as const;
			commandAckCache.set(cacheKey, rejectedAck);
			post(rejectedAck);
			return;
		}
		lastCommandSeqByClient.set(message.clientId, message.seq);
		recorder.record('command', performance.now(), message.command);
		const result = applyCommand(message.command);
		const ack = { v: RUNTIME_POC_VERSION, from: 'display', type: 'command-ack', displayId, clientId: message.clientId, seq: message.seq, command: message.command, accepted: result.accepted, state: ceremonyState?.name ?? 'IDLE', ...(result.detail ? { detail: result.detail } : {}) } as const;
		commandAckCache.set(cacheKey, ack);
		post(ack);
		sendStatus(true);
	}

	async function enterFullscreen(): Promise<void> {
		try {
			await document.documentElement.requestFullscreen();
		} catch (error) {
			statusMessage = `Fullscreen ditolak browser: ${error instanceof Error ? error.message : String(error)}`;
		}
	}

	function markContext(stage: 'fullscreen' | 'visibility', detail: string): void {
		fullscreen = Boolean(document.fullscreenElement);
		visibility = document.visibilityState;
		focused = document.hasFocus();
		recorder.record(stage, performance.now(), detail);
		sendStatus(true);
	}

	async function refreshOperatorLock(): Promise<void> {
		if (!runtimeOwner || checkingOperatorLock || !navigator.locks?.query) return;
		checkingOperatorLock = true;
		try {
			const snapshot = await navigator.locks.query();
			const present = snapshot.held?.some((lock) => lock.name === 'weblwk-ils-runtime-poc-operator') ?? false;
			const now = performance.now();
			if (present) {
				if (!operatorConnected) recorder.record('lifecycle-marker', now, 'operator-lock-acquired-or-returned');
				operatorConnected = true;
				lastOperatorLockSeenAt = now;
			} else if (operatorConnected && now - lastOperatorLockSeenAt >= 3000) {
				operatorConnected = false;
				recorder.record('lifecycle-marker', now, 'operator-lock-lost');
				const state = ceremonyState?.name;
				if (provider && state && !['READY', 'COUNTDOWN', 'LAUNCHING', 'REVEALED'].includes(state)) {
					statusMessage = 'Operator terputus sebelum commitment: PoC melepas kamera dan membatalkan hold.';
					void stopProvider();
				} else if (provider && state && ['COUNTDOWN', 'LAUNCHING', 'REVEALED'].includes(state)) {
					statusMessage = 'Operator terputus setelah commitment: seremoni berlanjut; kamera PoC dihentikan. Emergency Stop lokal tersedia.';
					void stopProvider();
				}
				sendStatus(true);
			}
		} catch {
			operatorConnected = false;
		} finally {
			checkingOperatorLock = false;
		}
	}

	async function acquireRuntimeOwner(): Promise<boolean> {
		if (!navigator.locks?.request) {
			statusMessage = 'Browser ini tidak menyediakan Web Locks; PoC menolak membuka runtime duplikat.';
			return false;
		}
		let resolveAcquired: (acquired: boolean) => void = () => {};
		const acquired = new Promise<boolean>((resolve) => {
			resolveAcquired = resolve;
		});
		void navigator.locks
			.request('weblwk-ils-runtime-poc-display', { ifAvailable: true }, async (lock) => {
				resolveAcquired(Boolean(lock));
				if (lock) await new Promise<void>((resolve) => { releaseRuntimeLock = resolve; });
			})
			.catch(() => resolveAcquired(false));
		return acquired;
	}

	function initializeOwnedRuntime(): void {
		event.ceremony.countdownEnabled = true;
		event.ceremony.activationMode = 'automatic';
		ceremony = new CeremonySession({
			sessionId: createId('runtime-poc-session'),
			calibration,
			camera: cameraSettings,
			config: toCeremonyConfig(event),
			source: 'mediapipe',
			eventReady: true,
			providerRunning: false
		});
		ceremony.initialize(performance.now());
		syncSessionState();
		channel = new BroadcastChannel(RUNTIME_POC_CHANNEL);
		channel.addEventListener('message', onMessage);
		tickTimer = setInterval(() => {
			if (!ceremony) return;
			const now = performance.now();
			recorder.record('ceremony-tick', now, ceremonyState?.name);
			const result = ceremony.tick(now);
			if (result.ceremony.changed) syncSessionState();
		}, 50);
		statusTimer = setInterval(() => sendStatus(), 100);
		presenceTimer = setInterval(() => void refreshOperatorLock(), 500);
		renderWindowStart = performance.now();
		renderRaf = requestAnimationFrame(renderPulse);
		fullscreen = Boolean(document.fullscreenElement);
		visibility = document.visibilityState;
		focused = document.hasFocus();
		focusHandler = () => { focused = true; recorder.record('lifecycle-marker', performance.now(), 'window-focus'); sendStatus(true); };
		blurHandler = () => { focused = false; recorder.record('lifecycle-marker', performance.now(), 'window-blur'); sendStatus(true); };
		fullscreenHandler = () => markContext('fullscreen', document.fullscreenElement ? 'fullscreen-on' : 'fullscreen-off');
		visibilityHandler = () => markContext('visibility', document.visibilityState);
		window.addEventListener('focus', focusHandler);
		window.addEventListener('blur', blurHandler);
		document.addEventListener('fullscreenchange', fullscreenHandler);
		document.addEventListener('visibilitychange', visibilityHandler);
		recorder.record('lifecycle-marker', performance.now(), 'display-poc-ready');
		sendStatus(true);
	}

	onMount(() => {
		disposed = false;
		let mounted = true;
		void acquireRuntimeOwner().then((acquired) => {
			if (!mounted || disposed) {
				releaseRuntimeLock?.();
				releaseRuntimeLock = null;
				return;
			}
			if (!acquired) {
				statusMessage = 'Display PoC lain memegang single runtime lock. Tidak ada kamera atau engine kedua yang dibuka.';
				return;
			}
			runtimeOwner = true;
			statusMessage = 'Single Display runtime lock didapat.';
			initializeOwnedRuntime();
		});
		return () => {
			mounted = false;
			disposed = true;
			if (focusHandler) window.removeEventListener('focus', focusHandler);
			if (blurHandler) window.removeEventListener('blur', blurHandler);
			if (fullscreenHandler) document.removeEventListener('fullscreenchange', fullscreenHandler);
			if (visibilityHandler) document.removeEventListener('visibilitychange', visibilityHandler);
			focusHandler = null;
			blurHandler = null;
			fullscreenHandler = null;
			visibilityHandler = null;
			if (tickTimer) clearInterval(tickTimer);
			if (statusTimer) clearInterval(statusTimer);
			if (presenceTimer) clearInterval(presenceTimer);
			if (renderRaf) cancelAnimationFrame(renderRaf);
			detachProvider();
			const currentProvider = provider;
			provider = null;
			liveProvider = null;
			channel?.removeEventListener('message', onMessage);
			channel?.close();
			channel = null;
			const release = releaseRuntimeLock;
			releaseRuntimeLock = null;
			runtimeOwner = false;
			if (currentProvider) void currentProvider.stop().finally(() => release?.());
			else release?.();
		};
	});

	const zones = $derived(pipeline?.zones ?? calibration.zones.map((zone) => ({ ...zone, occupied: false, inGrace: false, status: 'empty' as const })));
	const hands = $derived(pipeline?.hands ?? []);
</script>

	<svelte:head><title>Ignite | Runtime PoC Display</title></svelte:head>

<main class="runtime-poc-display" data-testid="runtime-poc-display">
	<header class="poc-toolbar">
		<div>
			<h1>Display Runtime PoC</h1>
			<p>Runtime eksperimen berjalan pada window ini. Frame hanya tampil langsung dan tidak direkam.</p>
		</div>
		<div class="poc-actions">
			<button type="button" onclick={() => void startProvider('live')}>Mulai kamera di Display</button>
			<button type="button" onclick={() => void startProvider('demo')}>Mulai Demo</button>
			<button type="button" onclick={localEmergencyStop}>Emergency Stop lokal</button>
			<button type="button" onclick={enterFullscreen}>Fullscreen</button>
		</div>
	</header>

	<section class="poc-stage" aria-label="Pratinjau webcam dan activation zone">
		<video {@attach attachPreviewVideo} autoplay muted playsinline></video>
		<div class="poc-zone-layer">
			{#each zones as zone (zone.id)}
				<div class={['poc-zone', { occupied: zone.occupied }]} style:left="{zone.x * 100}%" style:top="{zone.y * 100}%" style:width="{zone.radius * 200}%" style:aspect-ratio="1" data-testid="poc-zone-{zone.id}">
					<span>{zone.id}: {zone.status}</span>
				</div>
			{/each}
			{#each hands as hand (hand.trackerId)}
				<div class="poc-palm" style:left="{hand.palmCenter.x * 100}%" style:top="{hand.palmCenter.y * 100}%" aria-label="Tracked palm" data-testid="poc-palm"></div>
			{/each}
		</div>
		{#if providerMode === 'demo'}<p class="poc-watermark">SIMULATED — NO CAMERA</p>{/if}
		{#if providerMode === 'none'}<p class="poc-placeholder">Start Live Camera or Demo from either window.</p>{/if}
		{#if ceremonyState?.name === 'COUNTDOWN'}<p class="poc-countdown">{Math.max(0, Math.ceil((ceremonyState.countdownRemainingMs ?? 0) / 1000))}</p>{/if}
		{#if ceremonyState?.name === 'LAUNCHING'}<p class="poc-countdown">LAUNCH</p>{/if}
		{#if ceremonyState?.name === 'REVEALED'}<p class="poc-countdown">REVEALED</p>{/if}
	</section>

	<section class="poc-status" aria-live="polite">
		<div><strong>State</strong><span data-testid="poc-state">{ceremonyState?.name ?? 'IDLE'}</span></div>
		<div><strong>Provider</strong><span>{providerMode} / {providerStatus.state} / {providerStatus.delegate}</span></div>
		<div><strong>Activation</strong><span>{activation} — {pipeline?.zones.filter((zone) => zone.occupied && !zone.inGrace).length ?? 0}/{calibration.zones.length} zone</span></div>
		<div><strong>Hold</strong><span>{Math.round((ceremonyState?.holdProgress ?? 0) * 100)}%</span></div>
		<div><strong>Capture / inference</strong><span>{providerStatus.captureFps.toFixed(1)} / {providerStatus.inferenceFps.toFixed(1)} FPS</span></div>
		<div><strong>Track / stream</strong><span>{liveProvider?.getDiagnosticsSnapshot().trackState ?? 'unavailable'} / {liveProvider?.getDiagnosticsSnapshot().streamActive ? 'active' : 'inactive'}</span></div>
		<div><strong>Page</strong><span>{visibility} / {focused ? 'focused' : 'blurred'} / {fullscreen ? 'fullscreen' : 'windowed'}</span></div>
		<div><strong>Snapshots sent</strong><span data-testid="poc-snapshot-count">{lastSnapshotSent}</span></div>
		<div><strong>Display rAF</strong><span>{renderFps} FPS</span></div>
	</section>
	<p class="poc-message" data-testid="poc-message">{providerError ?? statusMessage}</p>
</main>

<style>
	:global(body:has(.runtime-poc-display)) { margin: 0; background: #08090b; color: #f3f4f6; font-family: system-ui, sans-serif; }
	.runtime-poc-display { min-height: 100vh; padding: 18px; box-sizing: border-box; }
	.poc-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 18px; padding-bottom: 14px; }
	h1 { margin: 0; font-size: 18px; }
	.poc-toolbar p, .poc-message { margin: 4px 0 0; color: #a9afb8; font-size: 12px; }
	.poc-actions { display: flex; flex-wrap: wrap; gap: 8px; }
	button { min-height: 38px; padding: 0 12px; border: 1px solid #69717d; background: #181c22; color: inherit; cursor: pointer; }
	button:hover { background: #272d36; }
	.poc-stage { position: relative; height: min(68vh, 720px); min-height: 320px; overflow: hidden; background: #101319; border: 1px solid #343b45; }
	.poc-stage video { display: block; width: 100%; height: 100%; object-fit: contain; transform: scaleX(-1); }
	.poc-zone-layer { position: absolute; inset: 0; pointer-events: none; }
	.poc-zone { position: absolute; transform: translate(-50%, -50%); border: 2px solid #d6d9de; border-radius: 50%; box-sizing: border-box; display: grid; place-items: center; color: white; font-size: 12px; text-shadow: 0 1px 3px black; }
	.poc-zone.occupied { border-color: #70e0a3; background: #70e0a322; }
	.poc-palm { position: absolute; width: 18px; height: 18px; transform: translate(-50%, -50%); border: 2px solid #fff; border-radius: 50%; box-shadow: 0 0 0 5px #fff4; }
	.poc-watermark, .poc-placeholder { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); margin: 0; padding: 8px 12px; background: #090b0fcc; font-size: 15px; }
	.poc-countdown { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; background: #05060977; color: white; font-size: clamp(100px, 28vw, 360px); font-weight: 600; }
	.poc-status { display: grid; grid-template-columns: repeat(auto-fit, minmax(165px, 1fr)); gap: 12px; padding-top: 14px; font-size: 12px; }
	.poc-status div { display: grid; gap: 3px; }
	.poc-status strong { color: #8d96a4; font-size: 10px; text-transform: uppercase; letter-spacing: .06em; }
	.poc-message { min-height: 1.4em; }
	@media (max-width: 700px) { .poc-toolbar { align-items: flex-start; flex-direction: column; } .poc-stage { min-height: 260px; height: 56vh; } }
</style>
