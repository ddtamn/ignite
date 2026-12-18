<script lang="ts">
	import { Badge, Button } from 'kumo-svelte';
	import { onMount } from 'svelte';
	import { createDefaultEvent } from '#lib/domain/defaults.js';
	import type { ActivationMode, EventProfile } from '#lib/domain/types.js';
	import { getOperatorRuntime } from '#lib/operator/context.js';

	const runtime = getOperatorRuntime();

	let draft = $state<EventProfile | null>(null);
	let smoothing = $state(0.5);
	let maxHands = $state(2);
	let maxInferenceFps = $state(30);
	let dirty = $state(false);
	let saving = $state(false);
	let statusMessage = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);

	const locked = $derived(runtime.ceremonyState.name !== 'READY');
	const videoRevealSelected = $derived(
		Boolean(draft?.launch.mediaKind === 'video' && draft.launch.mediaAssetId)
	);

	onMount(() => {
		const source = runtime.activeEvent;
		if (!source) return;
		draft = structuredClone($state.snapshot(source));
		smoothing = runtime.calibration?.smoothing ?? 0.5;
		maxHands = runtime.cameraSettings.numHands;
		maxInferenceFps = runtime.cameraSettings.maxInferenceFps;
	});

	function markDirty(): void {
		dirty = true;
		statusMessage = null;
	}

	async function save(): Promise<void> {
		if (!draft) return;
		if (locked) {
			errorMessage = 'Pengaturan seremoni hanya dapat diubah saat READY.';
			return;
		}
		saving = true;
		errorMessage = null;
		statusMessage = null;
		const result = await runtime.updateEvent(draft.id, draft);
		if (!result.ok) {
			saving = false;
			errorMessage = result.error ?? 'Gagal menyimpan pengaturan seremoni.';
			return;
		}
		const camera = {
			...runtime.cameraSettings,
			numHands: Math.min(2, Math.max(1, maxHands)),
			maxInferenceFps
		};
		await runtime.updateCameraSettings(camera);
		if (runtime.calibration) {
			const calResult = await runtime.saveCalibration(
				{
					...runtime.calibration,
					smoothing,
					updatedAt: new Date().toISOString()
				},
				true
			);
			if (!calResult.ok) {
				saving = false;
				errorMessage = calResult.error ?? 'Gagal menyimpan smoothing.';
				return;
			}
		}
		saving = false;
		dirty = false;
		const saved = runtime.events.find((item) => item.id === draft?.id);
		if (saved) draft = structuredClone($state.snapshot(saved));
		statusMessage = 'Pengaturan seremoni tersimpan dan diterapkan ke engine.';
	}

	function resetDefaults(): void {
		if (locked || !draft) return;
		const defaults = createDefaultEvent().ceremony;
		draft.ceremony = { ...defaults };
		draft.audio = { enabled: true, volume: 0.8, cues: {} };
		smoothing = 0.5;
		maxHands = defaults.zoneCount > 1 ? 2 : 1;
		maxInferenceFps = 30;
		markDirty();
	}

	const modeOptions: { value: ActivationMode; label: string; detail: string }[] = [
		{ value: 'automatic', label: 'Automatic', detail: 'Hold lengkap memulai countdown; launch terjadi saat waktunya habis.' },
		{ value: 'assisted', label: 'Assisted', detail: 'Hold lengkap memulai countdown; operator dapat trigger lebih awal atau membatalkan.' },
		{ value: 'manual', label: 'Manual', detail: 'Tanpa kamera. Operator menjalankan countdown atau launch.' }
	];
</script>

<svelte:head>
	<title>Ceremony | Ignite</title>
</svelte:head>

