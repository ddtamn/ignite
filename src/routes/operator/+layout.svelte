<script lang="ts">
	import { Badge, Button, Dialog } from 'kumo-svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { acquireOperatorRole, type OperatorRole } from '#lib/comms/operator-lock.js';
	import { setOperatorRuntime } from '#lib/operator/context.js';
	import { OperatorRuntime } from '#lib/operator/runtime.svelte.js';

	let { children } = $props();

	const runtime = new OperatorRuntime();
	setOperatorRuntime(runtime);

	let role = $state<'checking' | 'acquired' | 'blocked'>('checking');
	let lock: OperatorRole | null = null;
	let helpOpen = $state(false);
	let confirmOpen = $state(false);
	type OperatorColorMode = 'system' | 'light' | 'dark';
	let colorMode = $state<OperatorColorMode>('system');
	let systemPrefersDark = $state(false);
	const resolvedColorMode = $derived(
		colorMode === 'system' ? (systemPrefersDark ? 'dark' : 'light') : colorMode
	);
	let pendingConfirm = $state<{
		title: string;
		description: string;
		label: string;
		run: () => void;
	} | null>(null);

	const activePath = $derived(page.url.pathname);
	const navItems = [
		{ href: '/operator', label: 'Control Room', key: 'control' },
		{ href: '/operator/events', label: 'Events', key: 'events' },
		{ href: '/operator/appearance', label: 'Appearance', key: 'appearance' },
		{ href: '/operator/calibration', label: 'Calibration', key: 'calibration' },
		{ href: '/operator/ceremony', label: 'Ceremony', key: 'ceremony' },
		{ href: '/operator/diagnostics', label: 'Diagnostics', key: 'diagnostics' },
		{ href: '/operator/settings', label: 'Settings', key: 'settings' }
	];

	const shortcuts = [
		{ key: 'O', label: 'Buka display di window terpisah' },
		{ key: 'C', label: 'Start atau stop kamera' },
		{ key: 'A', label: 'Arm ceremony' },
		{ key: 'D', label: 'Disarm ceremony' },
		{ key: 'K', label: 'Start countdown (Manual)' },
		{ key: 'L', label: 'Trigger launch (wajib konfirmasi)' },
		{ key: 'Esc', label: 'Cancel countdown' },
		{ key: 'R', label: 'Reset ceremony' },
		{ key: 'E', label: 'Emergency stop' },
		{ key: '?', label: 'Buka daftar shortcut' }
	];

	const stateLabel = $derived(runtime.ceremonyState.name);
	const modeLabel = $derived(
		runtime.ceremonyState.mode === 'automatic'
			? 'Automatic'
			: runtime.ceremonyState.mode === 'assisted'
				? 'Assisted'
				: 'Manual'
	);
	const stateVariant = $derived.by(() => {
		const name = runtime.ceremonyState.name;
		if (name === 'ERROR') return 'error' as const;
		if (name === 'LAUNCHING' || name === 'REVEALED') return 'success' as const;
		if (name === 'HOLDING' || name === 'COUNTDOWN') return 'warning' as const;
		if (name === 'READY' || name === 'ARMED' || name === 'TRACKING') return 'info' as const;
		return 'neutral' as const;
	});

	function getConfirmOpen(): boolean {
		return confirmOpen;
	}

	function setConfirmOpen(value: boolean): void {
		confirmOpen = value;
		if (!value) pendingConfirm = null;
	}

	function openConfirm(title: string, description: string, label: string, run: () => void): void {
		pendingConfirm = { title, description, label, run };
		setConfirmOpen(true);
	}

	function runConfirm(): void {
		const action = pendingConfirm;
		setConfirmOpen(false);
		action?.run();
	}

	function applyColorMode(mode: 'light' | 'dark' = resolvedColorMode): void {
		document.documentElement.setAttribute('data-mode', mode);
		document.documentElement.style.colorScheme = mode;
	}

	function toggleColorMode(): void {
		colorMode = resolvedColorMode === 'dark' ? 'light' : 'dark';
		try {
			localStorage.setItem('weblwk-operator-theme', colorMode);
		} catch {
			// Keep the current in-memory choice when storage is unavailable.
		}
		applyColorMode(colorMode);
	}

	function isTypingTarget(target: EventTarget | null): boolean {
		if (!(target instanceof HTMLElement)) return false;
		const tag = target.tagName;
		return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
	}

	function anyDialogOpen(): boolean {
		return Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));
	}

	function handleKeydown(event: KeyboardEvent): void {
		if (!runtime.prefs.keyboardShortcuts) return;
		if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
		if (isTypingTarget(event.target)) return;
		const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
		if (key === '?') {
			if (!anyDialogOpen()) {
				event.preventDefault();
				helpOpen = true;
			}
			return;
		}
		if (anyDialogOpen()) return;
		const state = runtime.ceremonyState;
		switch (key) {
			case 'o':
				event.preventDefault();
				runtime.openDisplay();
				break;
			case 'c':
				event.preventDefault();
				if (runtime.providerStatus.state === 'running' || runtime.providerMode !== 'none') {
					void runtime.stopProvider();
				} else {
					void runtime.startLive();
				}
				break;
			case 'a':
				event.preventDefault();
				runtime.arm();
				break;
			case 'd':
				event.preventDefault();
				runtime.disarm();
				break;
			case 'k':
				event.preventDefault();
				if (state.mode === 'manual' && state.name === 'ARMED') {
					openConfirm(
						'Start countdown?',
						'Countdown manual akan berjalan lalu launch otomatis bila tidak dibatalkan.',
						'Start Countdown',
						() => runtime.startCountdown()
					);
				}
				break;
			case 'l':
				event.preventDefault();
				if (
					state.name === 'COUNTDOWN' ||
					(state.mode === 'manual' && state.name === 'ARMED')
				) {
					openConfirm(
						'Trigger launch sekarang?',
						`Launch untuk "${runtime.activeEvent?.name ?? 'event aktif'}" akan dimulai dan tidak dapat dibatalkan kecuali dengan Emergency Stop.`,
						'Trigger Launch',
						() => runtime.triggerLaunch()
					);
				}
				break;
			case 'Escape':
				if (state.name === 'COUNTDOWN') {
					event.preventDefault();
					runtime.cancelCountdown();
				}
				break;
			case 'r':
				event.preventDefault();
				if (state.name === 'REVEALED') {
					runtime.resetCeremony();
				} else if (['ARMED', 'TRACKING', 'HOLDING', 'COUNTDOWN'].includes(state.name)) {
					if (runtime.prefs.confirmResetActive) {
						openConfirm(
							'Reset ceremony?',
							'Seremoni aktif akan dihentikan dan kembali ke READY.',
							'Reset Ceremony',
							() => runtime.resetCeremony()
						);
					} else {
						runtime.resetCeremony();
					}
				}
				break;
			case 'e':
				event.preventDefault();
				runtime.emergencyStop();
				break;
		}
	}

	onMount(() => {
		let disposed = false;
		const systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
		systemPrefersDark = systemThemeQuery.matches;
		try {
			const saved = localStorage.getItem('weblwk-operator-theme');
			colorMode = saved === 'dark' || saved === 'light' ? saved : 'system';
		} catch {
			colorMode = 'system';
		}
		applyColorMode(colorMode === 'system' ? (systemPrefersDark ? 'dark' : 'light') : colorMode);
		const syncSystemTheme = (event: MediaQueryListEvent) => {
			systemPrefersDark = event.matches;
			if (colorMode === 'system') applyColorMode(event.matches ? 'dark' : 'light');
		};
		systemThemeQuery.addEventListener('change', syncSystemTheme);
		(async () => {
			const acquired = await acquireOperatorRole();
			if (disposed) {
				acquired.release();
				return;
			}
			if (!acquired.acquired) {
				role = 'blocked';
				return;
			}
			lock = acquired;
			await runtime.init();
			if (disposed) return;
			role = 'acquired';
		})();
		window.addEventListener('keydown', handleKeydown);
		return () => {
			disposed = true;
			systemThemeQuery.removeEventListener('change', syncSystemTheme);
			window.removeEventListener('keydown', handleKeydown);
			runtime.dispose();
			lock?.release();
			lock = null;
		};
	});
