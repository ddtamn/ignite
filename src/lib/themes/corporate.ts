import type { QualityLevel } from '../domain/types';
import {
	clamp,
	clearCanvas,
	drawCornerBrackets,
	drawHandMarker,
	drawHoldArc,
	hexToRgba,
	smoothstep
} from './canvas-utils';
import type { RenderScene, RenderStyle, ThemeRenderer } from './types';

export class CorporateRenderer implements ThemeRenderer {
	readonly id = 'corporate';
	private ctx: CanvasRenderingContext2D | null = null;
	private width = 0;
	private height = 0;
	private dpr = 1;
	private lastNow = 0;
	private zoneActivity = new Map<string, number>();

	attachContext(ctx: CanvasRenderingContext2D): void {
		this.ctx = ctx;
	}

	resize(width: number, height: number, dpr: number): void {
		this.width = Math.max(1, width);
		this.height = Math.max(1, height);
		this.dpr = Math.max(0.5, dpr);
	}

	dispose(): void {
		this.zoneActivity.clear();
		this.ctx = null;
	}

	render(scene: RenderScene, nowMs: number, style: RenderStyle, _quality: QualityLevel): void {
		const ctx = this.ctx;
		if (!ctx) return;
		const dt = clamp((nowMs - this.lastNow) / 1000, 0, 0.05);
		this.lastNow = nowMs;
		const width = this.width;
		const height = this.height;
		const scale = clamp(Math.min(width, height) / 900, 0.5, 1.8);
		clearCanvas(ctx, width, height, this.dpr, style.background);
		this.drawFrame(ctx, width, height, style, scale);

		if (scene.state === 'COUNTDOWN') return;
		if (scene.scene === 'zones') this.drawZones(ctx, scene, style, dt, scale);
		else if (scene.scene === 'launch') this.drawLaunch(ctx, scene, style, scale);
		else if (scene.scene === 'reveal') this.drawReveal(ctx, width, height, style, scale);
	}

	private drawFrame(
		ctx: CanvasRenderingContext2D,
		width: number,
		height: number,
		style: RenderStyle,
		scale: number
	): void {
		const inset = Math.min(width, height) * 0.055;
		const radius = Math.min(width, height) / 2 - inset;
		const intensity = clamp(style.intensity, 0, 1);
		ctx.save();
		ctx.strokeStyle = hexToRgba(style.ink, 0.04 + intensity * 0.12);
		ctx.lineWidth = Math.max(1, 1.1 * scale);
		drawCornerBrackets(
			ctx,
			width / 2,
			height / 2,
			radius,
			Math.min(width, height) * 0.045,
			style.ink,
			Math.max(1, 1.1 * scale),
			0.16 + intensity * 0.22
		);
		ctx.beginPath();
		ctx.moveTo(inset, height * 0.17);
		ctx.lineTo(width - inset, height * 0.17);
		ctx.moveTo(inset, height * 0.83);
		ctx.lineTo(width - inset, height * 0.83);
		ctx.stroke();
		ctx.strokeStyle = hexToRgba(style.accent, 0.12 + intensity * 0.32);
		ctx.lineWidth = Math.max(1.5, 2 * scale);
		ctx.beginPath();
		ctx.moveTo(inset, height * 0.17);
		ctx.lineTo(inset + Math.min(width, height) * 0.12, height * 0.17);
		ctx.stroke();
		ctx.restore();
	}

