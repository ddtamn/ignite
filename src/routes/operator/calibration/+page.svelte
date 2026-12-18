<script lang="ts">
	import { Badge, Button } from 'kumo-svelte';
	import { onMount } from 'svelte';
	import CameraPreview from '#lib/components/CameraPreview.svelte';
	import RangeControl from '#lib/components/RangeControl.svelte';
	import { createDefaultCalibration } from '#lib/domain/defaults.js';
	import type { CalibrationProfile, CameraRotation, Rect } from '#lib/domain/types.js';
	import { getOperatorRuntime } from '#lib/operator/context.js';

	const runtime = getOperatorRuntime();

	const steps = [
		{ title: 'Kamera & resolusi', detail: 'Pilih perangkat, resolusi capture, dan frame rate.' },
		{ title: 'Orientasi', detail: 'Atur mirror dan rotasi agar gerak tangan sesuai arah display.' },
		{ title: 'Area interaksi', detail: 'Batasi area kamera yang dipetakan ke layar display.' },
		{ title: 'Posisi zone', detail: 'Tentukan pusat setiap activation zone pada display 16:9.' },
		{ title: 'Ukuran zone & smoothing', detail: 'Atur radius zone dan kehalusan gerak tangan.' },
		{ title: 'Uji satu tangan', detail: 'Pastikan satu telapak terbuka hanya mengisi satu zone.' },
		{ title: 'Uji dua tangan', detail: 'Pastikan dua telapak mengisi dua zone dan grace berjalan saat tangan hilang.' },
		{ title: 'Simpan & reset', detail: 'Simpan kalibrasi ke event aktif atau kembalikan ke default.' }
	];

	let step = $state(1);
	let draft = $state<CalibrationProfile | null>(null);
	let dirty = $state(false);
	let statusMessage = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);
	let applying = $state(false);

	const locked = $derived(runtime.ceremonyState.name !== 'READY');
	const providerRunning = $derived(runtime.providerStatus.state === 'running');
	const zoneStatuses = $derived(runtime.lastPipeline?.zones ?? []);
	const holdProgress = $derived(runtime.lastPipeline?.hold.progress ?? 0);

	$effect(() => {
		const source = runtime.calibration;
		if (source && !dirty && draft?.eventId !== source.eventId) {
			draft = structuredClone($state.snapshot(source));
		}
	});

	onMount(() => {
		void runtime.refreshCameraDevices();
		return () => {
			void runtime.stopCalibrationPreview();
		};
	});

	function ensureDraft(): CalibrationProfile | null {
		if (!draft) return null;
		return draft;
	}

	async function applyLive(): Promise<void> {
		const current = ensureDraft();
		if (!current || locked) return;
		applying = true;
		const result = await runtime.saveCalibration(
			{ ...current, updatedAt: new Date().toISOString() },
			false
		);
		applying = false;
		if (!result.ok) {
			errorMessage = result.error ?? 'Kalibrasi tidak dapat diterapkan.';
			return;
		}
		errorMessage = null;
	}

	async function save(): Promise<void> {
		const current = ensureDraft();
		if (!current) return;
		statusMessage = null;
		errorMessage = null;
		const result = await runtime.saveCalibration(
			{ ...current, updatedAt: new Date().toISOString() },
			true
		);
		if (!result.ok) {
			errorMessage = result.error ?? 'Gagal menyimpan kalibrasi.';
			return;
		}
		dirty = false;
		const stored = runtime.calibration;
		if (stored) draft = structuredClone($state.snapshot(stored));
		statusMessage = 'Kalibrasi disimpan ke event aktif.';
	}

	async function resetDefaults(): Promise<void> {
		const event = runtime.activeEvent;
		if (!event) return;
		const next = createDefaultCalibration(event.id, event.ceremony.zoneCount);
		const result = await runtime.saveCalibration(next, true);
		if (!result.ok) {
			errorMessage = result.error ?? 'Gagal mereset kalibrasi.';
			return;
		}
		draft = structuredClone($state.snapshot(runtime.calibration ?? next));
		dirty = false;
		errorMessage = null;
		statusMessage = 'Kalibrasi direset ke default dan disimpan.';
	}

	function updateRect(field: keyof Rect, value: number): void {
		if (!draft) return;
		draft.interactionRect[field] = value;
		dirty = true;
		statusMessage = null;
		void applyLive();
	}

	function updateZone(index: number, field: 'x' | 'y' | 'radius', value: number): void {
		if (!draft) return;
		const zone = draft.zones[index];
		if (!zone) return;
		zone[field] = value;
		dirty = true;
		statusMessage = null;
		void applyLive();
	}

	function updateCamera(patch: Partial<CalibrationProfile['camera']>): void {
		if (!draft) return;
		Object.assign(draft.camera, patch);
		dirty = true;
		statusMessage = null;
		void applyLive();
	}

	function updateResolution(value: string): void {
		const [w, h] = value.split('x').map(Number);
		if (!draft || !w || !h) return;
		draft.camera.width = w as CalibrationProfile['camera']['width'];
		draft.camera.height = h as CalibrationProfile['camera']['height'];
		dirty = true;
		void applyLive();
	}

	function updateSmoothing(value: number): void {
		if (!draft) return;
		draft.smoothing = value;
		dirty = true;
		void applyLive();
	}

	function goStep(next: number): void {
		step = Math.min(8, Math.max(1, next));
	}
