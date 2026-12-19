import type { QualityLevel } from '../domain/types';
import {
	clamp,
	clearCanvas,
	drawHandMarker,
	drawHoldArc,
	hexToRgba,
	seededRandom,
	smoothstep
} from './canvas-utils';
import type { RenderScene, RenderStyle, RenderZone, ThemeRenderer } from './types';

interface EnergyParticle {
	x: number;
	y: number;
	vx: number;
	vy: number;
	size: number;
	phase: number;
	seed: number;
}

const PARTICLE_COUNTS: Record<QualityLevel, number> = {
	low: 90,
	balanced: 180,
	high: 300
};

export class EnergyRenderer implements ThemeRenderer {
	readonly id = 'energy';
	private ctx: CanvasRenderingContext2D | null = null;
	private width = 0;
	private height = 0;
	private dpr = 1;
	private lastNow = 0;
	private particles: EnergyParticle[] = [];
	private zoneActivity = new Map<string, number>();

	constructor() {
		const random = seededRandom(0xe61e2026);
		this.particles = Array.from({ length: PARTICLE_COUNTS.high }, () => {
			const angle = random() * Math.PI * 2;
			const speed = 0.018 + random() * 0.055;
			return {
				x: random(),
				y: random(),
				vx: Math.cos(angle) * speed,
				vy: Math.sin(angle) * speed,
				size: 0.7 + random() * 1.8,
				phase: random() * Math.PI * 2,
				seed: random()
			};
		});
	}

	attachContext(ctx: CanvasRenderingContext2D): void {
		this.ctx = ctx;
	}

	resize(width: number, height: number, dpr: number): void {
		this.width = Math.max(1, width);
		this.height = Math.max(1, height);
		this.dpr = Math.max(0.5, dpr);
	}

	dispose(): void {
		this.particles = [];
		this.zoneActivity.clear();
		this.ctx = null;
	}

	render(scene: RenderScene, nowMs: number, style: RenderStyle, quality: QualityLevel): void {
		const ctx = this.ctx;
		if (!ctx) return;
		const dt = clamp((nowMs - this.lastNow) / 1000, 0, 0.05);
		this.lastNow = nowMs;
		const width = this.width;
		const height = this.height;
		const scale = clamp(Math.min(width, height) / 1080, 0.45, 1.8);
		clearCanvas(ctx, width, height, this.dpr, style.background);
		this.drawField(ctx, scene, style, nowMs);
		if (scene.state === 'COUNTDOWN') return;

		const count = Math.min(
			this.particles.length,
			Math.round(PARTICLE_COUNTS[quality] * clamp(0.5 + style.intensity * 0.55, 0.4, 1))
		);
		this.drawParticles(ctx, scene, style, count, scale, dt, nowMs);
		if (scene.scene === 'zones') this.drawZones(ctx, scene, style, dt, scale, nowMs);
		else if (scene.scene === 'launch') this.drawLaunch(ctx, scene, style, scale, nowMs);
	}

