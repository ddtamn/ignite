<script lang="ts">
	import { Badge, Button } from 'kumo-svelte';
	import { onMount } from 'svelte';
	import ThemeStage from '#lib/components/ThemeStage.svelte';
	import { zoneDefaults } from '#lib/domain/defaults.js';
	import type { EventProfile, ThemeId } from '#lib/domain/types.js';
import type { DisplayZoneSnapshot } from '#lib/comms/protocol.js';
	import { THEME_PALETTE_PRESETS } from '#lib/domain/showcase-presets.js';
	import { THEME_DEFINITIONS } from '#lib/themes/registry.js';
	import { describeVideoError, type VideoStatus } from '#lib/media/video-status.js';
	import { getOperatorRuntime } from '#lib/operator/context.js';

	const runtime = getOperatorRuntime();
type ThemePreviewState = 'READY' | 'HOLDING' | 'COUNTDOWN' | 'LAUNCHING' | 'REVEALED';

const THEME_PREVIEW_STATES: ReadonlyArray<{ id: ThemePreviewState; label: string }> = [
	{ id: 'READY', label: 'Standby' },
	{ id: 'HOLDING', label: 'Activation' },
	{ id: 'COUNTDOWN', label: 'Countdown' },
	{ id: 'LAUNCHING', label: 'Launch' },
	{ id: 'REVEALED', label: 'Native Reveal' }
];

	let draft = $state<EventProfile | null>(null);
	let dirty = $state(false);
	let saving = $state(false);
	let statusMessage = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);
	let logoUrl = $state<string | null>(null);
	let organizerLogoUrl = $state<string | null>(null);
	let backgroundUrl = $state<string | null>(null);
	let mediaUrl = $state<string | null>(null);
	let videoStatus = $state<VideoStatus>({ readiness: 'unconfigured' });
	let previewVideo = $state<HTMLVideoElement | null>(null);
	let testingVideo = $state(false);
	let uploading = $state<'logo' | 'organizer' | 'background' | 'media' | null>(null);
	let themePreviewState = $state<ThemePreviewState>('READY');
	let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
	let logoInput = $state<HTMLInputElement | null>(null);
	let organizerInput = $state<HTMLInputElement | null>(null);
	let backgroundInput = $state<HTMLInputElement | null>(null);
	let mediaInput = $state<HTMLInputElement | null>(null);
	const themeEditable = $derived(runtime.ceremonyState.name === 'READY');
	const selectedThemeName = $derived(
		THEME_DEFINITIONS.find((theme) => theme.id === draft?.theme.themeId)?.name ?? 'Signature'
	);
	const selectedPalettePresetId = $derived.by(() => {
		const current = draft;
		if (!current) return 'custom';
		return (
			THEME_PALETTE_PRESETS.find(
				(preset) =>
					preset.themeId === current.theme.themeId &&
					preset.backgroundColor === current.branding.backgroundColor &&
					preset.primaryAccent === current.branding.primaryAccent &&
					preset.secondaryAccent === current.branding.secondaryAccent
			)?.id ?? 'custom'
		);
	});
	const previewZones = $derived<DisplayZoneSnapshot[]>(
		draft
			? zoneDefaults(draft.ceremony.zoneCount).map((zone, index) => ({
					...zone,
					id: `preview-zone-${index + 1}`,
					occupied: themePreviewState === 'HOLDING',
					...(themePreviewState === 'HOLDING'
						? { handPos: { x: zone.x, y: zone.y } }
						: {})
				}))
			: []
	);
	const previewHoldProgress = $derived(themePreviewState === 'HOLDING' ? 0.64 : 0);

	onMount(() => {
		const source = runtime.activeEvent;
		if (!source) return;
		const event = structuredClone($state.snapshot(source));
		draft = event;
		let cancelled = false;
		(async () => {
			const [logo, organizerLogo, bg, media] = await Promise.all([
				event.branding.eventLogoAssetId
					? runtime.getAssetUrl(event.branding.eventLogoAssetId)
					: Promise.resolve(null),
				event.branding.organizerLogoAssetId
					? runtime.getAssetUrl(event.branding.organizerLogoAssetId)
					: Promise.resolve(null),
				event.branding.backgroundAssetId
					? runtime.getAssetUrl(event.branding.backgroundAssetId)
					: Promise.resolve(null),
				event.launch.mediaAssetId ? runtime.getAssetUrl(event.launch.mediaAssetId) : Promise.resolve(null)
			]);
			if (cancelled) return;
			logoUrl = logo;
			organizerLogoUrl = organizerLogo;
			backgroundUrl = bg;
			mediaUrl = media;
			if (event.launch.mediaKind === 'video' && event.launch.mediaAssetId) {
				videoStatus = media
					? { readiness: 'loading' }
					: { readiness: 'error', error: 'asset-missing' };
			}
		})();
		return () => {
			cancelled = true;
		};
	});

	function markDirty(): void {
		if (!draft) return;
		dirty = true;
		statusMessage = null;
		if (autosaveTimer) clearTimeout(autosaveTimer);
		autosaveTimer = setTimeout(() => {
			autosaveTimer = null;
			if (dirty) void save();
		}, 700);
	}

	function handleVideoStatus(status: VideoStatus): void {
		videoStatus = { ...status };
	}

	function handleVideoEnded(): void {
		testingVideo = false;
	}

	function attachLogoInput(node: HTMLInputElement): () => void {
		logoInput = node;
		return () => {
			if (logoInput === node) logoInput = null;
		};
	}

	function attachOrganizerInput(node: HTMLInputElement): () => void {
		organizerInput = node;
		return () => {
			if (organizerInput === node) organizerInput = null;
		};
	}

	function attachBackgroundInput(node: HTMLInputElement): () => void {
		backgroundInput = node;
		return () => {
			if (backgroundInput === node) backgroundInput = null;
		};
	}

	function attachMediaInput(node: HTMLInputElement): () => void {
		mediaInput = node;
		return () => {
			if (mediaInput === node) mediaInput = null;
		};
	}

	async function toggleVideoTest(): Promise<void> {
		const video = previewVideo;
		if (!video || videoStatus.readiness !== 'ready' || runtime.ceremonyState.name !== 'READY') return;
		if (testingVideo) {
			video.pause();
			video.currentTime = 0;
			testingVideo = false;
			return;
		}
		video.currentTime = 0;
		video.volume = Math.max(0, Math.min(1, draft?.audio.volume ?? 0.8));
		video.muted = !(draft?.audio.enabled ?? true);
		try {
			await video.play();
			testingVideo = true;
		} catch {
			errorMessage = 'Browser menolak playback video. Periksa pengaturan audio display lalu coba lagi.';
		}
	}

	async function save(): Promise<void> {
		if (!draft) return;
		saving = true;
		errorMessage = null;
		const result = await runtime.updateEvent(draft.id, draft);
		saving = false;
		if (!result.ok) {
			errorMessage = result.error ?? 'Gagal menyimpan tampilan event.';
			return;
		}
		dirty = false;
		const saved = runtime.events.find((item) => item.id === draft?.id);
		if (saved) draft = structuredClone($state.snapshot(saved));
		statusMessage = 'Perubahan tampilan tersimpan.';
	}

	function selectTheme(themeId: ThemeId): void {
		if (!draft || !themeEditable) return;
		draft.theme.themeId = themeId;
		markDirty();
	}

	function applyPalettePreset(presetId: string): void {
		const preset = THEME_PALETTE_PRESETS.find((item) => item.id === presetId);
		if (!draft || !preset || !themeEditable) return;
		draft.theme.themeId = preset.themeId;
		draft.branding.backgroundColor = preset.backgroundColor;
		draft.branding.primaryAccent = preset.primaryAccent;
		draft.branding.secondaryAccent = preset.secondaryAccent;
		markDirty();
	}

	async function upload(
		kind: 'logo' | 'organizer' | 'background' | 'media',
		file: File | undefined
	): Promise<void> {
		if (!draft || !file) return;
		if (kind === 'media' && testingVideo) {
			previewVideo?.pause();
			if (previewVideo) previewVideo.currentTime = 0;
			testingVideo = false;
		}
		uploading = kind;
		errorMessage = null;
		const assetKind = kind === 'media' ? (file.type.startsWith('video/') ? 'video' : 'image') : 'image';
		const result = await runtime.uploadAsset(assetKind, file);
		uploading = null;
		if (!result.ok) {
			errorMessage = result.error;
			return;
		}
		if (kind === 'logo') {
			draft.branding.eventLogoAssetId = result.assetId;
		} else if (kind === 'organizer') {
			draft.branding.organizerLogoAssetId = result.assetId;
		} else if (kind === 'background') {
			draft.branding.backgroundAssetId = result.assetId;
		} else {
			draft.launch.mediaAssetId = result.assetId;
			draft.launch.mediaKind = assetKind;
		}
		markDirty();
		const url = await runtime.getAssetUrl(result.assetId);
		if (kind === 'logo') logoUrl = url;
		else if (kind === 'organizer') organizerLogoUrl = url;
		else if (kind === 'background') backgroundUrl = url;
		else {
			mediaUrl = url;
			videoStatus = assetKind === 'video' ? { readiness: 'loading' } : { readiness: 'unconfigured' };
		}
		statusMessage = `Asset ${file.name} tersimpan dan dipakai di reveal.`;
	}

	function clearAsset(kind: 'logo' | 'organizer' | 'background' | 'media'): void {
		if (!draft) return;
		if (kind === 'logo') {
			delete draft.branding.eventLogoAssetId;
			logoUrl = null;
		} else if (kind === 'organizer') {
			delete draft.branding.organizerLogoAssetId;
			organizerLogoUrl = null;
		} else if (kind === 'background') {
			delete draft.branding.backgroundAssetId;
			backgroundUrl = null;
		} else {
			delete draft.launch.mediaAssetId;
			delete draft.launch.mediaKind;
			delete draft.launch.mediaFit;
			mediaUrl = null;
			videoStatus = { readiness: 'unconfigured' };
			testingVideo = false;
		}
		markDirty();
	}
