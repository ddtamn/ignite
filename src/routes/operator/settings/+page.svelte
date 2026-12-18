<script lang="ts">
	import { Badge, Button } from 'kumo-svelte';
	import { onMount } from 'svelte';
	import { getOperatorRuntime } from '#lib/operator/context.js';

	const runtime = getOperatorRuntime();

	let displayUrl = $state('');
	let copied = $state(false);
	let statusMessage = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);
	let storageUsage = $state<number | null>(null);
	let storageQuota = $state<number | null>(null);
	let persisted = $state<boolean | null>(null);
	let storageBusy = $state(false);

	onMount(() => {
		displayUrl = `${window.location.origin}/display`;
		void refreshStorage();
	});

	async function refreshStorage(): Promise<void> {
		try {
			if (navigator.storage?.estimate) {
				const estimate = await navigator.storage.estimate();
				storageUsage = estimate.usage ?? null;
				storageQuota = estimate.quota ?? null;
			}
			if (navigator.storage?.persisted) {
				persisted = await navigator.storage.persisted();
			}
		} catch {
			storageUsage = null;
			storageQuota = null;
			persisted = null;
		}
	}

	async function requestPersist(): Promise<void> {
		storageBusy = true;
		try {
			if (navigator.storage?.persist) {
				persisted = await navigator.storage.persist();
				statusMessage = persisted
					? 'Penyimpanan persisten diberikan browser.'
					: 'Browser tidak memberikan penyimpanan persisten. Data tetap tersimpan selama origin tidak dibersihkan.';
			} else {
				errorMessage = 'Browser tidak mendukung permintaan penyimpanan persisten.';
			}
			await refreshStorage();
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Gagal meminta penyimpanan persisten.';
		}
		storageBusy = false;
	}

	async function copyDisplayUrl(): Promise<void> {
		try {
			await navigator.clipboard.writeText(displayUrl);
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			errorMessage = 'Clipboard tidak tersedia. Salin URL secara manual.';
		}
	}

	async function updatePrefs(patch: Partial<typeof runtime.prefs>): Promise<void> {
		await runtime.savePrefs(patch);
		statusMessage = 'Preferensi operator tersimpan.';
	}

	function formatBytes(value: number | null): string {
		if (value === null) return '-';
		if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
		if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
		return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
	}
</script>

<svelte:head>
	<title>Settings | Ignite</title>
</svelte:head>

