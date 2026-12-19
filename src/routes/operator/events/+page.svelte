<script lang="ts">
	import { Badge, Button, Dialog } from 'kumo-svelte';
	import { onMount } from 'svelte';
	import type { EventProfile } from '#lib/domain/types.js';
	import { SHOWCASE_EVENT_PRESETS, type ShowcasePresetId } from '#lib/domain/showcase-presets.js';
	import type { ImportedBundle } from '#lib/persistence/transfer.js';
	import { getOperatorRuntime } from '#lib/operator/context.js';

	const runtime = getOperatorRuntime();

	let selectedId = $state<string | null>(null);
	let draft = $state<EventProfile | null>(null);
	let dirty = $state(false);
	let saving = $state(false);
	let statusMessage = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);
	let newEventName = $state('');
	let selectedShowcasePreset = $state<ShowcasePresetId>('signature');
	let deleteTarget = $state<EventProfile | null>(null);
	let deleteOpen = $state(false);
	let importCandidate = $state<{ fileName: string; bundle: ImportedBundle } | null>(null);
	let importError = $state<string | null>(null);
	let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
	let fileInput: HTMLInputElement | null = null;

	const selected = $derived(runtime.events.find((item) => item.id === selectedId) ?? null);
	const isActive = $derived(selectedId !== null && runtime.activeEvent?.id === selectedId);
	const canManage = $derived(runtime.ceremonyState.name === 'READY');

	function attachFileInput(node: HTMLInputElement): () => void {
		fileInput = node;
		return () => {
			if (fileInput === node) fileInput = null;
		};
	}

	onMount(() => {
		let cancelled = false;
		void runtime.init().then(() => {
			if (cancelled) return;
			const initialId = runtime.activeEvent?.id ?? runtime.events[0]?.id ?? null;
			if (initialId) loadSelected(initialId);
			else if (runtime.initError) errorMessage = runtime.initError;
		});
		return () => {
			cancelled = true;
			flushAutosave();
		};
	});

	function loadSelected(id: string): void {
		flushAutosave();
		selectedId = id;
		const source = runtime.events.find((item) => item.id === id);
		draft = source ? structuredClone($state.snapshot(source)) : null;
		dirty = false;
		errorMessage = null;
		statusMessage = null;
	}

	function markDirty(): void {
		dirty = true;
		statusMessage = null;
		scheduleAutosave();
	}

	function scheduleAutosave(): void {
		if (autosaveTimer) clearTimeout(autosaveTimer);
		autosaveTimer = setTimeout(() => {
			autosaveTimer = null;
			if (dirty) void saveDraft(true);
		}, 700);
	}

	function flushAutosave(): void {
		if (autosaveTimer) {
			clearTimeout(autosaveTimer);
			autosaveTimer = null;
		}
	}

	async function saveDraft(autosave = false): Promise<void> {
		if (!draft || !selectedId) return;
		if (!draft.name.trim()) {
			errorMessage = 'Nama event wajib diisi.';
			return;
		}
		saving = true;
		errorMessage = null;
		const result = await runtime.updateEvent(selectedId, draft);
		saving = false;
		if (!result.ok) {
			errorMessage = result.error ?? 'Gagal menyimpan event.';
			return;
		}
		dirty = false;
		const saved = runtime.events.find((item) => item.id === selectedId);
		if (saved) draft = structuredClone($state.snapshot(saved));
		statusMessage = autosave ? 'Tersimpan otomatis.' : 'Event tersimpan.';
	}

	async function createEvent(): Promise<void> {
		if (!newEventName.trim()) {
			errorMessage = 'Isi nama event baru.';
			return;
		}
		const created = await runtime.createEvent(newEventName.trim());
		if (!created) {
			errorMessage = runtime.errorMessage ?? 'Gagal membuat event.';
			return;
		}
		newEventName = '';
		errorMessage = null;
		loadSelected(created.id);
		statusMessage = 'Event baru dibuat. Aktifkan bila siap dipakai.';
	}

	async function addShowcasePreset(): Promise<void> {
		const created = await runtime.createShowcaseEvent(selectedShowcasePreset);
		if (!created) {
			errorMessage = runtime.errorMessage ?? 'Gagal menambahkan showcase.';
			return;
		}
		errorMessage = null;
		loadSelected(created.id);
		statusMessage = `Showcase ditambahkan: ${created.name}. Event lama tidak diubah.`;
	}

	async function duplicateSelected(): Promise<void> {
		if (!selectedId) return;
		const copy = await runtime.duplicateEvent(selectedId);
		if (!copy) {
			errorMessage = runtime.errorMessage ?? 'Gagal menduplikasi event.';
			return;
		}
		errorMessage = null;
		loadSelected(copy.id);
		statusMessage = `Salinan dibuat: ${copy.name}.`;
	}

	function askDelete(): void {
		if (!selected) return;
		deleteTarget = selected;
		deleteOpen = true;
	}

	async function confirmDelete(): Promise<void> {
		if (!deleteTarget) return;
		const id = deleteTarget.id;
		deleteOpen = false;
		deleteTarget = null;
		flushAutosave();
		const result = await runtime.deleteEvent(id);
		if (!result.ok) {
			errorMessage = result.error ?? 'Gagal menghapus event.';
			return;
		}
		errorMessage = null;
		dirty = false;
		draft = null;
		selectedId = runtime.activeEvent?.id ?? runtime.events[0]?.id ?? null;
		const next = runtime.events.find((item) => item.id === selectedId);
		draft = next ? structuredClone($state.snapshot(next)) : null;
		statusMessage = 'Event dihapus.';
	}

	async function makeActive(): Promise<void> {
		if (!selectedId) return;
		flushAutosave();
		if (dirty || saving) {
			await saveDraft();
			if (dirty) return;
		}
		const result = await runtime.selectEvent(selectedId);
		if (!result.ok) {
			errorMessage = result.error ?? 'Gagal memilih event.';
			return;
		}
		errorMessage = null;
		statusMessage = 'Event aktif diganti. Display memuat event baru.';
	}

	async function exportActive(): Promise<void> {
		errorMessage = null;
		const result = await runtime.exportActiveBundle();
		if (!result.ok) {
			errorMessage = result.error ?? 'Gagal mengekspor bundle.';
			return;
		}
		statusMessage = 'Bundle .weblwk untuk event aktif diunduh.';
	}

	async function handleImportFile(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		importError = null;
		importCandidate = null;
		const result = await runtime.parseImportFile(file);
		if (!result.ok) {
			importError = result.error;
			return;
		}
		importCandidate = { fileName: file.name, bundle: result.bundle };
	}

	async function confirmImport(): Promise<void> {
		if (!importCandidate) return;
		const result = await runtime.commitImport(importCandidate.bundle);
		if (!result.ok || !result.eventId) {
			importError = result.error ?? 'Gagal mengimpor bundle.';
			return;
		}
		const importedId = result.eventId;
		importCandidate = null;
		importError = null;
		errorMessage = null;
		loadSelected(importedId);
		statusMessage = 'Bundle diimpor sebagai event baru. Periksa lalu aktifkan bila siap.';
	}
