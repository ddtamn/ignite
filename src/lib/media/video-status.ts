export type VideoReadiness = 'unconfigured' | 'loading' | 'ready' | 'error';

export interface VideoStatus {
	readiness: VideoReadiness;
	error?: string;
	durationSec?: number;
	width?: number;
	height?: number;
}

export function describeVideoError(code: string): string {
	switch (code) {
		case 'asset-missing':
			return 'Aset video event tidak ditemukan di penyimpanan lokal.';
		case 'autoplay-blocked':
			return 'Browser memblokir audio otomatis. Video Reveal dialihkan ke Native Reveal.';
		case 'video-seek-failed':
			return 'Browser tidak dapat memulihkan posisi video. Video Reveal dialihkan ke Native Reveal.';
		case 'video-playback-failed':
			return 'Playback video gagal. Video Reveal dialihkan ke Native Reveal.';
		default:
			return 'Browser tidak dapat membaca video. Periksa format atau ganti aset.';
	}
}
