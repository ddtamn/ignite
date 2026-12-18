<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { createId } from '#lib/domain/ids.js';
	import { downloadTextFile } from '#lib/tracking/diagnostic-report.js';
	import {
		isRuntimePocMessage,
		RUNTIME_POC_CHANNEL,
		RUNTIME_POC_VERSION,
		type RuntimePocCommand,
		type RuntimePocDiagnosticsSummary,
		type RuntimePocMessage
	} from '#lib/runtime-poc/protocol.js';

	const clientId = createId('runtime-poc-operator');
	let channel: BroadcastChannel | null = null;
	let seq = 0;
	let requestId: string | null = null;
	let lastSeenAt = 0;
	let status = $state<RuntimePocDiagnosticsSummary | null>(null);
	let connected = $state(false);
	let resultMessage = $state('Buka halaman Display PoC pada window/monitor yang akan diuji.');
	let receivedStatusCount = $state(0);
	let lastDisplayId = $state<string | null>(null);
	let ownsOperatorLock = $state(false);
	let releaseOperatorLock: (() => void) | null = null;
	let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	const pendingCommands = new SvelteMap<number, {
		message: Extract<RuntimePocMessage, { type: 'command' }>;
		attempts: number;
		timer: ReturnType<typeof setTimeout> | null;
	}>();

	function post(message: RuntimePocMessage): void {
		try {
			channel?.postMessage(message);
		} catch {
			resultMessage = 'BroadcastChannel tidak tersedia pada origin ini.';
		}
	}

	function sendCommand(command: RuntimePocCommand): void {
		if (!ownsOperatorLock) {
			resultMessage = 'Operator POC lain memiliki single-controller lock; command tidak dikirim.';
			return;
		}
		if (!connected) {
			resultMessage = 'Display belum terhubung; command tidak dikirim.';
			return;
		}
		seq += 1;
		const message = { v: RUNTIME_POC_VERSION, from: 'operator', type: 'command', clientId, seq, command } as const;
		pendingCommands.set(seq, { message, attempts: 0, timer: null });
		transmitCommand(seq);
		resultMessage = `Command ${command} dikirim, menunggu ACK…`;
	}

	function transmitCommand(commandSeq: number): void {
		const pending = pendingCommands.get(commandSeq);
		if (!pending) return;
		if (pending.attempts >= 5) {
			pendingCommands.delete(commandSeq);
			resultMessage = `Tidak ada ACK untuk command seq ${commandSeq}; status belum terkonfirmasi.`;
			return;
		}
		pending.attempts += 1;
		post(pending.message);
		pending.timer = setTimeout(() => transmitCommand(commandSeq), 350);
	}

	function requestDiagnosticExport(): void {
		if (!ownsOperatorLock) {
			resultMessage = 'Operator POC lain memiliki single-controller lock.';
			return;
		}
		if (!connected) {
			resultMessage = 'Display belum terhubung; recorder tidak dapat diminta.';
			return;
		}
		requestId = createId('runtime-poc-diagnostic-request');
		post({ v: RUNTIME_POC_VERSION, from: 'operator', type: 'diagnostics-request', clientId, requestId });
		resultMessage = 'Meminta recorder metrik dari Display…';
	}

	function downloadDiagnostics(message: Extract<RuntimePocMessage, { type: 'diagnostics-result' }>): void {
		if (message.clientId !== clientId || message.requestId !== requestId) return;
		const report = {
			reportVersion: 'weblwk-ils.runtime-poc-export.v1',
			generatedAt: message.generatedAt,
			displayId: message.displayId,
			diagnostics: message.diagnostics,
			cameraFramesIncluded: false,
			handLandmarksIncluded: false,
			handPositionsIncluded: false
		};
		downloadTextFile(
			`ignite-runtime-poc-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
			JSON.stringify(report, null, 2),
			'application/json'
		);
		resultMessage = 'Recorder PoC diunduh. Isinya timestamp dan counter tanpa frame/landmark/posisi tangan.';
		requestId = null;
	}

	function onMessage(event: MessageEvent<unknown>): void {
		if (!isRuntimePocMessage(event.data) || event.data.from !== 'display') return;
		const message = event.data;
		lastSeenAt = performance.now();
		connected = true;
		lastDisplayId = message.displayId;
		if (message.type === 'status') {
			status = message.status;
			receivedStatusCount += 1;
		} else if (message.type === 'command-ack') {
			if (message.clientId !== clientId) return;
			const pending = pendingCommands.get(message.seq);
			if (pending?.timer) clearTimeout(pending.timer);
			pendingCommands.delete(message.seq);
			resultMessage = `ACK ${message.seq}: ${message.command} ${message.accepted ? 'diterima' : 'ditolak'}; state ${message.state}${message.detail ? `; ${message.detail}` : ''}`;
		} else if (message.type === 'diagnostics-result') {
			downloadDiagnostics(message);
		}
	}

	onMount(() => {
		let mounted = true;
		if (!navigator.locks?.request) {
			resultMessage = 'Browser ini tidak menyediakan Web Locks; POC operator tidak dibuka agar command controller tetap tunggal.';
			return () => {};
		}
		void navigator.locks
			.request('weblwk-ils-runtime-poc-operator', { ifAvailable: true }, async (lock) => {
				if (!lock) {
					resultMessage = 'Operator PoC lain sudah menjadi pemilik tunggal command controller.';
					return;
				}
				if (!mounted) return;
				ownsOperatorLock = true;
				resultMessage = 'Single Operator command lock didapat.';
				channel = new BroadcastChannel(RUNTIME_POC_CHANNEL);
				channel.addEventListener('message', onMessage);
				heartbeatTimer = setInterval(() => {
					connected = lastSeenAt > 0 && performance.now() - lastSeenAt <= 3000;
				}, 500);
				await new Promise<void>((resolve) => { releaseOperatorLock = resolve; });
			})
			.catch(() => { resultMessage = 'Gagal mengambil single Operator lock.'; });
		return () => {
			mounted = false;
			if (heartbeatTimer) clearInterval(heartbeatTimer);
			for (const pending of pendingCommands.values()) if (pending.timer) clearTimeout(pending.timer);
			pendingCommands.clear();
			channel?.removeEventListener('message', onMessage);
			channel?.close();
			channel = null;
			ownsOperatorLock = false;
			releaseOperatorLock?.();
			releaseOperatorLock = null;
		};
	});
</script>

	<svelte:head><title>Ignite | Runtime PoC Operator</title></svelte:head>

<main class="runtime-poc-operator">
	<header>
		<h1>Operator Runtime PoC</h1>
		<p>Kontrol jarak jauh untuk eksperimen Display-owned. Tidak mengubah ceremony state production.</p>
		<p>{ownsOperatorLock ? 'Single Operator controller aktif.' : 'Single Operator controller tidak aktif.'}</p>
		<p class={{ connected }}>{connected ? `Display terhubung${lastDisplayId ? ` (${lastDisplayId})` : ''}` : 'Display belum terhubung'}</p>
	</header>

	<section aria-label="Runtime commands">
		<h2>Provider</h2>
		<div class="buttons">
			<button type="button" onclick={() => sendCommand('start-live')}>Start Live pada Display</button>
			<button type="button" onclick={() => sendCommand('start-demo')}>Start Demo</button>
			<button type="button" onclick={() => sendCommand('stop-provider')}>Stop Provider</button>
		</div>
	</section>

	<section aria-label="Ceremony commands">
		<h2>Ceremony controls</h2>
		<div class="buttons">
			<button type="button" onclick={() => sendCommand('arm')}>Arm</button>
			<button type="button" onclick={() => sendCommand('disarm')}>Disarm</button>
			<button type="button" onclick={() => sendCommand('cancel-countdown')}>Cancel countdown</button>
			<button type="button" onclick={() => sendCommand('reset')}>Reset</button>
			<button class="danger" type="button" onclick={() => sendCommand('emergency-stop')}>Emergency Stop</button>
		</div>
	</section>

	<section>
		<h2>Diagnostics</h2>
		<div class="buttons">
			<button type="button" onclick={requestDiagnosticExport}>Export Display recorder (.json)</button>
		</div>
		<dl>
			<div><dt>State</dt><dd>{status?.ceremonyState ?? '—'}</dd></div>
			<div><dt>Single display owner</dt><dd>{status?.runtimeOwner ? 'aktif' : 'tidak terverifikasi'}</dd></div>
			<div><dt>Mode / provider</dt><dd>{status?.providerMode ?? '—'} / {status?.providerState ?? '—'}</dd></div>
			<div><dt>Activation / zones</dt><dd>{status?.activation ?? '—'} / {status?.validZones ?? 0}/{status?.requiredZones ?? 0}</dd></div>
			<div><dt>Hold</dt><dd>{Math.round((status?.holdProgress ?? 0) * 100)}%</dd></div>
			<div><dt>Track / stream</dt><dd>{status?.cameraTrackState ?? '—'} / {status?.cameraStreamActive ? 'active' : 'inactive'}</dd></div>
			<div><dt>Video frame advances</dt><dd>{status?.videoFrameAdvances ?? 0}</dd></div>
			<div><dt>Capture / inference FPS</dt><dd>{status ? `${status.captureFps.toFixed(1)} / ${status.inferenceFps.toFixed(1)}` : '—'}</dd></div>
			<div><dt>Worker post / received / result</dt><dd>{status ? `${status.workerFramesPosted} / ${status.workerFramesReceived} / ${status.workerResults}` : '—'}</dd></div>
			<div><dt>Stale worker frame / result</dt><dd>{status ? `${status.staleWorkerFrames} / ${status.staleWorkerResults}` : '—'}</dd></div>
			<div><dt>Display visibility / focus / fullscreen</dt><dd>{status ? `${status.visibility} / ${status.focused ? 'focused' : 'blurred'} / ${status.fullscreen ? 'fullscreen' : 'windowed'}` : '—'}</dd></div>
			<div><dt>Snapshot sent / received</dt><dd>{status?.snapshotSendCount ?? 0} / {receivedStatusCount}</dd></div>
			<div><dt>Display page rAF</dt><dd>{status ? `${status.renderFps} FPS / ${status.renderedFrameCount} frames` : '—'}</dd></div>
			<div><dt>Remote commands</dt><dd>{status?.remoteCommandCount ?? 0}</dd></div>
		</dl>
	</section>

	<p class="message" role="status">{resultMessage}</p>
	<p class="privacy">PoC menyimpan frame/landmark/posisi tangan: tidak. Posisi palm hanya dipakai sementara untuk marker pada Display.</p>
</main>

<style>
	:global(body:has(.runtime-poc-operator)) { margin: 0; background: #f7f8fa; color: #20252b; font-family: system-ui, sans-serif; }
	.runtime-poc-operator { width: min(980px, calc(100% - 32px)); margin: 28px auto; }
	h1 { margin: 0; font-size: 22px; }
	header p, .message, .privacy { color: #5b6470; font-size: 13px; }
	.connected { color: #177245; font-weight: 600; }
	section { margin-top: 16px; padding: 14px 0; border-top: 1px solid #d8dde3; }
	h2 { margin: 0 0 10px; font-size: 15px; }
	.buttons { display: flex; flex-wrap: wrap; gap: 8px; }
	button { min-height: 38px; padding: 0 12px; background: white; border: 1px solid #b5bdc7; border-radius: 4px; color: #20252b; cursor: pointer; }
	button:hover { background: #edf1f5; }
	button.danger { border-color: #a83232; color: #a20d0d; }
	dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px 18px; margin: 14px 0 0; font-size: 12px; }
	dl div { display: grid; gap: 3px; }
	dt { color: #6a7380; }
	dd { margin: 0; font-weight: 600; }
	.message { min-height: 20px; }
</style>
