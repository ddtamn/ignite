<script lang="ts">
	import { Badge, Button, Dialog, type BadgeVariant } from 'kumo-svelte';
	import { onMount } from 'svelte';
	import CameraPreview from '#lib/components/CameraPreview.svelte';
	import ThemeStage from '#lib/components/ThemeStage.svelte';
	import type { DisplayZoneSnapshot } from '#lib/comms/protocol.js';
	import type { ActivationMode } from '#lib/domain/types.js';
	import { getOperatorRuntime } from '#lib/operator/context.js';
	import { DEMO_SCENARIO_OPTIONS } from '#lib/operator/runtime.svelte.js';

	const runtime = getOperatorRuntime();

	onMount(() => {
		runtime.setCameraPreviewWanted(true);
		return () => runtime.setCameraPreviewWanted(false);
	});

	type DialogAction = {
		title: string;
		description: string;
		label: string;
		danger?: boolean;
		requireDemoConfirm?: boolean;
		run: () => void;
	};

	let dialogOpen = $state(false);
	let pendingAction = $state<DialogAction | null>(null);
	let demoConfirmChecked = $state(false);

	const ceremonyState = $derived(runtime.ceremonyState);
	const stateName = $derived(ceremonyState.name);
	const activeStates = ['ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN', 'LAUNCHING', 'REVEALED', 'RESETTING'];
	const providerRunning = $derived(runtime.providerStatus.state === 'running');
	const isReady = $derived(stateName === 'READY');
	const canArm = $derived(
		stateName === 'READY' &&
			runtime.activeEvent !== null &&
			runtime.calibration !== null &&
			!runtime.readiness.some((item) => item.blocking && item.status === 'fail') &&
			(ceremonyState.mode === 'manual' || providerRunning)
	);
	const canStartCountdown = $derived(ceremonyState.mode === 'manual' && stateName === 'ARMED');
	const canTriggerLaunch = $derived(
		stateName === 'COUNTDOWN' ||
			(ceremonyState.mode === 'manual' && stateName === 'ARMED')
	);
	const canCancel = $derived(stateName === 'COUNTDOWN');
	const canReset = $derived(
		['REVEALED', 'ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN'].includes(stateName) ||
		Boolean(runtime.displayStatus?.recoveryWarning)
	);
	const canEmergency = $derived(
		['ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN', 'LAUNCHING', 'REVEALED', 'RESETTING'].includes(
			stateName
		)
	);
	const canChangeMode = $derived(isReady);

	const stateExplanation = $derived.by(() => {
		switch (stateName) {
			case 'IDLE':
			case 'PREPARING':
				return 'Menyiapkan engine dan konfigurasi event.';
			case 'READY':
				if (canArm) return 'Siap di-arm. Pastikan display sudah terbuka dan fokus.';
				return ceremonyState.mode === 'manual'
					? 'Mode Manual siap di-arm.'
					: 'Start kamera atau Demo Mode dulu, lalu arm.';
			case 'ARMED':
				return ceremonyState.mode === 'manual'
					? 'Mode Manual siap. Trigger launch atau mulai countdown.'
					: 'Menunggu hand tracking aktif.';
			case 'TRACKING':
				return 'Tunjukkan telapak tangan terbuka di setiap zone.';
			case 'HOLDING':
				return 'Tahan posisi telapak tangan sampai hold selesai.';
			case 'COUNTDOWN':
				return 'Countdown berjalan. Tekan Cancel Countdown untuk membatalkan sebelum launch.';
			case 'LAUNCHING':
				return 'Launch berjalan. Tombol launch berikutnya diabaikan.';
			case 'REVEALED':
				return 'Reveal tampil di display. Tekan Reset Ceremony untuk kembali ke READY.';
			case 'RESETTING':
				return 'Transisi reset ke standby.';
			case 'ERROR':
				return ceremonyState.error?.message ?? 'Terjadi error. Periksa Diagnostics.';
			default:
				return '';
		}
	});

	const armDisabledReason = $derived.by(() => {
		if (stateName !== 'READY') return 'Hanya dapat dilakukan saat READY.';
		if (!runtime.activeEvent) return 'Event belum siap.';
		if (
			runtime.activeEvent.launch.mediaKind === 'video' &&
			runtime.activeEvent.launch.mediaAssetId &&
			(!runtime.displayConnected || runtime.displayStatus?.videoReadiness !== 'ready')
		) return 'Video Reveal belum siap. Perbaiki atau hapus video sebelum Arm.';
		if (runtime.calibration && runtime.activeEvent && runtime.calibration.zones.length !== runtime.activeEvent.ceremony.zoneCount) {
			return 'Jumlah zone kalibrasi tidak cocok dengan event.';
		}
		if (ceremonyState.mode !== 'manual' && !providerRunning) return 'Start kamera atau Demo Mode dulu.';
		return '';
	});

	const cameraPanelLabel = $derived(
		runtime.providerMode === 'demo'
			? 'DEMO SIMULASI'
			: runtime.providerMode === 'live'
				? 'LIVE CAMERA'
				: 'BELUM AKTIF'
	);

	const previewZones = $derived.by<DisplayZoneSnapshot[]>(() => {
		const zones = runtime.lastPipeline?.zones;
		if (zones) {
			return zones.map((zone) => ({
				id: zone.id,
				x: zone.x,
				y: zone.y,
				radius: zone.radius,
				occupied: zone.occupied,
				...(zone.handPosition ? { handPos: { x: zone.handPosition.x, y: zone.handPosition.y } } : {}),
				...(zone.handId ? { boundHandTrackId: zone.handId } : {})
			}));
		}
		return (runtime.calibration?.zones ?? []).map((zone) => ({
			id: zone.id,
			x: zone.x,
			y: zone.y,
			radius: zone.radius,
			occupied: false
		}));
	});

	const zoneRows = $derived.by(() => {
		const zones = runtime.lastPipeline?.zones;
		if (zones) {
			return zones.map((zone) => ({
				id: zone.id,
				status: zone.status,
				occupied: zone.occupied,
				inGrace: zone.inGrace,
				handId: zone.handId
			}));
		}
		return (runtime.calibration?.zones ?? []).map((zone) => ({
			id: zone.id,
			status: 'empty' as const,
			occupied: false,
			inGrace: false,
			handId: undefined
		}));
	});

	const openHands = $derived(runtime.lastPipeline?.hands.filter((hand) => hand.openPalm).length ?? 0);
	const detectedHands = $derived(runtime.lastPipeline?.hands.length ?? 0);
	const holdProgress = $derived(runtime.lastPipeline?.hold.progress ?? ceremonyState.holdProgress);
	const holdComplete = $derived(ceremonyState.holdComplete);

	const holdStateLabel = $derived.by(() => {
		if (holdComplete) return 'Hold selesai';
		if (runtime.lastActivation === 'grace') return 'Grace, hold dijeda';
		if (runtime.lastActivation === 'valid') return 'Mengisi hold';
		return 'Menunggu semua zone valid';
	});

	const sceneLabel = $derived.by(() => {
		if (stateName === 'READY' || stateName === 'IDLE' || stateName === 'RESETTING' || stateName === 'ERROR')
			return 'Standby';
		if (stateName === 'ARMED') return 'Ready';
		if (stateName === 'TRACKING') return 'Hand Detection';
		if (stateName === 'HOLDING' || stateName === 'COUNTDOWN') return 'Synchronized Activation';
		if (stateName === 'LAUNCHING') return 'Launch Sequence';
		if (stateName === 'REVEALED') return 'Reveal';
		return 'Standby';
	});

	function stateVariantFor(name: string): BadgeVariant {
		if (name === 'ERROR') return 'error';
		if (name === 'LAUNCHING' || name === 'REVEALED') return 'success';
		if (name === 'HOLDING' || name === 'COUNTDOWN') return 'warning';
		if (name === 'READY' || name === 'ARMED' || name === 'TRACKING') return 'info';
		return 'neutral';
	}

	const modeOptions: { value: ActivationMode; label: string }[] = [
		{ value: 'automatic', label: 'Automatic' },
		{ value: 'assisted', label: 'Assisted' },
		{ value: 'manual', label: 'Manual' }
	];

	const readinessOkCount = $derived(runtime.readiness.filter((item) => item.status === 'ok').length);
	const readinessFailCount = $derived(runtime.readiness.filter((item) => item.status === 'fail').length);

	function getDialogOpen(): boolean {
		return dialogOpen;
	}

	function setDialogOpen(value: boolean): void {
		dialogOpen = value;
		if (!value) {
			pendingAction = null;
			demoConfirmChecked = false;
		}
	}

	function openDialog(action: DialogAction): void {
		demoConfirmChecked = false;
		pendingAction = action;
		setDialogOpen(true);
	}

	function runPending(): void {
		const action = pendingAction;
		if (!action) return;
		if (action.requireDemoConfirm && !demoConfirmChecked) return;
		setDialogOpen(false);
		action.run();
	}

	function requestArm(): void {
		runtime.arm();
	}

	function requestStartCountdown(): void {
		openDialog({
			title: 'Start countdown?',
			description: 'Countdown manual akan berjalan lalu launch otomatis bila tidak dibatalkan.',
			label: 'Start Countdown',
			run: () => runtime.startCountdown()
		});
	}

	function requestTriggerLaunch(): void {
		openDialog({
			title: 'Trigger launch sekarang?',
			description: `Launch untuk "${runtime.activeEvent?.name ?? 'event aktif'}" akan dimulai dan tidak dapat dibatalkan kecuali dengan Emergency Stop.`,
			label: 'Trigger Launch',
			danger: true,
			run: () => runtime.triggerLaunch()
		});
	}

	function requestReset(): void {
		if (stateName === 'REVEALED') {
			runtime.resetCeremony();
			return;
		}
		if (stateName === 'READY' && runtime.displayStatus?.recoveryWarning) {
			openDialog({
				title: 'Confirm recovery review?',
				description: `${runtime.displayStatus.recoveryWarning} Setelah meninjau state Display, reset ini mengakui recovery dan mengizinkan Arm berikutnya.`,
				label: 'Acknowledge and Reset',
				danger: true,
				run: () => runtime.resetCeremony()
			});
			return;
		}
		openDialog({
			title: 'Reset ceremony?',
			description: 'Seremoni aktif akan dihentikan dan kembali ke READY.',
			label: 'Reset Ceremony',
			run: () => runtime.resetCeremony()
		});
	}

	function requestMode(mode: ActivationMode): void {
		if (mode === ceremonyState.mode) return;
		openDialog({
			title: `Ganti mode ke ${modeOptions.find((item) => item.value === mode)?.label}?`,
			description:
				mode === 'manual'
					? 'Mode Manual tidak memerlukan kamera. Launch dijalankan lewat tombol operator.'
					: 'Mode hanya dapat diubah saat READY. Perubahan ini langsung dipakai oleh engine.',
			label: 'Ganti Mode',
			run: () => runtime.setMode(mode)
		});
	}

	function requestDemo(): void {
		openDialog({
			title: 'Aktifkan Demo Mode?',
			description:
				'Demo Mode menghentikan kamera Live dan memakai frame sintetis. Hasilnya bukan validasi kamera nyata dan tidak disimpan ke event.',
			label: 'Aktifkan Demo',
			requireDemoConfirm: true,
			run: () => void runtime.startDemo()
		});
	}

	function switchToManual(): void {
		if (stateName === 'READY') runtime.setMode('manual');
	}