</script>

<svelte:head>
	<title>Appearance | Ignite</title>
</svelte:head>

{#if !draft}
	<div class="border border-neutral-200 bg-white p-6 text-sm text-neutral-600">Memuat event aktif...</div>
{:else}
	<div class="space-y-3">
		<div class="flex flex-wrap items-end justify-between gap-2">
			<div>
				<h1 class="text-lg font-semibold tracking-tight">Appearance</h1>
				<p class="text-xs text-neutral-600">Theme, warna, typography, logo, dan media reveal untuk event aktif.</p>
			</div>
			<div class="flex items-center gap-2">
				{#if saving}
					<span class="text-xs text-neutral-600">Menyimpan...</span>
				{:else if dirty}
					<span class="text-xs text-amber-800">Belum tersimpan</span>
				{:else if statusMessage}
					<span class="text-xs text-emerald-800" role="status">{statusMessage}</span>
				{/if}
				<Button size="base" class="h-8 text-[13px]" variant="primary" disabled={!dirty || saving} onclick={() => void save()}>
					Simpan
				</Button>
			</div>
		</div>

		{#if errorMessage}
			<div class="border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">{errorMessage}</div>
		{/if}

		<div class="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(320px,0.85fr)]">
			<section class="border border-neutral-200 bg-white p-3">
				<h2 class="text-sm font-semibold">Theme</h2>
				<div class="mt-2 space-y-2">
					{#each THEME_DEFINITIONS as theme (theme.id)}
						<label
							class={[
								'flex items-start gap-2 rounded-md border p-2.5 text-xs',
								themeEditable ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
								draft.theme.themeId === theme.id
									? 'border-neutral-900 bg-neutral-50'
									: 'border-neutral-200'
							]}
						>
							<input
								type="radio"
								name="theme"
								checked={draft.theme.themeId === theme.id}
								disabled={!themeEditable}
								data-testid={`theme-${theme.id}`}
								onchange={() => selectTheme(theme.id)}
							/>
							<span>
								<span class="block font-semibold">{theme.name}</span>
								<span class="mt-0.5 block text-neutral-600">{theme.description}</span>
							</span>
						</label>
					{/each}
				</div>

				<label class="mt-3 block border-t border-neutral-200 pt-3 text-xs font-medium text-neutral-700">
					Palette tema
					<select
						class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						value={selectedPalettePresetId}
						disabled={!themeEditable}
						data-testid="theme-palette-preset"
						onchange={(event) => applyPalettePreset((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value="custom">Warna kustom</option>
						{#each THEME_PALETTE_PRESETS as preset (preset.id)}
							<option value={preset.id}>{preset.name}</option>
						{/each}
					</select>
				</label>
				<p class="mt-1 text-[11px] text-neutral-600">
					Corporate mendukung latar terang atau gelap. Warna dapat disesuaikan setelah preset dipilih.
					Theme hanya dapat diganti saat seremoni READY.
				</p>

				<div class="mt-3 border-t border-neutral-200 pt-3">
					<label class="block text-xs font-medium text-neutral-700">
						Intensitas efek
						<span class="float-right tabular text-neutral-600">{draft.theme.effectsIntensity.toFixed(2)}</span>
						<input
							type="range"
							min="0"
							max="1"
							step="0.05"
							class="mt-1 w-full accent-neutral-900"
							bind:value={draft.theme.effectsIntensity}
							oninput={markDirty}
						/>
					</label>
					<label class="mt-2 block text-xs font-medium text-neutral-700">
						Kualitas render
						<select
							class="mt-1 h-8 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
							bind:value={draft.theme.renderingQuality}
							data-testid="theme-quality"
							onchange={markDirty}
						>
							<option value="auto">Auto (adaptif)</option>
							<option value="low">Low</option>
							<option value="balanced">Balanced</option>
							<option value="high">High</option>
						</select>
					</label>
				</div>
			</section>

			<section class="border border-neutral-200 bg-white p-3">
				<h2 class="text-sm font-semibold">Branding</h2>
				<div class="mt-2 grid gap-2 sm:grid-cols-3">
					<label class="block text-xs font-medium text-neutral-700">
						Latar
						<span class="mt-1 flex items-center gap-1.5">
							<input
								type="color"
								class="h-8 w-9 rounded border border-neutral-300 bg-white"
								bind:value={draft.branding.backgroundColor}
								oninput={markDirty}
								data-testid="brand-bg-color"
							/>
							<input
								type="text"
								maxlength="7"
								class="h-8 w-full rounded-md border border-neutral-300 bg-white px-2 font-mono text-xs"
								bind:value={draft.branding.backgroundColor}
								oninput={markDirty}
							/>
						</span>
					</label>
					<label class="block text-xs font-medium text-neutral-700">
						Aksen utama
						<span class="mt-1 flex items-center gap-1.5">
							<input
								type="color"
								class="h-8 w-9 rounded border border-neutral-300 bg-white"
								bind:value={draft.branding.primaryAccent}
								oninput={markDirty}
								data-testid="brand-accent-color"
							/>
							<input
								type="text"
								maxlength="7"
								class="h-8 w-full rounded-md border border-neutral-300 bg-white px-2 font-mono text-xs"
								bind:value={draft.branding.primaryAccent}
								oninput={markDirty}
							/>
						</span>
					</label>
					<label class="block text-xs font-medium text-neutral-700">
						Warna teks
						<span class="mt-1 flex items-center gap-1.5">
							<input
								type="color"
								class="h-8 w-9 rounded border border-neutral-300 bg-white"
								bind:value={draft.branding.secondaryAccent}
								oninput={markDirty}
							/>
							<input
								type="text"
								maxlength="7"
								class="h-8 w-full rounded-md border border-neutral-300 bg-white px-2 font-mono text-xs"
								bind:value={draft.branding.secondaryAccent}
								oninput={markDirty}
							/>
						</span>
					</label>
				</div>
				<div class="mt-2 flex items-center justify-between text-xs">
					<span class="font-medium text-neutral-700">Tipografi</span>
					<span class="text-neutral-600">Inter variable (lokal, preset tetap untuk MVP)</span>
				</div>

				<div class="mt-3 space-y-2 border-t border-neutral-200 pt-3 text-xs">
					<div class="flex items-center justify-between gap-2">
						<div>
							<p class="font-medium text-neutral-800">Logo event (opsional)</p>
							<p class="text-[11px] text-neutral-600">PNG, JPG, WebP. Maksimum 8 MB. Tampil di standby dan reveal.</p>
						</div>
						<div class="flex gap-1.5">
							{#if draft.branding.eventLogoAssetId}
								<Button size="sm" variant="secondary" onclick={() => clearAsset('logo')}>Hapus</Button>
							{/if}
							<Button
								size="sm"
								variant="secondary"
								disabled={uploading === 'logo'}
								onclick={() => logoInput?.click()}
							>
								{uploading === 'logo' ? 'Mengunggah...' : 'Pilih file'}
							</Button>
							<input
								{@attach attachLogoInput}
								type="file"
								accept="image/png,image/jpeg,image/webp"
								class="hidden"
								aria-label="Pilih file logo event"
								data-testid="upload-logo"
								onchange={(event) => {
									const input = event.currentTarget as HTMLInputElement;
									void upload('logo', input.files?.[0]);
									input.value = '';
								}}
							/>
						</div>
					</div>
					{#if logoUrl}
						<img src={logoUrl} alt="Preview logo event" class="h-12 max-w-40 object-contain" />
					{/if}
					<div class="flex items-center justify-between gap-2 border-t border-neutral-100 pt-2">
						<div>
							<p class="font-medium text-neutral-800">Logo organizer (opsional)</p>
							<p class="text-[11px] text-neutral-600">
								PNG, JPG, WebP. Maksimum 8 MB. Tampil kecil pada Native Reveal.
							</p>
						</div>
						<div class="flex gap-1.5">
							{#if draft.branding.organizerLogoAssetId}
								<Button size="sm" variant="secondary" onclick={() => clearAsset('organizer')}>Hapus</Button>
							{/if}
							<Button
								size="sm"
								variant="secondary"
								disabled={uploading === 'organizer'}
								onclick={() => organizerInput?.click()}
							>
								{uploading === 'organizer' ? 'Mengunggah...' : 'Pilih file'}
							</Button>
							<input
								{@attach attachOrganizerInput}
								type="file"
								accept="image/png,image/jpeg,image/webp"
								class="hidden"
								aria-label="Pilih file logo organizer"
								data-testid="upload-organizer-logo"
								onchange={(event) => {
									const input = event.currentTarget as HTMLInputElement;
									void upload('organizer', input.files?.[0]);
									input.value = '';
								}}
							/>
						</div>
					</div>
					{#if organizerLogoUrl}
						<img
							src={organizerLogoUrl}
							alt="Preview logo organizer"
							class="h-10 max-w-36 object-contain"
						/>
					{/if}
					<div class="flex items-center justify-between gap-2 border-t border-neutral-100 pt-2">
						<div>
							<p class="font-medium text-neutral-800">Background (opsional)</p>
							<p class="text-[11px] text-neutral-600">Gambar ditampilkan tipis di belakang konten display.</p>
						</div>
						<div class="flex gap-1.5">
							{#if draft.branding.backgroundAssetId}
								<Button size="sm" variant="secondary" onclick={() => clearAsset('background')}>Hapus</Button>
							{/if}
							<Button
								size="sm"
								variant="secondary"
								disabled={uploading === 'background'}
								onclick={() => backgroundInput?.click()}
							>
								{uploading === 'background' ? 'Mengunggah...' : 'Pilih file'}
							</Button>
							<input
								{@attach attachBackgroundInput}
								type="file"
								accept="image/png,image/jpeg,image/webp"
								class="hidden"
								aria-label="Pilih file background"
								data-testid="upload-background"
								onchange={(event) => {
									const input = event.currentTarget as HTMLInputElement;
									void upload('background', input.files?.[0]);
									input.value = '';
								}}
							/>
						</div>
					</div>
					<div class="flex items-center justify-between gap-2 border-t border-neutral-100 pt-2">
						<div>
							<p class="font-medium text-neutral-800">Media reveal (opsional)</p>
							<p class="text-[11px] text-neutral-600">Gambar max 8 MB atau video max 80 MB. Video yang didukung browser mengambil alih seluruh display saat Reveal.</p>
						</div>
						<div class="flex gap-1.5">
							{#if draft.launch.mediaAssetId}
								<Button size="sm" variant="secondary" onclick={() => clearAsset('media')}>Hapus</Button>
							{/if}
							<Button
								size="sm"
								variant="secondary"
								disabled={uploading === 'media'}
								onclick={() => mediaInput?.click()}
							>
								{uploading === 'media' ? 'Mengunggah...' : 'Pilih file'}
							</Button>
							<input
								{@attach attachMediaInput}
								type="file"
								accept="image/png,image/jpeg,image/webp,video/*"
								class="hidden"
								aria-label="Pilih file media reveal"
								data-testid="upload-media"
								onchange={(event) => {
									const input = event.currentTarget as HTMLInputElement;
									void upload('media', input.files?.[0]);
									input.value = '';
								}}
							/>
						</div>
					</div>
					{#if draft.launch.mediaKind === 'video' && draft.launch.mediaAssetId}
						<div class="grid gap-2 border-t border-neutral-100 pt-2 sm:grid-cols-2">
							<label class="block text-xs font-medium text-neutral-700">
								Video fit
								<select
									class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
									value={draft.launch.mediaFit ?? 'cover'}
									data-testid="video-fit"
									onchange={(event) => {
											const current = draft;
											if (!current) return;
											current.launch.mediaFit = (event.currentTarget as HTMLSelectElement).value as 'cover' | 'contain';
										markDirty();
									}}
								>
									<option value="cover">Cover</option>
									<option value="contain">Contain</option>
								</select>
							</label>
							<div class="flex items-end gap-2">
								<Button
									size="sm"
									variant={testingVideo ? 'primary' : 'secondary'}
									disabled={videoStatus.readiness !== 'ready' || runtime.ceremonyState.name !== 'READY'}
									data-testid="test-video-playback"
									onclick={() => void toggleVideoTest()}
								>
									{testingVideo ? 'Hentikan tes' : 'Tes playback'}
								</Button>
								<span class="text-[11px] text-neutral-600">Volume mengikuti pengaturan Audio di Ceremony.</span>
							</div>
							<div class="text-[11px] text-neutral-600" data-testid="video-metadata">
								{#if videoStatus.width && videoStatus.height}
									{videoStatus.width} × {videoStatus.height}
									{#if videoStatus.durationSec !== undefined} · {videoStatus.durationSec.toFixed(1)} detik{/if}
								{:else}
									Durasi dan resolusi tampil setelah video dibaca browser.
								{/if}
							</div>
							<div class="text-[11px]" data-testid="video-readiness">
								Status lokal: {videoStatus.readiness}; Display: {runtime.displayStatus?.videoReadiness ?? 'belum terhubung'}.
								{#if videoStatus.error || runtime.displayStatus?.videoError}
									<span class="text-red-700">{describeVideoError(videoStatus.error ?? runtime.displayStatus?.videoError ?? '')}</span>
								{/if}
							</div>
						</div>
						<p class="text-[11px] text-neutral-500">
							Rekomendasi: MP4 H.264, 1920 × 1080, 16:9, sekitar 15 detik, audio stereo. Durasi dan resolusi lain diterima; browser memvalidasi format.
						</p>
					{/if}
				</div>
			</section>

			<section class="border border-neutral-200 bg-white p-3">
				<div class="flex items-center justify-between gap-2">
					<h2 class="text-sm font-semibold">Preview langsung</h2>
					<Badge variant="info">{selectedThemeName}</Badge>
				</div>
				<label class="mt-2 block text-xs font-medium text-neutral-700">
					State simulasi
					<select
						class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						bind:value={themePreviewState}
						data-testid="theme-preview-state"
					>
						{#each THEME_PREVIEW_STATES as state (state.id)}
							<option value={state.id}>{state.label}</option>
						{/each}
					</select>
				</label>
				<div class="mt-2">
					<div>
						<div class="aspect-video overflow-hidden rounded-md border border-neutral-800 bg-neutral-950" data-testid="theme-preview">
							<ThemeStage
								event={draft}
								state={themePreviewState}
								zones={previewZones}
								holdProgress={previewHoldProgress}
								holdComplete={false}
								countdownRemainingMs={themePreviewState === 'COUNTDOWN' ? 2400 : undefined}
								launchElapsedMs={themePreviewState === 'LAUNCHING' ? 2200 : undefined}
								revealElapsedMs={themePreviewState === 'REVEALED' ? 1200 : undefined}
								quality="low"
								preview={true}
								logoUrl={logoUrl}
								organizerLogoUrl={organizerLogoUrl}
								backgroundUrl={backgroundUrl}
							/>
						</div>
					</div>
					<p class="mt-2 text-[11px] text-neutral-600">
						Preview memakai data simulasi; tidak membuka kamera dan tidak mengubah state seremoni atau mengirim command ke Display.
					</p>
					<div class="mt-3 border-t border-neutral-200 pt-3">
						<p class="mb-1 text-[11px] font-medium text-neutral-600">Native atau media reveal</p>
						<div class="aspect-video overflow-hidden rounded-md border border-neutral-800 bg-neutral-950" data-testid="reveal-preview">
							<ThemeStage
								event={draft}
								state="REVEALED"
								quality="low"
								preview={true}
								logoUrl={logoUrl}
								organizerLogoUrl={organizerLogoUrl}
								backgroundUrl={backgroundUrl}
								mediaUrl={mediaUrl}
								mediaKind={draft.launch.mediaKind ?? null}
								videoFallback={false}
								audioEnabled={draft.audio.enabled}
								audioVolume={draft.audio.volume}
								onVideoStatus={handleVideoStatus}
								onVideoEnded={handleVideoEnded}
								onPreviewVideoElement={(video) => (previewVideo = video)}
							/>
						</div>
					</div>
				</div>
				<p class="mt-2 text-[11px] text-neutral-600">
					Perubahan warna, logo, dan teks langsung terlihat. Simpan otomatis setelah berhenti mengubah.
				</p>
			</section>
		</div>
	</div>
{/if}
