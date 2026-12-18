import type { QualityLevel } from '../domain/types';
import type { RenderScene, RenderStyle, RenderZone, StageScene, ThemeRenderer } from './types';

interface Particle {
	x: number;
	y: number;
	vx: number;
	vy: number;
	size: number;
	alpha: number;
	phase: number;
	seed: number;
}

const PARTICLE_COUNT: Record<QualityLevel, number> = {
	low: 350,
	balanced: 900,
	high: 1800
};

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
	const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

function seededRandom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state / 0xffffffff;
	};
}

/**
 * Signature theme: ink-black gallery, bone dust particles, thin rings with palm glyphs,
 * convergence launch curtain and a single warm accent. Canvas 2D baseline (ADR-0004).
 */
export class SignatureRenderer implements ThemeRenderer {
	readonly id = 'signature';
	private particles: Particle[] = [];
	private width = 0;
	private height = 0;
	private dpr = 1;
	private lastNow = 0;
	private zoneActivity = new Map<string, number>();
	private zoneAlpha = 0;
	private scene: StageScene = 'standby';
	private impactPulse = 0;
	private lastLaunchProgress = 0;
	private rng = seededRandom(0x5eed1234);
	private ctx: CanvasRenderingContext2D | null = null;

	constructor() {
		for (let i = 0; i < PARTICLE_COUNT.high; i++) {
			const rand = this.rng;
			const angle = rand() * Math.PI * 2;
			const speed = 0.004 + rand() * 0.012;
			this.particles.push({
				x: rand(),
				y: rand(),
				vx: Math.cos(angle) * speed,
				vy: Math.sin(angle) * speed,
				size: 0.7 + rand() * 1.8,
				alpha: 0.12 + rand() * 0.46,
				phase: rand() * Math.PI * 2,
				seed: rand()
			});
		}
	}

	resize(width: number, height: number, dpr: number): void {
		this.width = Math.max(1, width);
		this.height = Math.max(1, height);
		this.dpr = Math.max(0.5, dpr);
	}

	dispose(): void {
		this.particles = [];
		this.zoneActivity.clear();
	}

	render(scene: RenderScene, nowMs: number, style: RenderStyle, quality: QualityLevel): void {
		if (this.width <= 0 || this.height <= 0) return;
		const dt = clamp((nowMs - this.lastNow) / 1000, 0, 0.05);
		this.lastNow = nowMs;
		this.scene = scene.scene;

		const ctx = this.ctx;
		if (!ctx) return;
		const w = this.width;
		const h = this.height;
		ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
		ctx.fillStyle = style.background;
		ctx.fillRect(0, 0, w, h);
		ctx.globalAlpha = 1;

		const count = Math.min(
			this.particles.length,
			Math.round(PARTICLE_COUNT[quality] * clamp(0.5 + style.intensity * 0.65, 0.45, 1.15))
		);
		const scale = clamp(Math.min(w, h) / 1080, 0.35, 2.2);
		const launchProgress =
			scene.scene === 'launch' && scene.launchElapsedMs !== undefined
				? clamp(scene.launchElapsedMs / Math.max(1, scene.launchDurationMs), 0, 1)
				: 0;
		if (
			launchProgress > this.lastLaunchProgress &&
			launchProgress >= 0.52 &&
			launchProgress < 0.72
		) {
			this.impactPulse = Math.max(this.impactPulse, 1);
		}
		this.lastLaunchProgress = launchProgress;
		this.impactPulse = Math.max(0, this.impactPulse - dt * 2.6);

		this.drawVignette(ctx, w, h, style);
		this.drawParticles(ctx, scene, style, count, scale, dt, nowMs, launchProgress);
		this.drawImpact(ctx, w, h, style, launchProgress);
		this.drawCurtain(ctx, w, h, style, launchProgress);
		this.drawZones(ctx, scene, style, dt, scale);
		ctx.globalAlpha = 1;
		ctx.shadowBlur = 0;
	}