</script>

<svelte:head>
	<title>Control Room | Ignite</title>
</svelte:head>

<div class="space-y-3">
	<div class="flex flex-wrap items-baseline justify-between gap-2">
		<div>
			<h1 class="text-lg font-semibold tracking-tight">Control Room</h1>
			<p class="text-xs text-neutral-600">
				Pusat operasional: kamera, preview display, status aktivasi, dan kendali seremoni.
			</p>
		</div>
		<p class="text-xs text-neutral-600" aria-live="polite">{stateExplanation}</p>
	</div>

	<div class="grid gap-3 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1.05fr)_minmax(310px,0.9fr)]">
		<section class="flex min-w-0 flex-col border border-neutral-200 bg-white p-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-sm font-semibold">Live Camera</h2>
				<Badge
					variant={runtime.providerMode === 'demo'
						? 'warning'
						: runtime.providerMode === 'live'
							? 'success'
							: 'neutral'}
					data-testid="camera-mode-badge"
				>
					{cameraPanelLabel}
				</Badge>
			</div>
			<div class="relative mt-2 aspect-video overflow-hidden rounded-md border border-neutral-800 bg-neutral-950">
				<CameraPreview label="Preview kamera live dengan overlay tracking" />
				{#if runtime.providerMode === 'none'}
					<div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-neutral-950/80 px-4 text-center text-xs text-neutral-100">
						Preview belum aktif. Tekan Start Camera untuk kamera nyata, atau Demo Mode untuk data sintetis.
					</div>
				{/if}
				{#if runtime.providerMode === 'demo'}
					<div class="pointer-events-none absolute left-2 top-2 rounded bg-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-950">
						DEMO MODE, data sintetis
					</div>
				{/if}
			</div>

			{#if runtime.cameraError}
				<div class="mt-2 rounded border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-900" role="alert" data-testid="camera-error">
					<p class="font-medium">Kamera gagal</p>
					<p class="mt-0.5">{runtime.cameraError}</p>
					<div class="mt-1.5 flex flex-wrap gap-1.5">
						<Button size="sm" variant="secondary" onclick={() => void runtime.startLive()}>Coba Lagi</Button>
						{#if stateName === 'READY'}
							<Button size="sm" variant="secondary" onclick={switchToManual}>Gunakan Manual Mode</Button>
						{/if}
					</div>
				</div>
			{/if}

			{#if runtime.providerMode === 'demo'}
				<div class="mt-2 flex flex-wrap items-center gap-2 rounded border border-amber-200 bg-amber-50/70 px-2.5 py-2">
					<label class="text-xs font-medium text-neutral-800">
						Skenario
						<select
							class="ml-1 h-7 rounded border border-neutral-300 bg-white px-1.5 text-xs"
							value={runtime.demoScenarioId}
							data-testid="control-demo-scenario"
							onchange={(event) =>
								runtime.setDemoScenario((event.currentTarget as HTMLSelectElement).value as never)}
						>
							{#each DEMO_SCENARIO_OPTIONS as option (option.id)}
								<option value={option.id}>{option.label}</option>
							{/each}
						</select>
					</label>
					<Button size="sm" variant="secondary" data-testid="control-simulate-loss" onclick={() => runtime.simulateTrackingLoss()}>
						Simulasi loss 800 ms
					</Button>
				</div>
			{/if}

			<div class="mt-2 flex flex-wrap items-center gap-1.5">
				<Button
					size="base"
					class="h-8 text-[13px]"
					variant="primary"
					disabled={runtime.startingProvider || runtime.providerMode !== 'none' || !isReady}
					data-testid="control-start-camera"
					onclick={() => void runtime.startLive()}
				>
					{runtime.startingProvider && runtime.providerMode === 'live' ? 'Memulai kamera...' : 'Start Camera'}
				</Button>
				<Button
					size="base"
					class="h-8 text-[13px]"
					variant="secondary"
					disabled={runtime.startingProvider || runtime.providerMode === 'demo' || !isReady}
					data-testid="control-demo-button"
					onclick={requestDemo}
				>
					Demo Mode
				</Button>
				<Button
					size="base"
					class="h-8 text-[13px]"
					variant="outline"
					disabled={runtime.providerMode === 'none' || !isReady}
					data-testid="control-stop-camera"
					onclick={() => void runtime.stopProvider()}
				>
					Stop
				</Button>
				{#if !isReady && runtime.providerMode !== 'none'}
					<span class="text-[11px] text-neutral-600">Disarm dulu untuk stop atau ganti kamera.</span>
				{/if}
			</div>
		</section>

		<section class="flex min-w-0 flex-col border border-neutral-200 bg-white p-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-sm font-semibold">Live Ceremony Preview</h2>
				<span class="text-[11px] font-medium text-neutral-600" data-testid="preview-scene">{sceneLabel}</span>
			</div>
			<div class="mt-2 aspect-video overflow-hidden rounded-md border border-neutral-800 bg-neutral-950">
				<ThemeStage
					event={runtime.activeEvent}
					state={stateName}
					zones={previewZones}
					holdProgress={holdProgress}
					holdComplete={holdComplete}
					awaitingOperatorConfirm={false}
					countdownRemainingMs={ceremonyState.countdownRemainingMs}
					launchId={ceremonyState.launchId}
					quality="low"
					preview={true}
				/>
			</div>
			<div class="mt-2 flex items-center justify-between gap-2 text-[11px] text-neutral-600">
				<span>Render low, tanpa audio. Output publik ada di window display.</span>
				<Button size="sm" variant="secondary" onclick={() => runtime.openDisplay()}>Open Display</Button>
			</div>
		</section>

		<section class="flex min-w-0 flex-col border border-neutral-200 bg-white p-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-sm font-semibold">Kendali Seremoni</h2>
				<Badge variant={stateVariantFor(stateName)} data-testid="control-state">{stateName}</Badge>
			</div>

			<div class="mt-2 grid grid-cols-2 gap-1.5">
				<Button
					size="base"
					class="h-9 text-[13px]"
					variant="primary"
					disabled={!canArm}
					data-testid="arm-button"
					onclick={requestArm}
				>
					Arm Ceremony
				</Button>
				<Button
					size="base"
					class="h-9 text-[13px]"
					variant="secondary"
					disabled={!['ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN'].includes(stateName)}
					data-testid="disarm-button"
					onclick={() => runtime.disarm()}
				>
					Disarm
				</Button>
				<Button
					size="base"
					class="h-9 text-[13px]"
					variant="secondary"
					disabled={!canStartCountdown}
					data-testid="countdown-button"
					onclick={requestStartCountdown}
				>
					Start Countdown
				</Button>
				<Button
					size="base"
					class="h-9 text-[13px]"
					variant={canTriggerLaunch ? 'primary' : 'secondary'}
					disabled={!canTriggerLaunch}
					data-testid="launch-button"
					onclick={requestTriggerLaunch}
				>
					{stateName === 'COUNTDOWN'
						? 'Trigger Launch'
						: ceremonyState.mode === 'manual'
							? 'Manual Launch'
							: 'Trigger Launch'}
				</Button>
				<Button
					size="base"
					class="h-9 text-[13px]"
					variant="secondary"
					disabled={!canCancel}
					data-testid="cancel-button"
					onclick={() => runtime.cancelCountdown()}
				>
					Cancel Countdown
				</Button>
				<Button
					size="base"
					class="h-9 text-[13px]"
					variant="secondary"
					disabled={!canReset}
					data-testid="reset-button"
					onclick={requestReset}
				>
					Reset Ceremony
				</Button>
			</div>

			<Button
				size="base"
				class="mt-2 h-10 w-full bg-red-700! text-white! ring-red-800! hover:bg-red-800! disabled:opacity-40"
				variant="destructive"
				disabled={!canEmergency}
				data-testid="emergency-button"
				onclick={() => runtime.emergencyStop()}
			>
				Emergency Stop
			</Button>

			<div class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-neutral-200 pt-2">
				<span class="text-xs font-medium text-neutral-700">Mode</span>
				{#each modeOptions as option (option.value)}
					<label class="flex items-center gap-1.5 text-xs {canChangeMode ? 'text-neutral-800' : 'text-neutral-500'}">
						<input
							type="radio"
							name="activation-mode"
							value={option.value}
							checked={ceremonyState.mode === option.value}
							disabled={!canChangeMode}
							data-testid={`mode-${option.value}`}
							onchange={() => requestMode(option.value)}
						/>
						{option.label}
					</label>
				{/each}
			</div>
			{#if !canChangeMode}
				<p class="mt-1 text-[11px] text-neutral-600">Disarm dulu untuk mengganti mode.</p>
			{/if}
			{#if armDisabledReason}
				<p class="mt-1 text-[11px] text-neutral-600" data-testid="arm-disabled-reason">{armDisabledReason}</p>
			{/if}
		</section>
	</div>

	<div class="grid gap-3 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1.05fr)_minmax(310px,0.9fr)]">
		<section class="border border-neutral-200 bg-white p-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-sm font-semibold">Activation Zones & Hold</h2>
				<span class="tabular text-[11px] text-neutral-600" data-testid="hold-state">{holdStateLabel}</span>
			</div>
			<div class="mt-2 space-y-1.5">
				{#each zoneRows as zone (zone.id)}
					<div class="flex items-center justify-between gap-2 border-b border-neutral-100 pb-1.5 text-xs" data-testid={`control-zone-${zone.id}`}>
						<span class="font-medium">{zone.id}</span>
						<span class="flex items-center gap-2">
							<span class="text-neutral-600">Hand: {zone.handId ?? '-'}</span>
							<span
								class="font-semibold {zone.occupied
									? 'text-emerald-700'
									: zone.inGrace
										? 'text-amber-700'
										: 'text-neutral-600'}"
							>
								{zone.occupied ? 'Terisi' : zone.inGrace ? 'Grace' : 'Kosong'}
							</span>
						</span>
					</div>
				{/each}
			</div>
			<div class="mt-2">
				<div class="flex items-baseline justify-between text-xs">
					<span class="font-medium">Hold progress</span>
					<span class="tabular text-neutral-600" data-testid="control-hold-value">
						{holdStateLabel}, {(holdProgress * 100).toFixed(0)}%
					</span>
				</div>
				<div
					class="mt-1 h-2 w-full overflow-hidden rounded-sm bg-neutral-200"
					role="progressbar"
					aria-label="Hold progress"
					aria-valuemin="0"
					aria-valuemax="100"
					aria-valuenow={Math.round(holdProgress * 100)}
					data-testid="control-hold-progress"
					data-value={holdProgress}
				>
					<div
						class="h-full {holdComplete ? 'bg-emerald-600' : runtime.lastActivation === 'grace' ? 'bg-amber-500' : 'bg-neutral-900'}"
						style:width="{Math.min(100, Math.max(0, holdProgress * 100))}%"
					></div>
				</div>
				<p class="mt-1 text-[11px] text-neutral-600">
					{Math.round(ceremonyState.holdAccumulatedMs)} ms dari {runtime.activeEvent?.ceremony.holdDurationMs ?? 0} ms.
					Hold hanya naik saat semua zone valid.
				</p>
			</div>
		</section>

		<section class="border border-neutral-200 bg-white p-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-sm font-semibold">Tracking</h2>
				<Badge
					variant={runtime.providerStatus.state === 'error'
						? 'error'
						: providerRunning
							? 'success'
							: 'neutral'}
					data-testid="control-provider-state"
				>
					{runtime.providerStatus.state}
				</Badge>
			</div>
			<dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
				<div class="flex justify-between gap-2 border-b border-neutral-100 pb-1">
					<dt class="text-neutral-600">Delegate</dt>
					<dd class="font-semibold" data-testid="control-delegate">{runtime.providerStatus.delegate}</dd>
				</div>
				<div class="flex justify-between gap-2 border-b border-neutral-100 pb-1">
					<dt class="text-neutral-600">Inference FPS</dt>
					<dd class="tabular font-semibold" data-testid="control-fps">{runtime.providerStatus.inferenceFps.toFixed(1)}</dd>
				</div>
				<div class="flex justify-between gap-2 border-b border-neutral-100 pb-1">
					<dt class="text-neutral-600">Tangan / open palm</dt>
					<dd class="tabular font-semibold">{detectedHands} / {openHands}</dd>
				</div>
				<div class="flex justify-between gap-2 border-b border-neutral-100 pb-1">
					<dt class="text-neutral-600">Latency avg / p95</dt>
					<dd class="tabular font-semibold">
						{runtime.providerStatus.avgInferenceMs.toFixed(1)} / {runtime.providerStatus.p95InferenceMs.toFixed(1)} ms
					</dd>
				</div>
				<div class="flex justify-between gap-2 border-b border-neutral-100 pb-1">
					<dt class="text-neutral-600">Drop ratio</dt>
					<dd class="tabular font-semibold">{(runtime.providerStatus.dropRatio * 100).toFixed(1)}%</dd>
				</div>
				<div class="flex justify-between gap-2 border-b border-neutral-100 pb-1">
					<dt class="text-neutral-600">Resolusi kamera</dt>
					<dd class="tabular font-semibold">
						{#if runtime.providerStatus.actualWidth && runtime.providerStatus.actualHeight}
							{runtime.providerStatus.actualWidth}x{runtime.providerStatus.actualHeight}
						{:else}
							-
						{/if}
					</dd>
				</div>
			</dl>
			{#if runtime.providerMode === 'demo'}
				<p class="mt-2 text-[11px] font-medium text-amber-800">DEMO MODE ACTIVE: data sintetis, bukan validasi kamera nyata.</p>
			{:else if !providerRunning && ceremonyState.mode !== 'manual'}
				<p class="mt-2 text-[11px] text-neutral-600">Tracking belum berjalan. Start kamera untuk mode non-manual.</p>
			{/if}
		</section>

		<section class="border border-neutral-200 bg-white p-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-sm font-semibold">Status Sistem</h2>
				<span class="tabular text-[11px] text-neutral-600" data-testid="readiness-summary">
					{readinessOkCount}/{runtime.readiness.length} siap
					{#if readinessFailCount > 0}
						, {readinessFailCount} gagal
					{/if}
				</span>
			</div>
			{#if runtime.readiness.length === 0}
				<p class="mt-2 text-xs text-neutral-600">Memeriksa kesiapan sistem...</p>
			{:else}
				<ul class="mt-2 space-y-1 text-xs">
					{#each runtime.readiness as item (item.id)}
						<li data-testid={`readiness-${item.id}`} data-status={item.status}>
							<div class="flex items-start justify-between gap-2">
								<span class="font-medium text-neutral-800">{item.label}</span>
								<span
									class="shrink-0 font-semibold {item.status === 'ok'
										? 'text-emerald-700'
										: item.status === 'warn'
											? 'text-amber-700'
											: 'text-red-700'}"
								>
									{item.status === 'ok' ? 'Siap' : item.status === 'warn' ? 'Perhatian' : 'Gagal'}
								</span>
							</div>
							{#if item.status !== 'ok' || item.id === 'event'}
								<p class="text-[11px] leading-snug text-neutral-600">{item.detail}</p>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	</div>
</div>

<Dialog
	bind:open={getDialogOpen, setDialogOpen}
	title={pendingAction?.title ?? 'Konfirmasi'}
	description={pendingAction?.description ?? ''}
>
	{#if pendingAction?.requireDemoConfirm}
		<label class="flex items-start gap-2 text-sm text-neutral-800">
			<input
				type="checkbox"
				class="mt-0.5"
				data-testid="demo-confirm-checkbox"
				bind:checked={demoConfirmChecked}
			/>
			Saya paham ini bukan kamera nyata.
		</label>
	{/if}
	<div class="mt-4 flex justify-end gap-2">
		<Button
			size="base"
			variant="secondary"
			data-testid="dialog-cancel"
			onclick={() => {
				setDialogOpen(false);
			}}
		>
			Batal
		</Button>
		<Button
			size="base"
			variant={pendingAction?.danger ? 'destructive' : 'primary'}
			disabled={Boolean(pendingAction?.requireDemoConfirm && !demoConfirmChecked)}
			data-testid="dialog-confirm"
			onclick={runPending}
		>
			{pendingAction?.label ?? 'Konfirmasi'}
		</Button>
	</div>
</Dialog>
