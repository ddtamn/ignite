<script lang="ts">
	import { onMount } from 'svelte';
	import type {
		CeremonyStateName,
		EventProfile,
		QualityLevel,
		RenderingQuality,
		ThemeId
	} from '#lib/domain/types.js';
	import type { DisplayZoneSnapshot } from '#lib/comms/protocol.js';
	import type { VideoStatus } from '#lib/media/video-status.js';
	import { planVideoPlayback } from '#lib/media/video-playback.js';
	import { createThemeRenderer } from '#lib/themes/registry.js';
	import type { RenderScene, StageScene } from '#lib/themes/types.js';

	let {
		event = null,
		state: ceremonyState = 'READY',
		zones = [],
		holdProgress = 0,
		holdComplete = false,
		awaitingOperatorConfirm = false,
		countdownRemainingMs,
		launchId,
		launchElapsedMs,
		revealElapsedMs,
		quality = 'balanced',
		safeStandby = false,
		preview = false,
		logoUrl = null,
		organizerLogoUrl = null,
		backgroundUrl = null,
		mediaUrl = null,
		mediaKind = null,
		videoFallback = false,
		audioEnabled = event?.audio.enabled ?? true,
		audioVolume = event?.audio.volume ?? 0.8,
		onVideoStatus,
		onVideoFailure,
		onVideoEnded,
		onPreviewVideoElement,
		onQualityChange,
		onRenderFrame
	}: {
		event?: EventProfile | null;
		state?: CeremonyStateName;
		zones?: DisplayZoneSnapshot[];
		holdProgress?: number;
		holdComplete?: boolean;
		awaitingOperatorConfirm?: boolean;
		countdownRemainingMs?: number;
		launchId?: string;
		launchElapsedMs?: number;
		revealElapsedMs?: number;
		quality?: RenderingQuality;
		safeStandby?: boolean;
		preview?: boolean;
		logoUrl?: string | null;
		organizerLogoUrl?: string | null;
		backgroundUrl?: string | null;
		mediaUrl?: string | null;
		mediaKind?: 'image' | 'video' | null;
		videoFallback?: boolean;
		audioEnabled?: boolean;
		audioVolume?: number;
		onVideoStatus?: (status: VideoStatus) => void;
		onVideoFailure?: (launchId: string, error: string) => void;
		onVideoEnded?: () => void;
		onPreviewVideoElement?: (element: HTMLVideoElement | null) => void;
		onQualityChange?: (quality: QualityLevel) => void;
		onRenderFrame?: (now: number) => void;
	} = $props();

	let container: HTMLDivElement | null = null;
	let canvas: HTMLCanvasElement | null = null;
	let videoElement = $state<HTMLVideoElement | null>(null);
	let ctx: CanvasRenderingContext2D | null = null;
	let renderer: (ReturnType<typeof createThemeRenderer>) | null = null;
	let rafId = 0;
	let resizeObserver: ResizeObserver | null = null;
	let cssWidth = 0;
	let cssHeight = 0;
	let cssDpr = 1;
	let launchAnchor: { id: string; start: number } | null = null;
	let revealAnchor: { key: string; start: number } | null = null;
	let adaptiveQuality = $state<QualityLevel>('balanced');
	const currentQuality = $derived.by<QualityLevel>(() =>
		quality === 'auto' ? adaptiveQuality : (quality as QualityLevel)
	);
	let frameAccumMs = 0;
	let frameSamples = 0;
	let adaptStartedAt = 0;
	let lastFrameTime = 0;
	let reducedMotion = false;
	let motionQuery: MediaQueryList | null = null;
	let motionListener: ((event: MediaQueryListEvent) => void) | null = null;
	let handledVideoLaunchId: string | null = null;
	let videoStatus = $state<VideoStatus>({ readiness: 'unconfigured' });
	const VIDEO_ENDED_LAUNCH_KEY = 'weblwk-video-ended-launch';

	const videoOnlyActive = $derived(
		!safeStandby &&
		!videoFallback &&
		mediaKind === 'video' &&
		ceremonyState === 'REVEALED' &&
		(preview ? Boolean(mediaUrl) : Boolean(launchId))
	);
	const videoFit = $derived(event?.launch.mediaFit ?? 'cover');

	const scene = $derived.by<StageScene>(() => {
		if (safeStandby) return 'standby';
		if (ceremonyState === 'ARMED' || ceremonyState === 'TRACKING' || ceremonyState === 'HOLDING' || ceremonyState === 'COUNTDOWN')
			return 'zones';
		if (ceremonyState === 'LAUNCHING') return 'launch';
		if (ceremonyState === 'REVEALED') return 'reveal';
		return 'standby';
	});

	const countdownNumber = $derived(
		ceremonyState === 'COUNTDOWN' && countdownRemainingMs !== undefined && countdownRemainingMs > 0
			? Math.ceil(countdownRemainingMs / 1000)
			: null
	);

	const zoneHint = $derived.by(() => {
		if (ceremonyState === 'ARMED') return 'Sistem siap. Tunjukkan telapak tangan terbuka.';
		if (ceremonyState === 'TRACKING') return 'Letakkan telapak tangan terbuka di dalam ring.';
		if (ceremonyState === 'HOLDING') {
			return 'Tahan posisi telapak tangan.';
		}
		return '';
	});


	const palette = $derived({
		background: event?.branding.backgroundColor ?? '#0A0A0B',
		accent: event?.branding.primaryAccent ?? '#F2C230',
		ink: event?.branding.secondaryAccent ?? '#F4F2EC',
		intensity: event?.theme.effectsIntensity ?? 0.7
	});

	const launchDurationMs = $derived(event?.ceremony.launchDurationMs ?? 5000);

	const qualityCap = (value: QualityLevel): number =>
		value === 'low' ? 1 : value === 'high' ? 2 : 1.5;

	function measure(): void {
		if (!container) return;
		const rect = container.getBoundingClientRect();
		cssWidth = Math.max(1, Math.round(rect.width));
		cssHeight = Math.max(1, Math.round(rect.height));
		cssDpr = Math.min(window.devicePixelRatio || 1, qualityCap(currentQuality));
		if (quality === 'auto' && !preview) cssDpr = Math.min(window.devicePixelRatio || 1, 1.5);
	}

	function buildRenderScene(now: number): { scene: RenderScene; launchElapsed?: number; revealElapsed?: number } {
		let launchElapsed: number | undefined;
		if (ceremonyState === 'LAUNCHING' && launchId) {
			const incoming = launchElapsedMs ?? 0;
			if (
				!launchAnchor ||
				launchAnchor.id !== launchId ||
				Math.abs(now - launchAnchor.start - incoming) > 250
			) {
				launchAnchor = { id: launchId, start: now - incoming };
			}
			launchElapsed = Math.max(0, now - launchAnchor.start);
		} else {
			launchAnchor = null;
		}

		let revealElapsed: number | undefined;
		if (ceremonyState === 'REVEALED') {
			const key = launchId ?? 'reveal';
			const incoming = revealElapsedMs ?? 0;
			if (
				!revealAnchor ||
				revealAnchor.key !== key ||
				Math.abs(now - revealAnchor.start - incoming) > 250
			) {
				revealAnchor = { key, start: now - incoming };
			}
			revealElapsed = Math.max(0, now - revealAnchor.start);
		} else {
			revealAnchor = null;
		}

		const renderScene: RenderScene = {
			scene: safeStandby ? 'safe' : scene,
			state: safeStandby ? 'SAFE' : ceremonyState,
			zones: zones.map((zone) => ({
				id: zone.id,
				x: zone.x,
				y: zone.y,
				radius: zone.radius,
				occupied: zone.occupied,
				...(zone.handPos ? { handPos: zone.handPos } : {})
			})),
			holdProgress,
			holdComplete,
			awaitingConfirm: awaitingOperatorConfirm,
			launchElapsedMs: launchElapsed,
			launchDurationMs,
			revealElapsedMs: revealElapsed
		};
		return { scene: renderScene, launchElapsed, revealElapsed };
	}

	function frame(now: number): void {
		rafId = requestAnimationFrame(frame);
		if (!canvas || !container || !ctx) return;
		const activeTheme = (event?.theme.themeId ?? 'signature') as ThemeId;
		if (renderer?.id !== activeTheme) {
			renderer?.dispose();
			renderer = createThemeRenderer(activeTheme);
			renderer.attachContext(ctx);
		}
		if (!renderer) return;
		if (!container) return;
		const rect = container.getBoundingClientRect();
		if (Math.round(rect.width) !== cssWidth || Math.round(rect.height) !== cssHeight) {
			measure();
		}
		const dprCap = qualityCap(currentQuality);
		const desiredDpr = preview ? 1 : Math.min(window.devicePixelRatio || 1, dprCap);
		const pixelW = Math.max(1, Math.round(cssWidth * desiredDpr));
		const pixelH = Math.max(1, Math.round(cssHeight * desiredDpr));
		if (canvas.width !== pixelW || canvas.height !== pixelH) {
			canvas.width = pixelW;
			canvas.height = pixelH;
			cssDpr = desiredDpr;
		}
		renderer.resize(cssWidth, cssHeight, cssDpr);

		const built = buildRenderScene(now);
		if (!videoOnlyActive && ceremonyState !== 'COUNTDOWN') {
			renderer.render(
				built.scene,
				reducedMotion ? 0 : now,
				{
					background: palette.background,
					accent: palette.accent,
					ink: palette.ink,
					intensity: palette.intensity
				},
				currentQuality
			);
			onRenderFrame?.(now);
		}

		const revealLayer = container.querySelector<HTMLDivElement>('.reveal-layer');
		if (revealLayer) {
			if (scene === 'launch') {
				const progress = Math.min(1, (built.launchElapsed ?? 0) / Math.max(1, launchDurationMs));
				const opacity = Math.max(0, Math.min(1, (progress - 0.66) / 0.26));
				revealLayer.style.opacity = String(opacity);
				revealLayer.style.transform = `translateY(${(1 - opacity) * 1.6}cqh)`;
			} else {
				revealLayer.style.opacity = '1';
				revealLayer.style.transform = 'translateY(0)';
			}
		}

		if (lastFrameTime > 0) {
			const delta = Math.min(100, now - lastFrameTime);
			frameAccumMs += delta;
			frameSamples += 1;
			if (adaptStartedAt === 0) adaptStartedAt = now;
			if (now - adaptStartedAt >= 3000 && frameSamples > 0) {
				const avg = frameAccumMs / frameSamples;
				frameAccumMs = 0;
				frameSamples = 0;
				adaptStartedAt = now;
				if (quality === 'auto' && avg > 22 && currentQuality !== 'low') {
					adaptiveQuality = currentQuality === 'high' ? 'balanced' : 'low';
					onQualityChange?.(adaptiveQuality);
				} else if (quality === 'auto' && currentQuality === 'low' && avg < 15) {
					adaptiveQuality = 'balanced';
					onQualityChange?.(adaptiveQuality);
				}
			}
		}
		lastFrameTime = now;
	}

	function setVideoStatus(next: VideoStatus): void {
		videoStatus = next;
		onVideoStatus?.({ ...next });
	}

	function sessionVideoLaunch(): string | null {
		try {
			return localStorage.getItem('weblwk-video-launch');
		} catch {
			return null;
		}
	}

	function saveSessionVideoLaunch(id: string): void {
		try {
			localStorage.setItem('weblwk-video-launch', id);
		} catch {
			// Storage may be disabled; the component-local guard still prevents duplicates.
		}
	}

	function completedVideoLaunch(): string | null {
		try {
			return localStorage.getItem(VIDEO_ENDED_LAUNCH_KEY);
		} catch {
			try {
				return sessionStorage.getItem(VIDEO_ENDED_LAUNCH_KEY);
			} catch {
				return null;
			}
		}
	}

	function saveCompletedVideoLaunch(id: string): void {
		try {
			localStorage.setItem(VIDEO_ENDED_LAUNCH_KEY, id);
		} catch {
			try {
				sessionStorage.setItem(VIDEO_ENDED_LAUNCH_KEY, id);
			} catch {
				// Storage may be disabled; the component-local guard still prevents duplicates.
			}
		}
	}

	function failVideo(launch: string, reason: string): void {
		videoElement?.pause();
		if (videoElement) videoElement.currentTime = 0;
		setVideoStatus({ ...videoStatus, readiness: 'error', error: reason });
		onVideoFailure?.(launch, reason);
	}

	function onVideoMetadata(): void {
		const video = videoElement;
		if (!video) return;
		setVideoStatus({
			readiness: video.readyState >= 2 ? 'ready' : 'loading',
			durationSec: Number.isFinite(video.duration) ? video.duration : undefined,
			width: video.videoWidth || undefined,
			height: video.videoHeight || undefined
		});
	}

	function onVideoCanPlay(): void {
		if (!videoElement || videoElement.videoWidth <= 0 || videoElement.videoHeight <= 0) return;
		setVideoStatus({
			readiness: 'ready',
			durationSec: Number.isFinite(videoElement.duration) ? videoElement.duration : undefined,
			width: videoElement.videoWidth,
			height: videoElement.videoHeight
		});
	}

	async function startVideoReveal(): Promise<void> {
		const video = videoElement;
		const id = launchId;
		if (
			preview ||
			ceremonyState !== 'REVEALED' ||
			!id ||
			!video ||
			videoStatus.readiness !== 'ready' ||
			videoFallback ||
			handledVideoLaunchId === id
		) return;

		const plan = planVideoPlayback({
			launchId: id,
			handledLaunchId: handledVideoLaunchId,
			persistedLaunchId: sessionVideoLaunch(),
			completedLaunchId: completedVideoLaunch(),
			revealElapsedMs: revealElapsedMs ?? 0,
			durationSec: video.duration
		});
		handledVideoLaunchId = id;
		if (plan.action === 'hold-final') {
			video.pause();
			video.currentTime = plan.atSec;
			return;
		}
		if (plan.action === 'ignore') return;

		video.volume = Math.max(0, Math.min(1, audioVolume));
		video.muted = !audioEnabled;
		const targetTime = plan.atSec;
		try {
			if (Math.abs(video.currentTime - targetTime) > 0.04) {
				video.currentTime = targetTime;
				await new Promise<void>((resolve, reject) => {
					const timeout = setTimeout(resolve, 2500);
					const finish = () => {
						clearTimeout(timeout);
						video.removeEventListener('seeked', finish);
						resolve();
					};
					video.addEventListener('seeked', finish, { once: true });
					video.addEventListener('error', () => reject(new Error('video-seek-failed')), { once: true });
				});
			}
			if (plan.action === 'start' || plan.action === 'resume') saveSessionVideoLaunch(id);
			await video.play();
		} catch (error) {
			const reason =
				error instanceof DOMException && error.name === 'NotAllowedError'
					? 'autoplay-blocked'
					: 'video-playback-failed';
			failVideo(id, reason);
		}
	}

	function attachContainer(node: HTMLDivElement): () => void {
		container = node;
		return () => {
			if (container === node) container = null;
		};
	}

	function attachCanvas(node: HTMLCanvasElement): () => void {
		canvas = node;
		return () => {
			if (canvas === node) canvas = null;
		};
	}

	function attachVideo(node: HTMLVideoElement): () => void {
		videoElement = node;
		onPreviewVideoElement?.(node);
		return () => {
			if (videoElement === node) videoElement = null;
			onPreviewVideoElement?.(null);
		};
	}

	function attachVideoPlaybackTrigger(_node: HTMLSpanElement): void {
		void startVideoReveal();
	}

	function attachVideoResetTrigger(_node: HTMLSpanElement): void {
		videoElement?.pause();
		if (videoElement && videoElement.currentTime !== 0) videoElement.currentTime = 0;
	}

	onMount(() => {
		if (!canvas || !container) return;
		if (typeof window.matchMedia === 'function') {
			motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
			reducedMotion = motionQuery.matches;
			motionListener = (event) => {
				reducedMotion = event.matches;
			};
			motionQuery.addEventListener('change', motionListener);
		}
		ctx = canvas.getContext('2d', { alpha: false });
		if (!ctx) return;
		renderer = createThemeRenderer(event?.theme.themeId ?? 'signature');
		renderer.attachContext(ctx);
		measure();
		canvas.width = Math.max(1, Math.round(cssWidth * cssDpr));
		canvas.height = Math.max(1, Math.round(cssHeight * cssDpr));
		resizeObserver = new ResizeObserver(() => measure());
		resizeObserver.observe(container);
		onQualityChange?.(currentQuality);
		rafId = requestAnimationFrame(frame);
		return () => {
			cancelAnimationFrame(rafId);
			resizeObserver?.disconnect();
			resizeObserver = null;
			if (motionQuery && motionListener) motionQuery.removeEventListener('change', motionListener);
			motionQuery = null;
			motionListener = null;
			renderer?.dispose();
			renderer = null;
			ctx = null;
		};
	});
