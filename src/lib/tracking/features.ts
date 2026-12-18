export interface FeatureCheck {
	id: string;
	label: string;
	supported: boolean;
	required: boolean;
	note: string;
}

/**
 * Runtime feature detection for the live MediaPipe pipeline. Never assumes API support:
 * every capability is checked before start and reported in the diagnostics export.
 */
export function detectBrowserFeatures(): FeatureCheck[] {
	const hasWindow = typeof window !== 'undefined';
	const hasWorker = typeof Worker !== 'undefined';
	const hasImageBitmap = typeof createImageBitmap === 'function';
	const hasOffscreenCanvas = typeof OffscreenCanvas !== 'undefined';
	const hasVideoFrameCallback =
		hasWindow && typeof HTMLVideoElement !== 'undefined'
			? 'requestVideoFrameCallback' in HTMLVideoElement.prototype
			: false;
	const hasVideo = typeof HTMLVideoElement !== 'undefined';
	const hasMediaDevices =
		typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function';
	const hasWebAssembly = typeof WebAssembly !== 'undefined';

	let hasWebGL2 = false;
	if (hasWindow) {
		try {
			const canvas = document.createElement('canvas');
			hasWebGL2 =
				typeof canvas.getContext('webgl2') !== 'undefined' && canvas.getContext('webgl2') !== null;
		} catch {
			hasWebGL2 = false;
		}
	}
	const hasOffscreenTransfer =
		hasOffscreenCanvas &&
		typeof (OffscreenCanvas.prototype as unknown as { transferToImageBitmap?: unknown })
			.transferToImageBitmap === 'function';

	return [
		{
			id: 'worker',
			label: 'Web Worker (module)',
			supported: hasWorker,
			required: true,
			note: 'Inference MediaPipe berjalan di worker terpisah.'
		},
		{
			id: 'image-bitmap',
			label: 'createImageBitmap transferable',
			supported: hasImageBitmap || hasOffscreenTransfer,
			required: true,
			note: hasImageBitmap
				? 'Frame dikirim ke worker sebagai ImageBitmap transferable; backpressure satu frame.'
				: hasOffscreenTransfer
					? 'createImageBitmap tidak ada; fallback ke OffscreenCanvas.transferToImageBitmap.'
					: 'Tidak ada jalur transfer frame yang didukung.'
		},
		{
			id: 'video-frame-callback',
			label: 'requestVideoFrameCallback',
			supported: hasVideoFrameCallback,
			required: false,
			note: hasVideoFrameCallback
				? 'Capture memakai callback per frame video.'
				: 'Tidak ada; fallback ke requestAnimationFrame + cek video.currentTime.'
		},
		{
			id: 'video',
			label: 'HTMLVideoElement',
			supported: hasVideo,
			required: true,
			note: 'Preview dan sumber frame kamera.'
		},
		{
			id: 'media-devices',
			label: 'navigator.mediaDevices.getUserMedia',
			supported: hasMediaDevices,
			required: true,
			note: 'Izin kamera diminta hanya setelah Start Camera ditekan.'
		},
		{
			id: 'webassembly',
			label: 'WebAssembly',
			supported: hasWebAssembly,
			required: true,
			note: 'Runtime WASM MediaPipe dimuat dari /mediapipe/wasm.'
		},
		{
			id: 'webgl2',
			label: 'WebGL2 (kandidat GPU delegate)',
			supported: hasWebGL2,
			required: false,
			note: hasWebGL2
				? 'GPU delegate dicoba lebih dulu; status sebenarnya dilaporkan setelah inisialisasi.'
				: 'Tidak tersedia; worker langsung memakai CPU delegate.'
		}
	];
}

/** True when every required capability for live camera tracking is available. */
export function canRunLiveTracking(features: FeatureCheck[]): boolean {
	return features.every((feature) => !feature.required || feature.supported);
}