	private drawField(
		ctx: CanvasRenderingContext2D,
		scene: RenderScene,
		style: RenderStyle,
		nowMs: number
	): void {
		const width = this.width;
		const height = this.height;
		const active = scene.zones.filter((zone) => zone.occupied);
		const cx = active.length
			? (active.reduce((sum, zone) => sum + zone.x, 0) / active.length) * width
			: width / 2;
		const cy = active.length
			? (active.reduce((sum, zone) => sum + zone.y, 0) / active.length) * height
			: height / 2;
		const phase = Math.sin(nowMs * 0.00022) * 0.5 + 0.5;
		const strength =
			(scene.scene === 'zones' && active.length > 0 ? 0.095 : 0.026) * style.intensity;
		const radius = Math.max(width, height) * (0.25 + phase * 0.05);
		const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
		gradient.addColorStop(0, hexToRgba(style.accent, strength));
		gradient.addColorStop(0.55, hexToRgba(style.accent, strength * 0.28));
		gradient.addColorStop(1, hexToRgba(style.accent, 0));
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, width, height);
	}

	private drawParticles(
		ctx: CanvasRenderingContext2D,
		scene: RenderScene,
		style: RenderStyle,
		count: number,
		scale: number,
		dt: number,
		nowMs: number
	): void {
		const activeZones = scene.zones.filter((zone) => zone.occupied);
		const launch = scene.scene === 'launch';
		const progress = launch
			? clamp((scene.launchElapsedMs ?? 0) / Math.max(1, scene.launchDurationMs), 0, 1)
			: 0;
		const converge = launch ? smoothstep(0.04, 0.54, progress) : 0;
		const release = launch ? smoothstep(0.54, 0.98, progress) : 0;
		const centerX = 0.5;
		const centerY = 0.5;
		const drift = nowMs / 1000;
		ctx.save();
		ctx.fillStyle = style.accent;
		for (let index = 0; index < count; index++) {
			const particle = this.particles[index];
			const wave = Math.sin(drift * 0.8 + particle.phase + particle.x * 4) * 0.018;
			let ax = wave;
			let ay = Math.cos(drift * 0.65 + particle.phase + particle.y * 3) * 0.014;
			let x = particle.x;
			let y = particle.y;

			if (activeZones.length > 0 && scene.scene === 'zones' && particle.seed > 0.28) {
				const target = this.nearestZone(particle, activeZones);
				const dx = target.x - x;
				const dy = target.y - y;
				ax += dx * (0.08 + scene.holdProgress * 0.12);
				ay += dy * (0.08 + scene.holdProgress * 0.12);
			}

			if (launch && particle.seed > 0.16) {
				const dx = centerX - x;
				const dy = centerY - y;
				x += dx * converge * 0.14;
				y += dy * converge * 0.14;
				x += dx * release * particle.seed * 0.28;
				y += dy * release * particle.seed * 0.28;
				ax += dx * converge * 0.05;
				ay += dy * converge * 0.05;
			}

			particle.vx = (particle.vx + ax * dt) * 0.992;
			particle.vy = (particle.vy + ay * dt) * 0.992;
			x += particle.vx * dt;
			y += particle.vy * dt;
			if (x < -0.08) x += 1.16;
			if (x > 1.08) x -= 1.16;
			if (y < -0.08) y += 1.16;
			if (y > 1.08) y -= 1.16;
			particle.x = x;
			particle.y = y;

			const alphaBase = scene.scene === 'standby' ? 0.26 : scene.scene === 'safe' ? 0.14 : 0.48;
			const twinkle = 0.72 + Math.sin(drift * 1.1 + particle.phase) * 0.28;
			ctx.globalAlpha = clamp(
				alphaBase * style.intensity * twinkle * (1 - release * 0.36),
				0,
				0.72
			);
			const size = Math.max(1, particle.size * scale);
			ctx.beginPath();
			ctx.arc(particle.x * this.width, particle.y * this.height, size, 0, Math.PI * 2);
			ctx.fill();
		}
		ctx.restore();
	}

	private nearestZone(particle: EnergyParticle, zones: RenderZone[]): RenderZone {
		let nearest = zones[0];
		let distance = Number.POSITIVE_INFINITY;
		for (const zone of zones) {
			const dx = zone.x - particle.x;
			const dy = zone.y - particle.y;
			const next = dx * dx + dy * dy;
			if (next < distance) {
				distance = next;
				nearest = zone;
			}
		}
		return nearest;
	}

	private drawZones(
		ctx: CanvasRenderingContext2D,
		scene: RenderScene,
		style: RenderStyle,
		dt: number,
		scale: number,
		nowMs: number
	): void {
		for (const [index, zone] of scene.zones.entries()) {
			const current = this.zoneActivity.get(zone.id) ?? 0;
			const target = zone.occupied ? 1 : zone.inGrace ? 0.55 : 0;
			const activity = current + (target - current) * Math.min(1, dt * 7);
			this.zoneActivity.set(zone.id, activity);
			const cx = zone.x * this.width;
			const cy = zone.y * this.height;
			const radius = Math.max(24 * scale, zone.radius * this.height);
			const color = zone.occupied ? style.accent : style.ink;

			ctx.save();
			ctx.globalAlpha = 0.18 + activity * 0.46;
			ctx.strokeStyle = hexToRgba(color, 0.8);
			ctx.lineWidth = Math.max(1.2, (1.2 + activity * 1.2) * scale);
			ctx.beginPath();
			ctx.arc(cx, cy, radius, 0, Math.PI * 2);
			ctx.stroke();
			ctx.globalAlpha = 0.12 + activity * 0.2;
			ctx.beginPath();
			ctx.arc(cx, cy, radius * 0.68, 0, Math.PI * 2);
			ctx.stroke();

			if (zone.occupied) {
				const wave = (((nowMs / 1150 + index * 0.34) % 1) + 1) % 1;
				ctx.globalAlpha = (1 - wave) * 0.32 * style.intensity;
				ctx.lineWidth = Math.max(1, 1.6 * scale);
				ctx.beginPath();
				ctx.arc(cx, cy, radius * (1 + wave * 0.62), 0, Math.PI * 2);
				ctx.stroke();
			}

			if (zone.inGrace && !zone.occupied) {
				ctx.globalAlpha = 0.54;
				ctx.setLineDash([4 * scale, 7 * scale]);
				ctx.beginPath();
				ctx.arc(cx, cy, radius * 1.12, 0, Math.PI * 2);
				ctx.stroke();
				ctx.setLineDash([]);
			}
			drawHoldArc(
				ctx,
				cx,
				cy,
				radius * 1.16,
				scene.holdComplete ? 1 : scene.holdProgress,
				style.accent,
				Math.max(2, 2.5 * scale),
				zone.occupied ? 0.92 : 0
			);
			drawHandMarker(ctx, zone, this.width, this.height, style, scale);
			ctx.restore();
		}
	}

	private drawLaunch(
		ctx: CanvasRenderingContext2D,
		scene: RenderScene,
		style: RenderStyle,
		scale: number,
		nowMs: number
	): void {
		const progress = clamp(
			(scene.launchElapsedMs ?? 0) / Math.max(1, scene.launchDurationMs),
			0,
			1
		);
		const converge = smoothstep(0.04, 0.5, progress);
		const spread = smoothstep(0.48, 0.96, progress);
		const cx = this.width / 2;
		const cy = this.height / 2;
		const maxRadius = Math.max(this.width, this.height) * 0.75;
		ctx.save();
		ctx.strokeStyle = style.accent;
		ctx.lineWidth = Math.max(1.5, 2.2 * scale);
		for (let index = 0; index < 3; index++) {
			const pulse = (((progress * 2.4 + index / 3) % 1) + 1) % 1;
			const radius = maxRadius * pulse;
			ctx.globalAlpha = spread * (1 - pulse) * 0.56 * style.intensity;
			ctx.beginPath();
			ctx.arc(cx, cy, radius, 0, Math.PI * 2);
			ctx.stroke();
		}
		const rayAlpha = 0.1 + 0.26 * converge * (1 - spread);
		ctx.globalAlpha = rayAlpha * style.intensity;
		ctx.lineWidth = Math.max(1, scale);
		for (let index = 0; index < 16; index++) {
			const angle = (Math.PI * 2 * index) / 16 + nowMs * 0.000035;
			const inner = maxRadius * (0.08 + converge * 0.1);
			const outer = maxRadius * (0.28 + spread * 0.62);
			ctx.beginPath();
			ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
			ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
			ctx.stroke();
		}
		ctx.restore();
	}
}