	attachContext(ctx: CanvasRenderingContext2D): void {
		this.ctx = ctx;
	}

	private drawVignette(
		ctx: CanvasRenderingContext2D,
		w: number,
		h: number,
		_style: RenderStyle
	): void {
		const gradient = ctx.createRadialGradient(
			w / 2,
			h * 0.48,
			Math.min(w, h) * 0.15,
			w / 2,
			h * 0.48,
			Math.max(w, h) * 0.72
		);
		gradient.addColorStop(0, 'rgba(10,10,11,0)');
		gradient.addColorStop(1, 'rgba(10,10,11,0.55)');
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, w, h);
	}

	private drawParticles(
		ctx: CanvasRenderingContext2D,
		scene: RenderScene,
		style: RenderStyle,
		count: number,
		scale: number,
		dt: number,
		nowMs: number,
		launchProgress: number
	): void {
		const w = this.width;
		const h = this.height;
		const t = nowMs / 1000;
		const occupied = scene.zones.filter((zone) => zone.occupied);
		const inZones = scene.scene === 'zones';
		const inLaunch = scene.scene === 'launch';
		const convergence = inLaunch ? smoothstep(0.02, 0.52, launchProgress) : 0;
		const released = inLaunch ? smoothstep(0.55, 0.98, launchProgress) : 0;
		const baseAlpha = scene.scene === 'standby' ? 0.62 : scene.scene === 'safe' ? 0.4 : 0.78;
		ctx.fillStyle = style.ink;

		for (let i = 0; i < count; i++) {
			const p = this.particles[i];
			const flow = Math.sin(p.x * 5.2 + t * 0.16 + p.phase) * Math.cos(p.y * 3.4 - t * 0.11);
			let ax = flow * 0.018;
			let ay = Math.cos(p.x * 2.8 - t * 0.13 + p.phase) * 0.012;
			let px = p.x;
			let py = p.y;
			let alpha = p.alpha * baseAlpha;
			let size = p.size;

			if (inZones && occupied.length > 0 && p.seed > 0.32) {
				let nearest: RenderZone = occupied[0];
				let best = Number.POSITIVE_INFINITY;
				for (const zone of occupied) {
					const dx = (zone.x - p.x) * (w / h);
					const dy = zone.y - p.y;
					const d = dx * dx + dy * dy;
					if (d < best) {
						best = d;
						nearest = zone;
					}
				}
				const dx = (nearest.x - px) * (w / h) * 1.15;
				const dy = nearest.y - py;
				const dist = Math.hypot(dx, dy) || 0.001;
				const strength = (0.22 + scene.holdProgress * 0.55) * (0.5 + p.seed * 0.5);
				const tx = -dy / dist;
				const ty = dx / dist;
				ay += dx * strength + tx * 0.12;
				ax += dy * strength * (h / w) + ty * 0.12 * (h / w);
				alpha *= 0.85 + scene.holdProgress * 0.9;
			}

			if (inLaunch) {
				const cx = 0.5;
				const cy = 0.47;
				const dx = cx - px;
				const dy = cy - py;
				if (p.seed > 0.2) {
					px += dx * convergence * (0.05 + 0.2 * (1 - launchProgress * 0.5));
					py += dy * convergence * (0.05 + 0.2 * (1 - launchProgress * 0.5));
					const swirl = (1 - convergence) * 0.02 + convergence * 0.05;
					px += -dy * swirl * Math.sin(t * 1.4 + p.phase) * 0.04;
					py += dx * swirl * Math.cos(t * 1.2 + p.phase) * 0.04;
				}
				if (released > 0) {
					const spread = (p.seed - 0.5) * 2;
					px += spread * released * 0.14 * (0.4 + p.seed);
					py += (p.seed - 0.45) * released * 0.2;
					alpha *= 1 - released * 0.55;
				}
				alpha *= 0.7 + convergence * 1.1;
				size *= 0.85 + convergence * 0.5;
			}

			p.vx += ax * dt;
			p.vy += ay * dt;
			p.vx *= 0.995;
			p.vy *= 0.995;
			px += p.vx * dt;
			py += p.vy * dt;
			if (px < -0.06) px += 1.12;
			if (px > 1.06) px -= 1.12;
			if (py < -0.06) py += 1.12;
			if (py > 1.06) py -= 1.12;
			p.x = px;
			p.y = py;

			const twinkle = 0.82 + Math.sin(t * 0.9 + p.phase) * 0.18;
			ctx.globalAlpha = clamp(alpha * twinkle, 0, 0.95);
			const s = size * scale * 0.85;
			ctx.fillRect(p.x * w, p.y * h, s, s);
		}
		ctx.globalAlpha = 1;
	}

	private drawImpact(
		ctx: CanvasRenderingContext2D,
		w: number,
		h: number,
		style: RenderStyle,
		launchProgress: number
	): void {
		if (this.scene !== 'launch') return;
		const pulse = Math.max(this.impactPulse, 0);
		const windowFlash =
			smoothstep(0.48, 0.58, launchProgress) * (1 - smoothstep(0.58, 0.78, launchProgress));
		const amount = Math.max(pulse, windowFlash);
		if (amount <= 0.01) return;
		const gradient = ctx.createRadialGradient(w / 2, h * 0.47, 0, w / 2, h * 0.47, h * 0.5);
		gradient.addColorStop(0, this.hexToRgba(style.accent, 0.24 * amount));
		gradient.addColorStop(0.45, this.hexToRgba(style.accent, 0.08 * amount));
		gradient.addColorStop(1, this.hexToRgba(style.accent, 0));
		ctx.fillStyle = gradient;
		ctx.fillRect(0, 0, w, h);
	}

	private drawCurtain(
		ctx: CanvasRenderingContext2D,
		w: number,
		h: number,
		style: RenderStyle,
		launchProgress: number
	): void {
		if (this.scene !== 'launch') return;
		const open = smoothstep(0.3, 0.72, launchProgress);
		const fade = 1 - smoothstep(0.76, 0.98, launchProgress);
		const seamAlpha = smoothstep(0.24, 0.36, launchProgress) * fade;
		if (seamAlpha <= 0.005) return;
		const halfWidth = w * (0.012 + open * 0.1);
		const cx = w / 2;
		const gradient = ctx.createLinearGradient(cx - halfWidth, 0, cx + halfWidth, 0);
		gradient.addColorStop(0, 'rgba(244,242,236,0)');
		gradient.addColorStop(0.38, `rgba(244,242,236,${0.08 + 0.1 * open})`);
		gradient.addColorStop(0.5, `rgba(244,242,236,${0.4 * open})`);
		gradient.addColorStop(0.62, `rgba(244,242,236,${0.08 + 0.1 * open})`);
		gradient.addColorStop(1, 'rgba(244,242,236,0)');
		ctx.save();
		ctx.globalAlpha = seamAlpha;
		ctx.fillStyle = gradient;
		ctx.fillRect(cx - halfWidth, 0, halfWidth * 2, h);
		ctx.fillStyle = this.hexToRgba(style.accent, 0.75 * (1 - open * 0.45));
		const lineW = Math.max(1, h * 0.0022);
		ctx.fillRect(cx - lineW / 2, h * 0.06, lineW, h * 0.88);
		ctx.fillStyle = 'rgba(244,242,236,0.5)';
		const sideOffset = halfWidth * 0.55;
		ctx.fillRect(cx - sideOffset - 0.5, h * 0.2, 1, h * 0.6);
		ctx.fillRect(cx + sideOffset - 0.5, h * 0.2, 1, h * 0.6);
		ctx.restore();
	}

	private drawZones(
		ctx: CanvasRenderingContext2D,
		scene: RenderScene,
		style: RenderStyle,
		dt: number,
		scale: number
	): void {
		const targetAlpha =
			scene.scene === 'zones'
				? 1
				: scene.scene === 'launch'
					? 1 -
						smoothstep(
							0.05,
							0.34,
							(scene.launchElapsedMs ?? 0) / Math.max(1, scene.launchDurationMs)
						)
					: 0;
		this.zoneAlpha += (targetAlpha - this.zoneAlpha) * Math.min(1, dt * 6);
		const alpha = this.zoneAlpha;
		if (alpha <= 0.01) return;

		const w = this.width;
		const h = this.height;
		const occupiedIds = new Set(scene.zones.filter((zone) => zone.occupied).map((zone) => zone.id));

		for (const zone of scene.zones) {
			const previous = this.zoneActivity.get(zone.id) ?? 0;
			const target = zone.occupied ? 1 : zone.inGrace ? 0.55 : 0;
			const activity = previous + (target - previous) * Math.min(1, dt * 9);
			this.zoneActivity.set(zone.id, activity);
			const cx = zone.x * w;
			const cy = zone.y * h;
			const radius = Math.max(18 * scale, zone.radius * h);
			const accent = style.accent;
			const ink = style.ink;

			ctx.save();
			ctx.globalAlpha = alpha;

			// Outer exit hysteresis ring, faint and dashed only when idle.
			ctx.strokeStyle = this.hexToRgba(ink, 0.1 + activity * 0.06);
			ctx.lineWidth = Math.max(1, 1.1 * scale);
			ctx.setLineDash([Math.max(4, 7 * scale), Math.max(5, 8 * scale)]);
			ctx.beginPath();
			ctx.arc(cx, cy, radius * 1.15, 0, Math.PI * 2);
			ctx.stroke();
			ctx.setLineDash([]);

			// Soft interior presence; no filled card, just a subtle radial lift.
			if (activity > 0.02) {
				const inner = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
				inner.addColorStop(0, this.hexToRgba(accent, 0.1 * activity));
				inner.addColorStop(0.7, this.hexToRgba(accent, 0.035 * activity));
				inner.addColorStop(1, this.hexToRgba(accent, 0));
				ctx.fillStyle = inner;
				ctx.beginPath();
				ctx.arc(cx, cy, radius, 0, Math.PI * 2);
				ctx.fill();
			}

			// Main ring.
			const lineWidth = Math.max(1.2, (1.4 + activity * 1.6) * scale);
			ctx.lineWidth = lineWidth;
			ctx.strokeStyle = this.hexToRgba(activity > 0.05 ? accent : ink, 0.28 + activity * 0.62);
			if (zone.occupied) {
				ctx.shadowColor = this.hexToRgba(accent, 0.4);
				ctx.shadowBlur = 18 * scale;
			}
			ctx.beginPath();
			ctx.arc(cx, cy, radius, 0, Math.PI * 2);
			ctx.stroke();
			ctx.shadowBlur = 0;

			// Hold progress arc follows the palm ring, from top clockwise.
			if (scene.holdProgress > 0.001 && (zone.occupied || occupiedIds.size > 0)) {
				const progress = scene.holdComplete ? 1 : clamp(scene.holdProgress, 0, 1);
				ctx.strokeStyle = this.hexToRgba(accent, 0.95);
				ctx.lineWidth = Math.max(2, 2.6 * scale);
				ctx.lineCap = 'round';
				ctx.beginPath();
				ctx.arc(cx, cy, radius + 6 * scale, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
				ctx.stroke();
				ctx.lineCap = 'butt';
			}

			if (zone.inGrace && !zone.occupied) {
				ctx.strokeStyle = this.hexToRgba(accent, 0.7);
				ctx.lineWidth = Math.max(1.2, 1.6 * scale);
				ctx.setLineDash([Math.max(3, 5 * scale), Math.max(4, 6 * scale)]);
				ctx.beginPath();
				ctx.arc(cx, cy, radius * 0.86, 0, Math.PI * 2);
				ctx.stroke();
				ctx.setLineDash([]);
			}

			// Palm glyph: wrist, palm, four fingers and thumb, drawn as thin strokes.
			const palmColor = zone.occupied ? accent : ink;
			const palmAlpha = 0.52 + activity * 0.45;
			ctx.strokeStyle = this.hexToRgba(palmColor, palmAlpha);
			ctx.fillStyle = this.hexToRgba(palmColor, palmAlpha * 0.16);
			ctx.lineWidth = Math.max(1.4, 1.7 * scale);
			ctx.lineCap = 'round';
			const u = radius * 0.52;
			ctx.beginPath();
			ctx.ellipse(cx, cy + u * 0.18, u * 0.5, u * 0.46, 0, 0, Math.PI * 2);
			ctx.fill();
			ctx.beginPath();
			ctx.moveTo(cx - u * 0.3, cy + u * 0.12);
			ctx.lineTo(cx - u * 0.86, cy + u * 0.04);
			ctx.moveTo(cx - u * 0.76, cy - u * 0.06);
			ctx.lineTo(cx - u * 0.76, cy - u * 0.72);
			ctx.moveTo(cx - u * 0.32, cy - u * 0.2);
			ctx.lineTo(cx - u * 0.32, cy - u * 0.98);
			ctx.moveTo(cx + u * 0.02, cy - u * 0.24);
			ctx.lineTo(cx + u * 0.02, cy - u * 1.04);
			ctx.moveTo(cx + u * 0.36, cy - u * 0.18);
			ctx.lineTo(cx + u * 0.36, cy - u * 0.88);
			ctx.moveTo(cx + u * 0.66, cy + u * 0.02);
			ctx.lineTo(cx + u * 0.66, cy - u * 0.48);
			ctx.stroke();

			// Hand position marker inside zone ring when available.
			if (zone.handPos) {
				const hx = clamp(zone.handPos.x, 0, 1) * w;
				const hy = clamp(zone.handPos.y, 0, 1) * h;
				ctx.fillStyle = this.hexToRgba(ink, 0.85);
				ctx.beginPath();
				ctx.arc(hx, hy, Math.max(2.2, 3 * scale), 0, Math.PI * 2);
				ctx.fill();
				ctx.strokeStyle = this.hexToRgba(accent, 0.5);
				ctx.lineWidth = Math.max(1, 1.2 * scale);
				ctx.beginPath();
				ctx.arc(hx, hy, Math.max(6, 9 * scale), 0, Math.PI * 2);
				ctx.stroke();
			}

			// Zone label below the ring, kept outside the inner palm glyph.
			const label = `PESERTA ${zone.id.replace(/[^0-9]/g, '') || '1'}`;
			ctx.font = `600 ${Math.max(11, h * 0.019)}px Inter, sans-serif`;
			ctx.textAlign = 'center';
			ctx.textBaseline = 'top';
			ctx.fillStyle = this.hexToRgba(ink, 0.56 + activity * 0.3);
			ctx.fillText(label, cx, cy + radius * 1.15 + 14 * scale);
			ctx.restore();
		}
	}

	private hexToRgba(hex: string, alpha: number): string {
		const normalized = hex.replace('#', '');
		const full =
			normalized.length === 3
				? normalized
						.split('')
						.map((c) => c + c)
						.join('')
				: normalized;
		const num = Number.parseInt(full, 16);
		if (Number.isNaN(num)) return `rgba(244,242,236,${clamp(alpha, 0, 1)})`;
		const r = (num >> 16) & 255;
		const g = (num >> 8) & 255;
		const b = num & 255;
		return `rgba(${r},${g},${b},${clamp(alpha, 0, 1)})`;
	}
}
