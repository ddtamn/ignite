import type { AudioCueId } from '../domain/types';

const CUE_FILES: Record<AudioCueId, string> = {
	'zone-enter': '/audio/zone-enter.wav',
	'zone-exit': '/audio/zone-exit.wav',
	'hold-complete': '/audio/hold-complete.wav',
	'countdown-tick': '/audio/countdown-tick.wav',
	'launch-impact': '/audio/launch-impact.wav',
	reveal: '/audio/reveal.wav'
};

type PlayableCue = AudioCueId | 'cancel' | 'emergency-stop' | 'reset';

/**
 * Display-side Web Audio runtime. No audio is played before a user gesture unlocks
 * the AudioContext. Failures stay silent and never block the ceremony.
 */
export class AudioEngine {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private buffers = new Map<AudioCueId, AudioBuffer>();
	private active = new Set<AudioBufferSourceNode>();
	private unlocked = false;
	private enabled = true;
	private volume = 0.8;
	private loading: Promise<void> | null = null;
	private loadFailed = new Set<AudioCueId>();

	get isUnlocked(): boolean {
		return this.unlocked;
	}

	async unlock(): Promise<boolean> {
		try {
			if (!this.ctx) {
				const Ctor: typeof AudioContext | undefined =
					window.AudioContext ??
					(window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
				if (!Ctor) return false;
				this.ctx = new Ctor();
				this.master = this.ctx.createGain();
				this.master.gain.value = this.enabled ? this.volume : 0;
				this.master.connect(this.ctx.destination);
			}
			if (this.ctx.state !== 'running') await this.ctx.resume();
			this.unlocked = this.ctx.state === 'running' || this.ctx.state === 'suspended';
			if (this.ctx.state === 'running') this.unlocked = true;
			if (!this.loading) this.loading = this.loadAll();
			await this.loading.catch(() => {});
			return this.unlocked;
		} catch {
			this.unlocked = false;
			return false;
		}
	}

	private async loadAll(): Promise<void> {
		if (!this.ctx) return;
		const ctx = this.ctx;
		await Promise.all(
			(Object.entries(CUE_FILES) as [AudioCueId, string][]).map(async ([cue, url]) => {
				if (this.buffers.has(cue) || this.loadFailed.has(cue)) return;
				try {
					const response = await fetch(url, { cache: 'force-cache' });
					if (!response.ok) throw new Error(`HTTP ${response.status}`);
					const data = await response.arrayBuffer();
					const buffer = await ctx.decodeAudioData(data);
					this.buffers.set(cue, buffer);
				} catch {
					this.loadFailed.add(cue);
				}
			})
		);
	}

	setEnabled(enabled: boolean): void {
		this.enabled = enabled;
		if (!enabled) this.stopAll(120);
		this.applyVolume();
	}

	setVolume(volume: number): void {
		this.volume = Math.max(0, Math.min(1, volume));
		this.applyVolume();
	}

	private applyVolume(): void {
		if (!this.master || !this.ctx) return;
		const now = this.ctx.currentTime;
		this.master.gain.cancelScheduledValues(now);
		this.master.gain.setTargetAtTime(this.enabled ? this.volume : 0, now, 0.02);
	}

	play(cue: PlayableCue): void {
		if (!this.unlocked || !this.ctx || !this.master || !this.enabled) return;
		if (cue === 'cancel' || cue === 'emergency-stop' || cue === 'reset') return;
		const buffer = this.buffers.get(cue);
		if (!buffer) return;
		try {
			const source = this.ctx.createBufferSource();
			source.buffer = buffer;
			source.connect(this.master);
			this.active.add(source);
			source.onended = () => {
				this.active.delete(source);
				try {
					source.disconnect();
				} catch {
					// already disconnected
				}
			};
			source.start();
		} catch {
			// silent fallback: never block visuals
		}
	}

	stopAll(fadeMs = 200): void {
		const ctx = this.ctx;
		const master = this.master;
		if (!ctx || !master) return;
		const sources = [...this.active];
		const now = ctx.currentTime;
		const fade = Math.max(0, fadeMs) / 1000;
		try {
			master.gain.cancelScheduledValues(now);
			master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
			master.gain.linearRampToValueAtTime(0, now + fade);
		} catch {
			// ignore ramp error
		}
		const stopAt = now + fade + 0.02;
		for (const source of sources) {
			try {
				source.stop(stopAt);
			} catch {
				// already stopped
			}
		}
		this.active.clear();
		window.setTimeout(() => this.applyVolume(), Math.round(fade * 1000) + 40);
	}

	dispose(): void {
		this.stopAll(40);
		for (const source of this.active) {
			try {
				source.stop();
			} catch {
				// ignore
			}
		}
		this.active.clear();
		if (this.ctx) {
			void this.ctx.close().catch(() => {});
			this.ctx = null;
			this.master = null;
		}
		this.unlocked = false;
	}
}