<div class="space-y-3">
	<div>
		<h1 class="text-lg font-semibold tracking-tight">Settings</h1>
		<p class="text-xs text-neutral-600">Preferensi operator, koneksi display, penyimpanan lokal, dan informasi sesi.</p>
	</div>

	{#if errorMessage}
		<div class="border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">{errorMessage}</div>
	{/if}
	{#if statusMessage}
		<div class="border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">{statusMessage}</div>
	{/if}

	<div class="grid gap-3 lg:grid-cols-2">
		<section class="border border-neutral-200 bg-white p-3">
			<h2 class="text-sm font-semibold">Preferensi operator</h2>
			<div class="mt-2 space-y-2.5 text-sm">
				<label class="flex items-start gap-2">
					<input
						type="checkbox"
						checked={runtime.prefs.keyboardShortcuts}
						data-testid="prefs-shortcuts"
						onchange={(event) => void updatePrefs({ keyboardShortcuts: (event.currentTarget as HTMLInputElement).checked })}
					/>
					<span>
						<span class="block font-medium">Shortcut keyboard global</span>
						<span class="block text-xs text-neutral-600">Aktifkan tombol pintas di halaman operator. Bantuan lengkap tersedia lewat tombol Bantuan di header.</span>
					</span>
				</label>
				<label class="flex items-start gap-2">
					<input
						type="checkbox"
						checked={runtime.prefs.confirmResetActive}
						data-testid="prefs-confirm-reset"
						onchange={(event) => void updatePrefs({ confirmResetActive: (event.currentTarget as HTMLInputElement).checked })}
					/>
					<span>
						<span class="block font-medium">Konfirmasi sebelum reset saat sesi aktif</span>
						<span class="block text-xs text-neutral-600">Tampilkan dialog konfirmasi saat Reset ditekan ketika state bukan READY atau IDLE.</span>
					</span>
				</label>
				<label class="block text-xs font-medium text-neutral-700">
					Kepadatan tampilan operator
					<select
						class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						value={runtime.prefs.density}
						data-testid="prefs-density"
						onchange={(event) => void updatePrefs({ density: (event.currentTarget as HTMLSelectElement).value as 'comfortable' | 'compact' })}
					>
						<option value="comfortable">Comfortable (default)</option>
						<option value="compact">Compact (padding lebih rapat)</option>
					</select>
				</label>
			</div>
		</section>

		<section class="border border-neutral-200 bg-white p-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-sm font-semibold">Koneksi display</h2>
				<Badge variant={runtime.displayConnected ? 'success' : 'neutral'}>
					{runtime.displayConnected ? 'Terhubung' : 'Belum terhubung'}
				</Badge>
			</div>
			<div class="mt-2 space-y-2 text-xs">
				<label class="block font-medium text-neutral-700">
					URL display
					<input
						type="text"
						readonly
						class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-neutral-50 px-2 font-mono text-xs"
						value={displayUrl}
						data-testid="settings-display-url"
					/>
				</label>
				<div class="flex flex-wrap gap-1.5">
					<Button size="sm" variant="secondary" data-testid="settings-copy-url" onclick={copyDisplayUrl}>
						{copied ? 'Tersalin' : 'Salin URL'}
					</Button>
					<Button size="sm" variant="primary" data-testid="settings-open-display" onclick={() => runtime.openDisplay()}>
						Buka display
					</Button>
				</div>
				<p class="text-[11px] text-neutral-600">
					Buka display di monitor penonton pada browser yang sama, lalu aktifkan layar penuh dari overlay display. Display menerima state lewat BroadcastChannel dan snapshot IndexedDB. Jika operator tertutup, display masuk standby aman.
				</p>
				<dl class="grid grid-cols-2 gap-x-4 gap-y-1 border-t border-neutral-200 pt-2">
					<div><dt class="text-neutral-600">Display ID</dt><dd class="font-mono">{runtime.displayId ?? '-'}</dd></div>
					<div><dt class="text-neutral-600">Display FPS</dt><dd class="tabular">{runtime.displayStatus ? runtime.displayStatus.rendererFps.toFixed(1) : '-'}</dd></div>
					<div><dt class="text-neutral-600">Render quality</dt><dd>{runtime.displayStatus?.quality ?? '-'}</dd></div>
					<div><dt class="text-neutral-600">Audio unlocked</dt><dd>{runtime.displayStatus ? (runtime.displayStatus.audioUnlocked ? 'Ya' : 'Belum') : '-'}</dd></div>
				</dl>
				{#if runtime.popupBlocked}
					<p class="text-[11px] text-amber-800">Popup diblokir browser. Buka URL display secara manual di tab atau layar monitor kedua.</p>
				{/if}
			</div>
		</section>

		<section class="border border-neutral-200 bg-white p-3">
			<h2 class="text-sm font-semibold">Penyimpanan lokal</h2>
			<div class="mt-2 space-y-2 text-xs">
				<dl class="grid grid-cols-2 gap-x-4 gap-y-1">
					<div><dt class="text-neutral-600">Terpakai</dt><dd class="tabular font-medium">{formatBytes(storageUsage)}</dd></div>
					<div><dt class="text-neutral-600">Kuota browser</dt><dd class="tabular font-medium">{formatBytes(storageQuota)}</dd></div>
					<div><dt class="text-neutral-600">Persisten</dt><dd class="font-medium">{persisted === null ? 'Tidak diketahui' : persisted ? 'Ya' : 'Tidak'}</dd></div>
					<div><dt class="text-neutral-600">Event tersimpan</dt><dd class="font-medium">{runtime.events.length} event</dd></div>
				</dl>
				<div class="flex flex-wrap gap-1.5">
					<Button size="sm" variant="secondary" disabled={storageBusy} data-testid="settings-persist" onclick={requestPersist}>
						{storageBusy ? 'Meminta...' : 'Minta penyimpanan persisten'}
					</Button>
					<Button size="sm" variant="secondary" onclick={() => void refreshStorage()}>Refresh estimasi</Button>
				</div>
				<p class="text-[11px] text-neutral-600">
					Semua event, kalibrasi, dan asset disimpan di IndexedDB browser ini. Backup event lewat Export .weblwk di halaman Events.
				</p>
			</div>
		</section>

		<section class="border border-neutral-200 bg-white p-3">
			<h2 class="text-sm font-semibold">Informasi sesi</h2>
			<dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
				<div><dt class="text-neutral-600">Session ID</dt><dd class="font-mono">{runtime.ceremonyState.sessionId || '-'}</dd></div>
				<div><dt class="text-neutral-600">State</dt><dd class="font-medium">{runtime.ceremonyState.name}</dd></div>
				<div><dt class="text-neutral-600">Event aktif</dt><dd class="font-medium">{runtime.activeEvent?.name ?? '-'}</dd></div>
				<div><dt class="text-neutral-600">Config revision</dt><dd class="tabular">{runtime.configRevision}</dd></div>
				<div><dt class="text-neutral-600">Launch sequence</dt><dd class="tabular">{runtime.ceremonyState.launchSeq}</dd></div>
				<div><dt class="text-neutral-600">Channel operator</dt><dd>{runtime.initialized ? 'Aktif' : 'Belum siap'}</dd></div>
			</dl>
			<p class="mt-2 text-[11px] text-neutral-600">
				Alur singkat: siapkan Events dan Calibration, buka display, pilih mode di Control Room, Arm, lalu jalankan seremoni. Emergency Stop dan Reset selalu tersedia di Control Room.
			</p>
		</section>
	</div>
</div>
