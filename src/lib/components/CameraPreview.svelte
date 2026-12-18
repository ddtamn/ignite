<script lang="ts">
	import { onMount } from 'svelte';
	import { getOperatorRuntime } from '#lib/operator/context.js';
	import {
		applyVideoTransform,
		drawOverlay,
		drawPreviewBackground
	} from '#lib/tracking/preview-draw.js';
	import { processedDimensions } from '#lib/tracking/geometry.js';

	let {
		showOverlay = true,
		showInteractionRect = true,
		label = 'Preview kamera'
	}: { showOverlay?: boolean; showInteractionRect?: boolean; label?: string } = $props();

	const runtime = getOperatorRuntime();
	let canvas: HTMLCanvasElement | null = null;
	let rafId = 0;
	let loopActive = false;
	let remotePreviewImage: HTMLImageElement | null = null;
	let remotePreviewImageUrl: string | null = null;

	function draw(): void {
		const el = canvas;
		if (!el) return;
		const ctx = el.getContext('2d');
		if (!ctx) return;
		const calibration = runtime.calibration;
		const settings = runtime.cameraSettings;
		const status = runtime.providerStatus;
		const simulated = runtime.providerMode === 'demo';
		const video = runtime.getVideoElement();
		const remotePreviewUrl = runtime.remotePreviewUrl;
		if (!video && remotePreviewUrl && remotePreviewUrl !== remotePreviewImageUrl) {
			remotePreviewImageUrl = remotePreviewUrl;
			remotePreviewImage = new Image();
			remotePreviewImage.src = remotePreviewUrl;
		}
		let rawW = settings.width || 1280;
		let rawH = settings.height || 720;
		if (video) {
			rawW = video.videoWidth || status.actualWidth || rawW;
			rawH = video.videoHeight || status.actualHeight || rawH;
		} else if (remotePreviewImage?.naturalWidth) {
			rawW = remotePreviewImage.naturalWidth;
			rawH = remotePreviewImage.naturalHeight;
		}
		const dims = processedDimensions(rawW, rawH, settings.rotation);
		const procW = dims.width || 1280;
		const procH = dims.height || 720;
		if (el.width !== procW || el.height !== procH) {
			el.width = procW;
			el.height = procH;
		}
		if (video && video.readyState >= 2 && video.videoWidth > 0) {
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.fillStyle = '#0A0A0B';
			ctx.fillRect(0, 0, procW, procH);
			applyVideoTransform(ctx, settings, video.videoWidth, video.videoHeight);
			try {
				ctx.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
			} catch {
				// transient draw failure while stream starts or stops
			}
			ctx.setTransform(1, 0, 0, 1, 0, 0);
		} else if (remotePreviewUrl && remotePreviewImage?.complete && remotePreviewImage.naturalWidth > 0) {
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.fillStyle = '#0A0A0B';
			ctx.fillRect(0, 0, procW, procH);
			applyVideoTransform(ctx, settings, rawW, rawH);
			try {
				ctx.drawImage(remotePreviewImage, 0, 0, rawW, rawH);
			} catch {
				// Preview thumbnails are transient and may be replaced while the canvas draws.
			}
			ctx.setTransform(1, 0, 0, 1, 0, 0);
		} else {
			drawPreviewBackground(ctx, procW, procH, simulated);
		}
		if (showOverlay && calibration) {
			drawOverlay(ctx, {
				width: procW,
				height: procH,
				interactionRect: calibration.interactionRect,
				pipeline: runtime.lastPipeline,
				showSkeleton: true,
				showPalmCenter: true,
				showLabels: true,
				showInteractionRect
			});
		}
	}

	function loop(): void {
		if (!loopActive) return;
		draw();
		rafId = requestAnimationFrame(loop);
	}

	onMount(() => {
		loopActive = true;
		rafId = requestAnimationFrame(loop);
		return () => {
			loopActive = false;
			cancelAnimationFrame(rafId);
		};
	});
</script>

<canvas bind:this={canvas} class="block h-full w-full" aria-label={label} data-testid="camera-preview-canvas"></canvas>