</script>

<div
	{@attach attachContainer}
	class={[
		'stage',
		{ 'stage-preview': preview, 'video-reveal-active': videoOnlyActive, 'countdown-active': ceremonyState === 'COUNTDOWN' }
	]}
	data-scene={safeStandby ? 'safe' : scene}
	data-state={safeStandby ? 'SAFE' : ceremonyState}
	data-video-reveal={videoOnlyActive}
	data-theme={event?.theme.themeId ?? 'signature'}
	style:--stage-bg={palette.background}
	style:--stage-accent={palette.accent}
	style:--stage-ink={palette.ink}
>
	<canvas {@attach attachCanvas} class={['stage-canvas', { 'stage-canvas-hidden': videoOnlyActive }]} aria-hidden="true"></canvas>
	{#if backgroundUrl && !videoOnlyActive}
		<div class="stage-bg-image" style:background-image={`url("${backgroundUrl}")`} aria-hidden="true"></div>
	{/if}

	{#if mediaKind === 'video' && mediaUrl}
		<video
			{@attach attachVideo}
			class={['reveal-video', { 'video-visible': videoOnlyActive, 'video-contain': videoFit === 'contain' }]}
			src={mediaUrl}
			preload="auto"
			playsinline
			muted={preview || !audioEnabled}
			controls={false}
			loop={false}
			disablepictureinpicture
			tabindex="-1"
			aria-hidden={!videoOnlyActive}
			data-testid="reveal-video"
			onloadstart={() => setVideoStatus({ readiness: 'loading' })}
			onloadedmetadata={onVideoMetadata}
			onloadeddata={onVideoCanPlay}
			oncanplay={onVideoCanPlay}
			onended={() => {
				if (!preview && launchId) saveCompletedVideoLaunch(launchId);
				onVideoEnded?.();
			}}
			onerror={() => {
				const id = launchId;
				setVideoStatus({
					readiness: 'error',
					error: 'video-decode-failed',
					durationSec: Number.isFinite(videoElement?.duration) ? videoElement?.duration : undefined,
					width: videoElement?.videoWidth || undefined,
					height: videoElement?.videoHeight || undefined
				});
				if (!preview && ceremonyState === 'REVEALED' && id) onVideoFailure?.(id, 'video-decode-failed');
			}}
		></video>
	{/if}
	{#if !preview && videoOnlyActive && videoStatus.readiness === 'ready' && launchId}
		{#key launchId}
			<span class="stage-video-trigger" aria-hidden="true" {@attach attachVideoPlaybackTrigger}></span>
		{/key}
	{/if}
	{#if !preview && mediaKind === 'video' && mediaUrl && !videoOnlyActive}
		<span class="stage-video-trigger" aria-hidden="true" {@attach attachVideoResetTrigger}></span>
	{/if}

	{#if !videoOnlyActive}
	{#if safeStandby}
		<div class="layer safe-layer" data-testid="stage-safe">
			<p class="wordmark-small">ignite.</p>
			<p class="safe-title">Standby aman</p>
			<p class="safe-sub">Menunggu koneksi operator</p>
		</div>
	{:else if scene === 'standby'}
		<div class="layer standby-layer">
			{#if logoUrl}
				<img class="brand-logo" src={logoUrl} alt={event?.name ?? 'Logo event'} />
			{:else}
				<p class="wordmark">ignite.</p>
			{/if}
			{#if event}
				<h1 class="event-name">{event.name}</h1>
				{#if event.subtitle}
					<p class="event-subtitle">{event.subtitle}</p>
				{/if}
			{:else}
				<h1 class="event-name">Ignite</h1>
			{/if}
			{#if organizerLogoUrl}
				<img class="organizer-logo" src={organizerLogoUrl} alt={event?.organizer ?? 'Organizer logo'} />
			{/if}
		</div>
	{:else if scene === 'zones'}
		{#if ceremonyState === 'COUNTDOWN'}
			<div class="layer countdown-layer" data-testid="countdown-only" aria-live="polite">
				<p class="countdown countdown-focal tabular" data-testid="stage-countdown">{countdownNumber ?? 0}</p>
			</div>
		{:else}
			<div class="layer zones-layer">
				<p class="wordmark-small">ignite.</p>
				<p class="zone-hint" data-testid="stage-hint">{zoneHint}</p>
				<div
					class={['hold-meter', { 'hold-meter-hidden': ceremonyState === 'ARMED' }]}
					role="progressbar"
					aria-label="Hold progress"
					aria-valuemin="0"
					aria-valuemax="100"
					aria-valuenow={Math.round(holdProgress * 100)}
				>
					<div class="hold-fill" style:width="{Math.min(100, Math.max(0, holdProgress * 100))}%"></div>
				</div>
			</div>
		{/if}
	{:else if scene === 'launch' || scene === 'reveal'}
		<div class="layer reveal-layer" data-testid="stage-reveal">
			{#if logoUrl}
				<img class="reveal-logo" src={logoUrl} alt={event?.name ?? 'Logo event'} />
			{:else}
				<p class="wordmark-small reveal-wordmark">ignite.</p>
			{/if}
			<h1 class="headline">{event?.launch.headline ?? 'Every launch begins with a gesture.'}</h1>
			{#if event?.launch.description || event?.subtitle}
				<p class="event-subtitle reveal-subtitle">{event?.launch.description || event?.subtitle}</p>
			{/if}
			{#if organizerLogoUrl}
				<img class="organizer-logo reveal-organizer-logo" src={organizerLogoUrl} alt={event?.organizer ?? 'Organizer logo'} />
			{/if}
			{#if mediaUrl && mediaKind !== 'video'}
				<img class="reveal-media" src={mediaUrl} alt="Media reveal" />
			{/if}
		</div>
	{/if}
	{/if}
</div>

<style>
	.stage {
		position: relative;
		width: 100%;
		height: 100%;
		overflow: hidden;
		background: var(--stage-bg);
		color: var(--stage-ink);
		font-family: var(--font-display);
		container-type: size;
		isolation: isolate;
	}

	.video-reveal-active {
		background: #000;
	}

	.stage-preview {
		min-height: 0;
	}

	.stage-video-trigger {
		position: absolute;
		width: 0;
		height: 0;
		overflow: hidden;
		pointer-events: none;
	}

	.stage-canvas {
		position: absolute;
		inset: 0;
		z-index: 0;
		width: 100%;
		height: 100%;
		display: block;
	}

	.stage-canvas-hidden {
		visibility: hidden;
	}

	.countdown-active .stage-canvas {
		opacity: 0;
		transition: opacity 320ms ease;
	}

	.stage-bg-image {
		position: absolute;
		inset: 0;
		z-index: 1;
		background-size: cover;
		background-position: center;
		opacity: 0.32;
		pointer-events: none;
	}

	.layer {
		position: absolute;
		inset: 0;
		z-index: 2;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: 5cqh 8cqw;
		text-align: center;
		pointer-events: none;
	}

	.standby-layer {
		animation: stage-fade-in 800ms cubic-bezier(0.22, 1, 0.36, 1) both;
	}

	.safe-title {
		margin: 0;
		font-size: clamp(22px, 4.6cqh, 68px);
		font-weight: 500;
		letter-spacing: -0.03em;
		line-height: 1.05;
	}

	.safe-sub {
		margin: 1.8cqh 0 0;
		font-size: clamp(11px, 2.1cqh, 28px);
		color: color-mix(in srgb, var(--stage-ink) 62%, transparent);
		letter-spacing: 0.01em;
	}

	.brand-logo {
		height: 14cqh;
		width: auto;
		max-width: 42cqw;
		object-fit: contain;
	}

	.organizer-logo {
		display: block;
		width: auto;
		max-width: 24cqw;
		max-height: 5cqh;
		margin-top: 2.2cqh;
		object-fit: contain;
		opacity: 0.76;
	}

	.reveal-logo {
		height: 10cqh;
		width: auto;
		max-width: 32cqw;
		margin-bottom: 2.4cqh;
		object-fit: contain;
	}

	.reveal-media {
		margin-top: 2.8cqh;
		width: 46cqw;
		height: 26cqh;
		object-fit: contain;
	}

	.reveal-video {
		position: absolute;
		inset: 0;
		z-index: 3;
		width: 100%;
		height: 100%;
		object-fit: cover;
		background: #000;
		visibility: hidden;
		opacity: 0;
		pointer-events: none;
	}

	.reveal-video.video-visible {
		visibility: visible;
		opacity: 1;
	}

	.reveal-video.video-contain {
		object-fit: contain;
	}

	.wordmark {
		margin: 0;
		font-size: clamp(30px, 8.6cqh, 132px);
		font-weight: 600;
		letter-spacing: -0.045em;
		line-height: 1;
	}

	.wordmark-small {
		position: absolute;
		top: 5cqh;
		left: 5cqw;
		margin: 0;
		font-size: clamp(13px, 2.8cqh, 40px);
		font-weight: 600;
		letter-spacing: -0.03em;
		line-height: 1;
		opacity: 0.78;
	}

	.event-name {
		margin: 3.4cqh 0 0;
		max-width: 34ch;
		font-size: clamp(15px, 3.3cqh, 48px);
		font-weight: 500;
		letter-spacing: -0.02em;
		line-height: 1.15;
	}

	.event-subtitle {
		margin: 1.6cqh 0 0;
		max-width: 46ch;
		font-size: clamp(11px, 2.05cqh, 30px);
		font-weight: 400;
		line-height: 1.4;
		color: color-mix(in srgb, var(--stage-ink) 72%, transparent);
	}

	.zones-layer {
		justify-content: flex-end;
		padding-bottom: 6cqh;
	}

	.zone-hint {
		margin: 0;
		font-size: clamp(12px, 2.1cqh, 28px);
		font-weight: 450;
		letter-spacing: 0.01em;
		color: color-mix(in srgb, var(--stage-ink) 76%, transparent);
	}

	.countdown {
		margin: auto 0 0;
		font-size: clamp(72px, 34cqh, 420px);
		font-weight: 650;
		letter-spacing: -0.05em;
		line-height: 0.9;
		color: var(--stage-ink);
	}

	.countdown-layer {
		justify-content: center;
		animation: countdown-enter 360ms cubic-bezier(0.2, 0.7, 0.2, 1) both;
	}

	.countdown-focal {
		margin: 0;
		font-size: clamp(96px, 42cqh, 540px);
		font-weight: 600;
		letter-spacing: -0.06em;
		font-variant-numeric: tabular-nums;
		text-shadow: 0 0 0.18em color-mix(in srgb, var(--stage-ink) 16%, transparent);
	}

	.hold-meter {
		margin-top: 2.2cqh;
		width: min(42cqw, 620px);
		height: clamp(2px, 0.3cqh, 5px);
		background: color-mix(in srgb, var(--stage-ink) 18%, transparent);
		transition: opacity 200ms ease;
	}

	.hold-meter-hidden {
		opacity: 0;
	}

	.hold-fill {
		height: 100%;
		background: var(--stage-accent);
	}

	.reveal-layer {
		opacity: 0;
		will-change: opacity, transform;
	}

	.reveal-wordmark {
		top: 7cqh;
		left: 50%;
		transform: translateX(-50%);
		font-size: clamp(13px, 2.4cqh, 34px);
		opacity: 0.72;
	}

	.headline {
		margin: 0;
		max-width: 17ch;
		font-size: clamp(30px, 9.6cqh, 150px);
		font-weight: 600;
		letter-spacing: -0.04em;
		line-height: 1.02;
		text-wrap: balance;
	}

	.reveal-subtitle {
		margin-top: 2.6cqh;
	}

	.reveal-organizer-logo {
		position: absolute;
		right: 5cqw;
		bottom: 5cqh;
		max-width: 20cqw;
		max-height: 4cqh;
		margin: 0;
	}

	.stage[data-theme='corporate'] .wordmark {
		font-weight: 500;
		letter-spacing: -0.015em;
	}

	.stage[data-theme='corporate'] .event-name {
		max-width: 44ch;
		font-weight: 600;
		letter-spacing: 0;
	}

	.stage[data-theme='corporate'] .countdown-focal {
		font-size: clamp(88px, 36cqh, 440px);
		font-weight: 500;
		letter-spacing: 0.015em;
		text-shadow: none;
	}

	.stage[data-theme='corporate'] .headline {
		max-width: 23ch;
		font-weight: 500;
		letter-spacing: -0.025em;
	}

	.stage[data-theme='energy'] .wordmark {
		font-weight: 700;
		letter-spacing: -0.07em;
	}

	.stage[data-theme='energy'] .event-name {
		font-weight: 600;
		letter-spacing: -0.035em;
	}

	.stage[data-theme='energy'] .countdown-focal {
		color: var(--stage-accent);
		font-weight: 700;
		text-shadow: 0 0 0.22em color-mix(in srgb, var(--stage-accent) 24%, transparent);
	}

	.stage[data-theme='energy'] .headline {
		max-width: 15ch;
		font-weight: 700;
		letter-spacing: -0.055em;
		text-shadow: 0 0 0.12em color-mix(in srgb, var(--stage-accent) 16%, transparent);
	}

	@keyframes stage-fade-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	@keyframes countdown-enter {
		from {
			opacity: 0;
			transform: scale(0.96);
		}
		to {
			opacity: 1;
			transform: scale(1);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.standby-layer {
			animation: none;
		}

		.hold-meter {
			transition: none;
		}

		.countdown-active .stage-canvas {
			transition: none;
		}

		.countdown-layer {
			animation: none;
		}
	}
</style>