</script>

<svelte:head>
	<title>Operator | Ignite</title>
</svelte:head>

{#if role === 'checking'}
	<main class="flex min-h-screen items-center justify-center bg-neutral-50 text-neutral-700" data-operator-shell data-mode={resolvedColorMode}>
		<p class="text-sm">Memeriksa peran operator...</p>
	</main>
{:else if role === 'blocked'}
	<main class="flex min-h-screen items-center justify-center bg-neutral-50 px-6 text-neutral-900" data-operator-shell data-mode={resolvedColorMode}>
		<section class="max-w-md border border-neutral-300 bg-white p-6">
			<h1 class="text-lg font-semibold">Operator sudah terbuka di window lain</h1>
			<p class="mt-2 text-sm text-neutral-700">
				Hanya satu window operator yang boleh mengendalikan seremoni. Tutup window ini, lalu gunakan
				window operator yang sudah aktif.
			</p>
		</section>
	</main>
{:else}
	<div class="isolate flex min-h-screen bg-neutral-100 text-neutral-900" data-operator-shell data-mode={resolvedColorMode}>
		<aside class="flex w-44 shrink-0 flex-col border-r border-neutral-200 bg-white">
			<div class="border-b border-neutral-200 px-3 py-3">
				<p class="text-base font-semibold tracking-tight">ignite.</p>
				<p class="text-[11px] leading-tight text-neutral-600">Interactive Launch System</p>
			</div>
			<nav class="flex-1 px-2 py-2" aria-label="Navigasi operator">
				<ul class="space-y-0.5">
					{#each navItems as item (item.key)}
						{@const active =
							item.href === '/operator'
								? activePath === '/operator'
								: activePath.startsWith(item.href)}
						<li>
							<a
								href={item.href}
								aria-current={active ? 'page' : undefined}
								data-testid={`nav-${item.key}`}
								class="flex min-h-8 items-center rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors {active
									? 'bg-neutral-900 text-white'
									: 'text-neutral-700 hover:bg-neutral-100'}"
							>
								{item.label}
							</a>
						</li>
					{/each}
				</ul>
			</nav>
			<div class="border-t border-neutral-200 px-3 py-2 text-[11px] leading-snug text-neutral-600">
				<p>Alpha 0.1.0</p>
				<p>Display-owned runtime</p>
			</div>
		</aside>

		<div class="flex min-w-0 flex-1 flex-col">
			<header class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-neutral-200 bg-white px-4 py-2">
				<div class="mr-auto min-w-0">
					<p class="truncate text-[13px] font-semibold" data-testid="header-event-name">
						{runtime.activeEvent?.name ?? 'Memuat event...'}
					</p>
					<p class="truncate text-[11px] text-neutral-600">
						Event ID: {runtime.activeEvent?.id ?? '-'}
					</p>
				</div>
				<Badge variant="success">Operator aktif</Badge>
				<Badge variant={stateVariant} data-testid="header-state">{stateLabel}</Badge>
				<Badge variant="neutral" data-testid="header-mode">{modeLabel}</Badge>
				{#if runtime.providerMode === 'demo'}
					<Badge variant="warning" data-testid="header-demo">DEMO</Badge>
				{/if}
				<Badge
					variant={runtime.displayConnected ? 'success' : 'neutral'}
					appearance="dot"
					data-testid="header-display"
				>
					{runtime.displayConnected ? 'Display terhubung' : 'Display belum terhubung'}
				</Badge>
				<Button
					size="sm"
					variant="ghost"
					shape="square"
					aria-pressed={resolvedColorMode === 'dark'}
					aria-label={resolvedColorMode === 'dark' ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
					data-testid="theme-toggle"
					onclick={toggleColorMode}
				>
					{#if resolvedColorMode === 'dark'}
						<svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
							<circle cx="12" cy="12" r="3.5" />
							<path d="M12 2.5v2M12 19.5v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2.5 12h2M19.5 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" />
						</svg>
					{:else}
						<svg viewBox="0 0 24 24" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
							<path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.8 8.8 0 1 0 20.5 14.2Z" />
						</svg>
					{/if}
				</Button>
				<Button size="sm" variant="secondary" onclick={() => runtime.openDisplay()}>Open Display</Button>
				<Button
					size="sm"
					variant="ghost"
					aria-label="Bantuan shortcut keyboard"
					onclick={() => (helpOpen = true)}
				>
					?
				</Button>
			</header>

			{#if runtime.popupBlocked}
				<div class="border-b border-amber-300 bg-amber-50 px-4 py-2 text-[13px] text-amber-950" role="status">
					Popup diblokir browser. Buka /display secara manual di window baru pada monitor eksternal.
				</div>
			{/if}
			{#if runtime.initError}
				<div class="border-b border-red-300 bg-red-50 px-4 py-2 text-[13px] text-red-900" role="alert">
					Operator gagal dimuat: {runtime.initError}
				</div>
			{/if}

			<main class="min-w-0 flex-1 {runtime.prefs.density === 'compact' ? 'p-2.5' : 'p-4'}">
				{@render children()}
			</main>
		</div>
	</div>

	<Dialog
		bind:open={helpOpen}
		title="Keyboard shortcuts"
		description="Aktif hanya saat fokus tidak berada di input, select, atau dialog."
		size="lg"
	>
		<ul class="divide-y divide-neutral-200 text-sm">
			{#each shortcuts as item (item.key)}
				<li class="flex items-center justify-between gap-4 py-2">
					<span class="text-neutral-700">{item.label}</span>
					<kbd class="min-w-10 rounded border border-neutral-300 bg-neutral-50 px-2 py-0.5 text-center font-mono text-xs text-neutral-900">
						{item.key}
					</kbd>
				</li>
			{/each}
		</ul>
		<div class="mt-4 flex justify-end">
			<Button size="base" variant="secondary" onclick={() => (helpOpen = false)}>Tutup</Button>
		</div>
	</Dialog>

	<Dialog
		bind:open={getConfirmOpen, setConfirmOpen}
		title={pendingConfirm?.title ?? 'Konfirmasi'}
		description={pendingConfirm?.description ?? ''}
	>
		<div class="mt-4 flex justify-end gap-2">
			<Button
				size="base"
				variant="secondary"
				data-testid="shortcut-confirm-cancel"
				onclick={() => {
					setConfirmOpen(false);
				}}
			>
				Batal
			</Button>
			<Button size="base" variant="primary" data-testid="shortcut-confirm-ok" onclick={runConfirm}>
				{pendingConfirm?.label ?? 'Konfirmasi'}
			</Button>
		</div>
	</Dialog>
{/if}