{#if !draft}
	<div class="border border-neutral-200 bg-white p-6 text-sm text-neutral-600">Memuat pengaturan seremoni...</div>
{:else}
	<div class="space-y-3">
		<div class="flex flex-wrap items-end justify-between gap-2">
			<div>
				<h1 class="text-lg font-semibold tracking-tight">Ceremony</h1>
				<p class="text-xs text-neutral-600">
					Jumlah peserta, mode aktivasi, timing hold, countdown, launch, audio, dan parameter tracking.
				</p>
			</div>
			<div class="flex items-center gap-2">
				{#if dirty}
					<span class="text-xs text-amber-800">Perubahan belum disimpan</span>
				{:else if statusMessage}
					<span class="text-xs text-emerald-800" role="status">{statusMessage}</span>
				{/if}
				<Badge variant={locked ? 'warning' : 'success'}>{locked ? 'Terkunci di state ' + runtime.ceremonyState.name : 'READY'}</Badge>
				<Button size="base" class="h-8 text-[13px]" variant="primary" disabled={locked || saving || !dirty} data-testid="ceremony-save" onclick={save}>
					{saving ? 'Menyimpan...' : 'Simpan'}
				</Button>
			</div>
		</div>

		{#if locked}
			<div class="border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" role="status">
				Pengaturan seremoni dan kamera hanya dapat diubah saat state READY. Tekan Disarm atau selesaikan reset dulu.
			</div>
		{/if}
		{#if errorMessage}
			<div class="border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">{errorMessage}</div>
		{/if}

		<div class="grid gap-3 xl:grid-cols-3">
			<section class="border border-neutral-200 bg-white p-3">
				<h2 class="text-sm font-semibold">Aktivasi & peserta</h2>
				<div class="mt-2 space-y-2.5 text-xs">
					<label class="block font-medium text-neutral-700">
						Jumlah peserta (zone)
						<select
							class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
							disabled={locked}
							bind:value={draft.ceremony.zoneCount}
							data-testid="ceremony-zone-count"
							onchange={markDirty}
						>
							<option value={1}>1 peserta</option>
							<option value={2}>2 peserta (default)</option>
						</select>
						<span class="mt-1 block font-normal text-[11px] text-neutral-600">
							MVP mendukung 1 sampai 2 peserta. Mengubah jumlah zone mengatur ulang posisi zone ke default.
						</span>
					</label>
					<fieldset class="space-y-1.5">
						<legend class="font-medium text-neutral-700">Mode aktivasi default</legend>
						{#each modeOptions as option (option.value)}
							<label class="flex items-start gap-2 rounded-md border border-neutral-200 p-2 {locked ? 'text-neutral-500' : 'text-neutral-800'}">
								<input
									type="radio"
									name="ceremony-mode"
									value={option.value}
									disabled={locked}
									checked={draft.ceremony.activationMode === option.value}
									data-testid={`ceremony-mode-${option.value}`}
									onchange={() => {
										if (!draft) return;
										draft.ceremony.activationMode = option.value;
										markDirty();
									}}
								/>
								<span>
									<span class="block font-semibold">{option.label}</span>
									<span class="block text-[11px] font-normal text-neutral-600">{option.detail}</span>
								</span>
							</label>
						{/each}
					</fieldset>
					<div class="grid grid-cols-2 gap-2">
						<label class="block font-medium text-neutral-700">
							Hold (ms)
							<input
								type="number"
								min="500"
								max="10000"
								step="100"
								class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm tabular"
								disabled={locked}
								bind:value={draft.ceremony.holdDurationMs}
								data-testid="ceremony-hold"
								oninput={markDirty}
							/>
						</label>
						<label class="block font-medium text-neutral-700">
							Grace tracking loss (ms)
							<input
								type="number"
								min="0"
								max="1500"
								step="50"
								class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm tabular"
								disabled={locked}
								bind:value={draft.ceremony.graceMs}
								data-testid="ceremony-grace"
								oninput={markDirty}
							/>
						</label>
					</div>
				</div>
			</section>

			<section class="border border-neutral-200 bg-white p-3">
				<h2 class="text-sm font-semibold">Countdown, launch, reset</h2>
				<div class="mt-2 space-y-2.5 text-xs">
					<label class="flex items-center gap-2 font-medium text-neutral-800">
						<input
							type="checkbox"
							disabled={locked}
							bind:checked={draft.ceremony.countdownEnabled}
							data-testid="ceremony-countdown-enabled"
							onchange={markDirty}
						/>
						Countdown aktif sebelum launch
					</label>
					<label class="block font-medium text-neutral-700">
						Durasi countdown (ms)
						<input
							type="number"
							min="500"
							max="10000"
							step="100"
							class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm tabular disabled:bg-neutral-100"
							disabled={locked || !draft.ceremony.countdownEnabled}
							bind:value={draft.ceremony.countdownDurationMs}
							data-testid="ceremony-countdown-duration"
							oninput={markDirty}
						/>
					</label>
					<label class="block font-medium text-neutral-700">
						Durasi launch (ms)
						<input
							type="number"
							min="1500"
							max="15000"
							step="100"
							class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm tabular"
							disabled={locked}
							bind:value={draft.ceremony.launchDurationMs}
							data-testid="ceremony-launch-duration"
							oninput={markDirty}
						/>
					</label>
					<label class="flex items-center gap-2 font-medium text-neutral-800">
						<input
							type="checkbox"
							disabled={locked || videoRevealSelected}
							checked={draft.ceremony.autoReset && !videoRevealSelected}
							onchange={(event) => {
								const current = draft;
								if (!current) return;
								current.ceremony.autoReset = event.currentTarget.checked;
								markDirty();
							}}
							data-testid="ceremony-auto-reset"
						/>
						Auto reset setelah reveal {videoRevealSelected ? '(nonaktif saat Video Reveal)' : ''}
					</label>
					{#if videoRevealSelected}
						<p class="text-[11px] text-neutral-600">Frame terakhir video ditahan sampai operator melakukan Reset.</p>
					{/if}
					<label class="block font-medium text-neutral-700">
						Delay auto reset (ms)
						<input
							type="number"
							min="1000"
							max="60000"
							step="500"
							class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm tabular disabled:bg-neutral-100"
							disabled={locked || videoRevealSelected || !draft.ceremony.autoReset}
							bind:value={draft.ceremony.autoResetDelayMs}
							data-testid="ceremony-auto-reset-delay"
							oninput={markDirty}
						/>
					</label>
				</div>
			</section>

			<section class="border border-neutral-200 bg-white p-3">
				<h2 class="text-sm font-semibold">Audio & tracking</h2>
				<div class="mt-2 space-y-2.5 text-xs">
					<label class="flex items-center gap-2 font-medium text-neutral-800">
						<input
							type="checkbox"
							disabled={locked}
							bind:checked={draft.audio.enabled}
							data-testid="ceremony-audio-enabled"
							onchange={markDirty}
						/>
						Audio display aktif (SFX dan video)
					</label>
					<label class="block font-medium text-neutral-700">
						Volume display: <span class="tabular">{Math.round(draft.audio.volume * 100)}%</span>
						<input
							type="range"
							min="0"
							max="1"
							step="0.05"
							class="mt-1 w-full accent-neutral-900"
							disabled={locked || !draft.audio.enabled}
							bind:value={draft.audio.volume}
							data-testid="ceremony-volume"
							oninput={markDirty}
						/>
					</label>
					<p class="text-[11px] text-neutral-600">
						Volume menjadi level bersama untuk SFX dan audio video. Saat Video Reveal aktif, SFX dihentikan agar audio video menjadi satu-satunya sumber.
					</p>
					<div class="grid grid-cols-2 gap-2 border-t border-neutral-200 pt-2">
						<label class="block font-medium text-neutral-700">
							Jumlah tangan (max)
							<select
								class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
								disabled={locked}
								bind:value={maxHands}
								data-testid="ceremony-max-hands"
								onchange={markDirty}
							>
								<option value={1}>1 tangan</option>
								<option value={2}>2 tangan (default)</option>
							</select>
						</label>
						<label class="block font-medium text-neutral-700">
							Max inference FPS
							<input
								type="number"
								min="10"
								max="30"
								step="1"
								class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm tabular"
								disabled={locked}
								bind:value={maxInferenceFps}
								data-testid="ceremony-max-fps"
								oninput={markDirty}
							/>
						</label>
					</div>
					<label class="block font-medium text-neutral-700">
						Smoothing gerak tangan: <span class="tabular">{smoothing.toFixed(2)}</span>
						<input
							type="range"
							min="0"
							max="1"
							step="0.05"
							class="mt-1 w-full accent-neutral-900"
							disabled={locked}
							bind:value={smoothing}
							data-testid="ceremony-smoothing"
							oninput={markDirty}
						/>
					</label>
					<div class="border-t border-neutral-200 pt-2">
						<Button size="sm" variant="outline" disabled={locked} onclick={resetDefaults}>
							Kembalikan default pengaturan
						</Button>
					</div>
				</div>
			</section>
		</div>
		<p class="text-[11px] text-neutral-600">
			Perubahan mode di Control Room yang belum disimpan hanya berlaku untuk sesi berjalan. Menyimpan halaman ini menetapkan mode default event.
		</p>
	</div>
{/if}