</script>

<svelte:head>
	<title>Events | Ignite</title>
</svelte:head>

<div class="space-y-3">
	<div class="flex flex-wrap items-end justify-between gap-3">
		<div>
			<h1 class="text-lg font-semibold tracking-tight">Events</h1>
			<p class="text-xs text-neutral-600">
				Kelola profil event, pilih event aktif, dan pindahkan acara lewat file .weblwk.
			</p>
		</div>
		<div class="flex flex-wrap items-center gap-1.5">
			<Button size="base" class="h-8 text-[13px]" variant="secondary" data-testid="events-export" onclick={exportActive}>
				Export .weblwk (aktif)
			</Button>
			<Button
				size="base"
				class="h-8 text-[13px]"
				variant="secondary"
				data-testid="events-import"
				onclick={() => fileInput?.click()}
			>
				Import .weblwk
			</Button>
			<input
					{@attach attachFileInput}
				type="file"
				accept=".weblwk,.zip,application/zip"
				class="hidden"
				data-testid="events-import-input"
				onchange={handleImportFile}
			/>
		</div>
	</div>

	{#if errorMessage}
		<div class="border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">{errorMessage}</div>
	{/if}
	{#if importError}
		<div class="border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">{importError}</div>
	{/if}
	{#if statusMessage}
		<div class="border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900" role="status">{statusMessage}</div>
	{/if}

	{#if importCandidate}
		<section class="border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="import-preview">
			<h2 class="text-sm font-semibold">Pratinjau import: {importCandidate.fileName}</h2>
			<dl class="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-4">
				<div><dt class="text-amber-800">Nama event</dt><dd class="font-medium">{importCandidate.bundle.event.name}</dd></div>
				<div><dt class="text-amber-800">Jumlah zone</dt><dd class="font-medium">{importCandidate.bundle.event.ceremony.zoneCount}</dd></div>
				<div><dt class="text-amber-800">Asset</dt><dd class="font-medium">{importCandidate.bundle.assets.length} file</dd></div>
				<div><dt class="text-amber-800">Ukuran total</dt><dd class="font-medium">{(importCandidate.bundle.totalBytes / 1024).toFixed(1)} KB</dd></div>
				<div><dt class="text-amber-800">Kalibrasi</dt><dd class="font-medium">{importCandidate.bundle.calibration ? 'Termasuk' : 'Tidak ada, pakai default'}</dd></div>
				<div><dt class="text-amber-800">Schema</dt><dd class="font-medium">v{importCandidate.bundle.manifest.schemaVersion}</dd></div>
			</dl>
			{#if runtime.events.some((item) => item.id === importCandidate?.bundle.event.id)}
				<p class="mt-2 text-xs">ID event sudah dipakai. Import akan membuat event baru dengan ID baru.</p>
			{/if}
			<div class="mt-2 flex gap-2">
				<Button size="sm" variant="primary" data-testid="import-confirm" onclick={confirmImport}>Import sebagai event baru</Button>
				<Button size="sm" variant="secondary" onclick={() => (importCandidate = null)}>Batal</Button>
			</div>
		</section>
	{/if}

	<div class="grid gap-3 lg:grid-cols-[260px_minmax(0,1fr)]">
		<aside class="border border-neutral-200 bg-white p-3">
			<h2 class="text-sm font-semibold">Daftar event</h2>
			{#if runtime.events.length === 0}
				<p class="mt-2 text-xs text-neutral-600">Belum ada event. Buat event baru atau impor file .weblwk.</p>
			{:else}
				<ul class="mt-2 space-y-1" data-testid="event-list">
					{#each runtime.events as item (item.id)}
						<li>
							<button
								type="button"
								class="w-full cursor-pointer rounded-md border px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 {item.id === selectedId
									? 'border-neutral-900 bg-neutral-900 text-white'
									: 'border-transparent hover:bg-neutral-100'}"
								data-testid={`event-row-${item.id}`}
								onclick={() => loadSelected(item.id)}
							>
								<span class="block truncate font-semibold">{item.name}</span>
								<span class="mt-0.5 flex items-center gap-1.5">
									<span class="{item.id === selectedId ? 'text-neutral-300' : 'text-neutral-600'}">
										{item.ceremony.zoneCount} zone, {item.ceremony.activationMode}
									</span>
									{#if runtime.activeEvent?.id === item.id}
										<span class="rounded bg-amber-200 px-1 text-[10px] font-semibold text-neutral-900">AKTIF</span>
									{/if}
								</span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}

			<div class="mt-4 border-t border-neutral-200 pt-3">
				<label class="block text-xs font-medium text-neutral-700">
					Event baru
					<input
						type="text"
						maxlength="120"
						class="mt-1 h-8 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						placeholder="Nama event"
						bind:value={newEventName}
						data-testid="new-event-name"
					/>
				</label>
				<Button size="sm" class="mt-1.5" variant="secondary" data-testid="new-event-create" onclick={createEvent}>
					Buat event
				</Button>
			</div>
			<div class="mt-4 border-t border-neutral-200 pt-3">
				<label class="block text-xs font-medium text-neutral-700">
					Showcase preset
					<select
						class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						bind:value={selectedShowcasePreset}
						data-testid="showcase-preset"
					>
						{#each SHOWCASE_EVENT_PRESETS as preset (preset.id)}
							<option value={preset.id}>{preset.name}</option>
						{/each}
					</select>
				</label>
				<p class="mt-1 text-[11px] text-neutral-600">
					Menambahkan event baru yang bisa diedit, diduplikasi, dicoba di Demo Mode, dan diekspor.
				</p>
				<Button
					size="sm"
					class="mt-1.5"
					variant="secondary"
					data-testid="showcase-add"
					onclick={addShowcasePreset}
				>
					Tambahkan showcase
				</Button>
			</div>
		</aside>

		<section class="border border-neutral-200 bg-white p-4">
			{#if !draft}
				<div class="py-8 text-center text-sm text-neutral-600">
					Belum ada event yang dipilih. Buat event baru atau impor file .weblwk.
				</div>
			{:else}
				<div class="flex flex-wrap items-center justify-between gap-2">
					<div class="flex items-center gap-2">
						<h2 class="text-sm font-semibold">Editor event</h2>
						{#if isActive}
							<Badge variant="warning">Event aktif</Badge>
						{:else}
							<Badge variant="neutral">Bukan event aktif</Badge>
						{/if}
						{#if saving}
							<span class="text-[11px] text-neutral-600">Menyimpan...</span>
						{:else if dirty}
							<span class="text-[11px] text-amber-800">Perubahan belum tersimpan</span>
						{/if}
					</div>
					<div class="flex flex-wrap gap-1.5">
						<Button size="sm" variant="primary" disabled={!dirty || saving} data-testid="event-save" onclick={() => void saveDraft()}>
							Simpan
						</Button>
						<Button
							size="sm"
							variant="secondary"
							disabled={isActive || !canManage}
							data-testid="event-activate"
							onclick={makeActive}
						>
							Jadikan aktif
						</Button>
						<Button size="sm" variant="secondary" data-testid="event-duplicate" onclick={duplicateSelected}>
							Duplikat
						</Button>
						<Button size="sm" variant="secondary-destructive" data-testid="event-delete" onclick={askDelete}>
							Hapus
						</Button>
					</div>
				</div>
				{#if !canManage && !isActive}
					<p class="mt-1 text-[11px] text-neutral-600">Disarm seremoni dulu untuk mengganti event aktif.</p>
				{/if}
				{#if isActive && runtime.ceremonyState.name !== 'READY'}
					<p class="mt-1 text-[11px] text-amber-800">
						Event aktif sedang dipakai. Perubahan teks dan branding tetap tersimpan, perubahan konfigurasi seremoni ditolak saat tidak READY.
					</p>
				{/if}

				<div class="mt-3 grid gap-3 md:grid-cols-2">
					<label class="block text-xs font-medium text-neutral-700">
						Nama event
						<input
							type="text"
							maxlength="120"
							class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm"
							bind:value={draft.name}
							data-testid="event-name-input"
							oninput={markDirty}
						/>
					</label>
					<label class="block text-xs font-medium text-neutral-700">
						Organizer
						<input
							type="text"
							maxlength="120"
							class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm"
							bind:value={draft.organizer}
							oninput={markDirty}
						/>
					</label>
					<label class="block text-xs font-medium text-neutral-700 md:col-span-2">
						Subtitle
						<input
							type="text"
							maxlength="200"
							class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm"
							bind:value={draft.subtitle}
							oninput={markDirty}
						/>
					</label>
					<label class="block text-xs font-medium text-neutral-700">
						Tanggal event (opsional)
						<input
							type="date"
							class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm"
							bind:value={draft.eventDate}
							oninput={markDirty}
						/>
					</label>
					<div class="flex items-end">
						<p class="text-[11px] text-neutral-600">
							ID: <span class="font-mono">{draft.id}</span><br />
							Schema v{draft.schemaVersion}, dibuat {draft.createdAt.slice(0, 10)}
						</p>
					</div>
					<label class="block text-xs font-medium text-neutral-700 md:col-span-2">
						Headline reveal
						<input
							type="text"
							maxlength="120"
							class="mt-1 h-9 w-full rounded-md border border-neutral-300 bg-white px-2.5 text-sm"
							bind:value={draft.launch.headline}
							data-testid="event-headline-input"
							oninput={markDirty}
						/>
					</label>
					<label class="block text-xs font-medium text-neutral-700 md:col-span-2">
						Deskripsi reveal
						<textarea
							rows="2"
							maxlength="500"
							class="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm"
							bind:value={draft.launch.description}
							oninput={markDirty}
						></textarea>
					</label>
				</div>
				<p class="mt-3 text-[11px] text-neutral-600">
					Warna, logo, dan media diatur di Appearance. Pengaturan seremoni dan audio diatur di Ceremony. Perubahan tersimpan otomatis setelah berhenti mengetik.
				</p>
			{/if}
		</section>
	</div>
</div>

<Dialog
	bind:open={deleteOpen}
	title="Hapus event?"
	description={deleteTarget
		? `Event "${deleteTarget.name}" beserta kalibrasi dan asset terkait akan dihapus permanen dari penyimpanan lokal.`
		: ''}
>
	<div class="mt-4 flex justify-end gap-2">
		<Button size="base" variant="secondary" onclick={() => (deleteOpen = false)}>Batal</Button>
		<Button size="base" variant="destructive" data-testid="event-delete-confirm" onclick={confirmDelete}>
			Hapus event
		</Button>
	</div>
</Dialog>