	private drawZones(
		ctx: CanvasRenderingContext2D,
		scene: RenderScene,
		style: RenderStyle,
		dt: number,
		scale: number
	): void {
		const width = this.width;
		const height = this.height;
		for (const [index, zone] of scene.zones.entries()) {
			const activity = this.zoneActivity.get(zone.id) ?? 0;
			const target = zone.occupied ? 1 : zone.inGrace ? 0.55 : 0;
			const next = activity + (target - activity) * Math.min(1, dt * 8);
			this.zoneActivity.set(zone.id, next);
			const cx = zone.x * width;
			const cy = zone.y * height;
			const radius = Math.max(22 * scale, zone.radius * height);
			const color = zone.occupied ? style.accent : style.ink;

			ctx.save();
			ctx.globalAlpha = 0.34 + next * 0.5;
			ctx.strokeStyle = hexToRgba(color, 0.82);
			ctx.lineWidth = Math.max(1.2, (1.3 + next) * scale);
			ctx.setLineDash(zone.inGrace && !zone.occupied ? [5 * scale, 7 * scale] : []);
			ctx.beginPath();
			ctx.arc(cx, cy, radius, 0, Math.PI * 2);
			ctx.stroke();
			ctx.setLineDash([]);
			drawCornerBrackets(
				ctx,
				cx,
				cy,
				radius * 1.16,
				radius * 0.22,
				color,
				Math.max(1.4, 1.8 * scale),
				0.48 + next * 0.42
			);
			if (zone.inGrace && !zone.occupied) {
				ctx.strokeStyle = hexToRgba(style.accent, 0.68);
				ctx.lineWidth = Math.max(1, 1.1 * scale);
				ctx.beginPath();
				ctx.arc(cx, cy, radius * 0.78, 0, Math.PI * 2);
				ctx.stroke();
			}
			drawHoldArc(
				ctx,
				cx,
				cy,
				radius * 1.08,
				scene.holdComplete ? 1 : scene.holdProgress,
				style.accent,
				Math.max(2, 2.4 * scale),
				zone.occupied ? 0.95 : 0
			);
			drawHandMarker(ctx, zone, width, height, style, scale);
			ctx.restore();
			this.drawZoneIndex(ctx, cx, cy + radius * 1.3, index + 1, style, scale, next);
		}
	}

	private drawZoneIndex(
		ctx: CanvasRenderingContext2D,
		x: number,
		y: number,
		index: number,
		style: RenderStyle,
		scale: number,
		activity: number
	): void {
		ctx.save();
		ctx.globalAlpha = 0.5 + activity * 0.35;
		ctx.fillStyle = hexToRgba(style.ink, 0.8);
		ctx.font = `500 ${Math.max(11, 15 * scale)}px Inter, sans-serif`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'top';
		ctx.fillText(String(index).padStart(2, '0'), x, y);
		ctx.restore();
	}

	private drawLaunch(
		ctx: CanvasRenderingContext2D,
		scene: RenderScene,
		style: RenderStyle,
		scale: number
	): void {
		const width = this.width;
		const height = this.height;
		const progress = clamp(
			(scene.launchElapsedMs ?? 0) / Math.max(1, scene.launchDurationMs),
			0,
			1
		);
		const converge = 1 - smoothstep(0.12, 0.56, progress);
		const open = smoothstep(0.48, 0.94, progress);
		const cx = width / 2;
		const cy = height / 2;
		const gap = width * (0.025 + open * 0.31);
		const line = Math.max(1.4, 2 * scale);
		ctx.save();
		ctx.globalAlpha = (0.12 + (1 - open) * 0.32) * clamp(style.intensity, 0, 1);
		ctx.strokeStyle = hexToRgba(style.accent, 0.8);
		ctx.lineWidth = line;
		ctx.beginPath();
		ctx.moveTo(cx - gap, height * (0.2 + converge * 0.16));
		ctx.lineTo(cx - gap, height * (0.8 - converge * 0.16));
		ctx.moveTo(cx + gap, height * (0.2 + converge * 0.16));
		ctx.lineTo(cx + gap, height * (0.8 - converge * 0.16));
		ctx.stroke();
		ctx.globalAlpha = 0.12 * (1 - open) * clamp(style.intensity, 0, 1);
		ctx.strokeStyle = hexToRgba(style.ink, 0.72);
		ctx.beginPath();
		ctx.moveTo(cx - gap, cy);
		ctx.lineTo(cx + gap, cy);
		ctx.stroke();
		ctx.restore();
	}

	private drawReveal(
		ctx: CanvasRenderingContext2D,
		width: number,
		height: number,
		style: RenderStyle,
		scale: number
	): void {
		const inset = Math.min(width, height) * 0.1;
		const radius = Math.min(width, height) / 2 - inset;
		ctx.save();
		ctx.strokeStyle = hexToRgba(style.ink, 0.04 + clamp(style.intensity, 0, 1) * 0.11);
		ctx.lineWidth = Math.max(1, scale);
		drawCornerBrackets(
			ctx,
			width / 2,
			height / 2,
			radius,
			Math.min(width, height) * 0.065,
			style.accent,
			Math.max(1, 1.2 * scale),
			0.18 + clamp(style.intensity, 0, 1) * 0.25
		);
		ctx.restore();
	}
}