</script>

<svelte:head>
	<title>Calibration | Ignite</title>
</svelte:head>

{#if !draft}
	<div class="border border-neutral-200 bg-white p-6 text-sm text-neutral-600">Memuat kalibrasi...</div>
{:else}
	<div class="space-y-3">
		<div class="flex flex-wrap items-end justify-between gap-2">
			<div>
				<h1 class="text-lg font-semibold tracking-tight">Calibration</h1>
				<p class="text-xs text-neutral-600">
					Wizard 8 langkah dengan preview kamera langsung. Perubahan diterapkan langsung ke pipeline.
				</p>
			</div>
			<Badge variant={locked ? 'warning' : 'success'}>{locked ? 'Terkunci: disarm dulu' : 'Kalibrasi dapat diubah'}</Badge>
		</div>

		{#if locked}
			<div class="border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950" role="status">
				Kalibrasi hanya dapat diubah saat state READY. Tekan Disarm atau selesaikan reset terlebih dahulu.
			</div>
		{/if}
		{#if errorMessage}
			<div class="border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">{errorMessage}</div>
		{/if}
		{#if statusMessage}
			<div class="border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">{statusMessage}</div>
		{/if}

		<div class="grid gap-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
			<section class="border border-neutral-200 bg-white p-3">
				<div class="flex items-center justify-between gap-2">
					<h2 class="text-sm font-semibold">Preview kamera & zone</h2>
					<Badge variant={runtime.providerMode === 'demo' ? 'warning' : providerRunning ? 'success' : 'neutral'}>
						{runtime.providerMode === 'demo' ? 'DEMO SIMULASI' : runtime.cameraOwner === 'display' ? 'LIVE CAMERA · DISPLAY' : providerRunning ? 'CALIBRATION PREVIEW' : 'BELUM AKTIF'}
					</Badge>
				</div>
				<div class="relative mt-2 aspect-video overflow-hidden rounded-md border border-neutral-800 bg-neutral-950">
					<CameraPreview label="Preview kamera untuk kalibrasi" />
						{#if runtime.cameraOwner === 'none'}
						<div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-neutral-950/80 px-4 text-center text-xs text-neutral-100">
							<p>Preview belum aktif. Start kamera untuk melihat overlay kalibrasi.</p>
						</div>
					{/if}
					{#if runtime.providerMode === 'demo'}
						<div class="pointer-events-none absolute left-2 top-2 rounded bg-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-neutral-950">
							DEMO MODE, data sintetis
						</div>
					{/if}
				</div>
				<div class="mt-2 flex flex-wrap items-center gap-1.5">
					<Button
						size="base"
						class="h-8 text-[13px]"
						variant="primary"
						disabled={locked || runtime.startingProvider || runtime.cameraOwner === 'operator-preview'}
						onclick={() => void runtime.startCalibrationPreview()}
					>
						{runtime.startingProvider ? 'Memulai kamera...' : runtime.cameraOwner === 'display' ? 'Handoff kamera untuk kalibrasi' : 'Start Camera Preview'}
					</Button>
					<Button
						size="base"
						class="h-8 text-[13px]"
						variant="outline"
						disabled={runtime.cameraOwner !== 'operator-preview' || locked}
						onclick={() => void runtime.stopCalibrationPreview()}
					>
						Stop Camera
					</Button>
					<span class="text-[11px] text-neutral-600">
						Delegate: {runtime.providerStatus.delegate} · FPS {runtime.providerStatus.inferenceFps.toFixed(1)}
					</span>
				</div>
				<div class="mt-2 grid gap-1.5 sm:grid-cols-2">
					{#each draft.zones as zone, index (zone.id)}
						{@const live = zoneStatuses[index]}
						<div class="flex items-center justify-between gap-2 border border-neutral-200 px-2 py-1 text-xs">
							<span class="font-medium">{zone.id}</span>
							<span class="text-neutral-600">({zone.x.toFixed(2)}, {zone.y.toFixed(2)}) r {zone.radius.toFixed(2)}</span>
							<span class="font-semibold {live?.occupied ? 'text-emerald-700' : live?.inGrace ? 'text-amber-700' : 'text-neutral-600'}">
								{live?.occupied ? 'Terisi' : live?.inGrace ? 'Grace' : 'Kosong'}
							</span>
						</div>
					{/each}
				</div>
				<div class="mt-2 flex items-center gap-2 text-xs">
					<span class="font-medium">Hold</span>
					<div class="h-1.5 flex-1 overflow-hidden rounded-sm bg-neutral-200">
						<div class="h-full bg-neutral-900" style:width="{Math.min(100, holdProgress * 100)}%"></div>
					</div>
					<span class="tabular text-neutral-600">{(holdProgress * 100).toFixed(0)}%</span>
				</div>
			</section>

			<section class="border border-neutral-200 bg-white p-3">
				<div class="flex items-center justify-between gap-2">
					<h2 class="text-sm font-semibold">Langkah {step} dari 8: {steps[step - 1].title}</h2>
					{#if dirty}
						<span class="text-[11px] text-amber-800">Perubahan belum disimpan permanen</span>
					{/if}
				</div>
				<p class="mt-1 text-xs text-neutral-600">{steps[step - 1].detail}</p>
				<ol class="mt-2 grid grid-cols-8 gap-1" aria-label="Langkah kalibrasi">
					{#each steps as item, index (item.title)}
						<li>
							<button
								type="button"
								class="h-7 w-full cursor-pointer rounded text-[11px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 {index + 1 === step
									? 'bg-neutral-900 text-white'
									: index + 1 < step
										? 'bg-neutral-200 text-neutral-900'
										: 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'}"
								aria-current={index + 1 === step ? 'step' : undefined}
								onclick={() => goStep(index + 1)}
							>
								{index + 1}
							</button>
						</li>
					{/each}
				</ol>

				<div class="mt-3 min-h-56 space-y-2.5">
					{#if step === 1}
						<label class="block text-xs font-medium text-neutral-700">
							Perangkat kamera
							<select
								class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
								disabled={locked}
								value={draft.camera.deviceId ?? ''}
								data-testid="calibration-device"
								onchange={(event) => updateCamera({ deviceId: (event.currentTarget as HTMLSelectElement).value || undefined })}
							>
								<option value="">Kamera default</option>
								{#each runtime.cameraDevices as device, index (device.deviceId || index)}
									<option value={device.deviceId}>{device.label || `Kamera ${index + 1}`}</option>
								{/each}
							</select>
						</label>
						<label class="block text-xs font-medium text-neutral-700">
							Resolusi capture
							<select
								class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
								disabled={locked}
								value={`${draft.camera.width}x${draft.camera.height}`}
								data-testid="calibration-resolution"
								onchange={(event) => updateResolution((event.currentTarget as HTMLSelectElement).value)}
							>
								<option value="640x480">640x480</option>
								<option value="1280x720">1280x720 (default)</option>
								<option value="1920x1080">1920x1080</option>
							</select>
						</label>
						<label class="block text-xs font-medium text-neutral-700">
							Frame rate ideal
							<select
								class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
								disabled={locked}
								value={draft.camera.frameRate}
								onchange={(event) => updateCamera({ frameRate: Number((event.currentTarget as HTMLSelectElement).value) as CalibrationProfile['camera']['frameRate'] })}
							>
								<option value={15}>15 FPS</option>
								<option value={24}>24 FPS</option>
								<option value={30}>30 FPS</option>
							</select>
						</label>
						<p class="text-[11px] text-neutral-600">Perubahan perangkat, resolusi, atau frame rate saat kamera Live berjalan akan me-restart kamera.</p>
					{:else if step === 2}
						<label class="flex items-center gap-2 text-sm text-neutral-800">
							<input
								type="checkbox"
								disabled={locked}
								checked={draft.camera.mirrored}
								data-testid="calibration-mirror"
								onchange={(event) => updateCamera({ mirrored: (event.currentTarget as HTMLInputElement).checked })}
							/>
							Mirror kamera (gerak tangan mengikuti arah display)
						</label>
						<label class="block text-xs font-medium text-neutral-700">
							Rotasi kamera
							<select
								class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
								disabled={locked}
								value={draft.camera.rotation}
								data-testid="calibration-rotation"
								onchange={(event) => updateCamera({ rotation: Number((event.currentTarget as HTMLSelectElement).value) as CameraRotation })}
							>
								<option value={0}>0 derajat</option>
								<option value={90}>90 derajat</option>
								<option value={180}>180 derajat</option>
								<option value={270}>270 derajat</option>
							</select>
						</label>
						<p class="text-[11px] text-neutral-600">Jika webcam dipasang terbalik atau miring, atur di sini. Preview kamera di kiri memakai orientasi yang sama dengan tracking.</p>
					{:else if step === 3}
						<RangeControl
							label="Interaction rect X"
							value={draft.interactionRect.x}
							min={0}
							max={0.5}
							step={0.01}
							testid="calibration-rect-x"
							onchange={(value) => updateRect('x', value)}
						/>
						<RangeControl
							label="Interaction rect Y"
							value={draft.interactionRect.y}
							min={0}
							max={0.5}
							step={0.01}
							testid="calibration-rect-y"
							onchange={(value) => updateRect('y', value)}
						/>
						<RangeControl
							label="Interaction rect width"
							value={draft.interactionRect.w}
							min={0.3}
							max={1}
							step={0.01}
							testid="calibration-rect-w"
							onchange={(value) => updateRect('w', value)}
						/>
						<RangeControl
							label="Interaction rect height"
							value={draft.interactionRect.h}
							min={0.3}
							max={1}
							step={0.01}
							testid="calibration-rect-h"
							onchange={(value) => updateRect('h', value)}
						/>
						<p class="text-[11px] text-neutral-600">Kotak ini memetakan area kamera ke seluruh layar display. Perkecil jika peserta berdiri di sebagian area kamera saja.</p>
					{:else if step === 4}
						{#each draft.zones as zone, index (zone.id)}
							<div class="border border-neutral-200 p-2">
								<p class="text-xs font-semibold">{zone.id}</p>
								<div class="mt-1 grid grid-cols-2 gap-2">
									<RangeControl
										label="Posisi X (display)"
										value={zone.x}
										min={0.05}
										max={0.95}
										step={0.01}
										testid={`calibration-zone-${index}-x`}
										onchange={(value) => updateZone(index, 'x', value)}
									/>
									<RangeControl
										label="Posisi Y (display)"
										value={zone.y}
										min={0.05}
										max={0.95}
										step={0.01}
										testid={`calibration-zone-${index}-y`}
										onchange={(value) => updateZone(index, 'y', value)}
									/>
								</div>
							</div>
						{/each}
						<p class="text-[11px] text-neutral-600">Koordinat 0 sampai 1 pada display. Pastikan letak zone sesuai posisi peserta berdiri di depan kamera.</p>
					{:else if step === 5}
						{#each draft.zones as zone, index (zone.id)}
							<RangeControl
								label={`Radius ${zone.id}`}
								value={zone.radius}
								min={0.04}
								max={0.22}
								step={0.005}
								testid={`calibration-zone-${index}-radius`}
								onchange={(value) => updateZone(index, 'radius', value)}
							/>
						{/each}
						<RangeControl
							label="Smoothing gerak tangan"
							value={draft.smoothing}
							min={0}
							max={1}
							step={0.05}
							testid="calibration-smoothing"
							onchange={updateSmoothing}
						/>
						<p class="text-[11px] text-neutral-600">Radius adalah fraksi tinggi display. Smoothing lebih tinggi membuat gerak lebih halus tetapi sedikit lebih lambat.</p>
					{:else if step === 6}
						<ol class="list-decimal space-y-1.5 pl-5 text-xs text-neutral-700">
							<li>Pastikan state READY dan kamera atau Demo Mode berjalan.</li>
							<li>Angkat satu telapak tangan terbuka menghadap kamera di dalam ring zone-1.</li>
							<li>Pastikan hanya zone-1 yang terisi dan tangan tidak mengisi zone lain.</li>
							<li>Turunkan tangan, lalu ulangi di zone-2.</li>
							<li>Kepalan dan pointing harus ditolak sebagai open palm.</li>
						</ol>
					{:else if step === 7}
						<ol class="list-decimal space-y-1.5 pl-5 text-xs text-neutral-700">
							<li>Angkat dua telapak tangan terbuka, satu di setiap zone.</li>
							<li>Pastikan kedua zone terisi dan hold progress naik.</li>
							<li>Turunkan satu tangan sebentar. Status zone menjadi Grace dan hold dijeda.</li>
							<li>Jika tangan hilang melebihi grace, hold reset dan zone kosong.</li>
							<li>Catatan: validasi hardware dua tangan tetap release blocker sampai diuji dengan webcam nyata.</li>
						</ol>
					{:else if step === 8}
						<dl class="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
							<div><dt class="text-neutral-600">Event</dt><dd class="font-medium">{runtime.activeEvent?.name ?? '-'}</dd></div>
							<div><dt class="text-neutral-600">Jumlah zone</dt><dd class="font-medium">{draft.zones.length}</dd></div>
							<div><dt class="text-neutral-600">Kamera</dt><dd class="font-medium">{draft.camera.width}x{draft.camera.height} @ {draft.camera.frameRate} FPS</dd></div>
							<div><dt class="text-neutral-600">Mirror / rotasi</dt><dd class="font-medium">{draft.camera.mirrored ? 'Mirror' : 'Tidak mirror'} / {draft.camera.rotation} derajat</dd></div>
							<div><dt class="text-neutral-600">Smoothing</dt><dd class="font-medium">{draft.smoothing.toFixed(2)}</dd></div>
							<div><dt class="text-neutral-600">Zone</dt><dd class="font-medium">{draft.zones.map((zone) => `${zone.id} r${zone.radius.toFixed(2)}`).join(', ')}</dd></div>
						</dl>
						<p class="text-[11px] text-neutral-600">
							Jumlah zone diatur di halaman Ceremony. Tombol Reset mengembalikan kalibrasi ke default untuk jumlah zone event aktif.
						</p>
					{/if}
				</div>

				<div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-2.5">
					<div class="flex gap-1.5">
						<Button size="sm" variant="secondary" disabled={step === 1} onclick={() => goStep(step - 1)}>Sebelumnya</Button>
						<Button size="sm" variant="secondary" disabled={step === 8} onclick={() => goStep(step + 1)}>Berikutnya</Button>
					</div>
					<div class="flex flex-wrap gap-1.5">
						<Button size="sm" variant="secondary" disabled={locked} data-testid="calibration-reset" onclick={resetDefaults}>
							Reset ke default
						</Button>
						<Button size="sm" variant="primary" disabled={locked || applying} data-testid="calibration-save" onclick={save}>
							Simpan kalibrasi
						</Button>
					</div>
				</div>
			</section>
		</div>
	</div>
{/if}
