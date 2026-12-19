import type { RenderStyle, RenderZone } from './types';

export function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
	const t = clamp((value - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

export function seededRandom(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state * 1664525 + 1013904223) >>> 0;
		return state / 0xffffffff;
	};
}

export function hexToRgba(hex: string, alpha: number): string {
	const normalized = hex.trim().replace('#', '');
	const full =
		normalized.length === 3
			? normalized
					.split('')
					.map((character) => character + character)
					.join('')
			: normalized;
	const color = Number.parseInt(full, 16);
	if (Number.isNaN(color)) return `rgba(244,242,236,${clamp(alpha, 0, 1)})`;
	const red = (color >> 16) & 255;
	const green = (color >> 8) & 255;
	const blue = color & 255;
	return `rgba(${red},${green},${blue},${clamp(alpha, 0, 1)})`;
}

export function clearCanvas(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	dpr: number,
	background: string
): void {
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.globalAlpha = 1;
	ctx.shadowBlur = 0;
	ctx.setLineDash([]);
	ctx.fillStyle = background;
	ctx.fillRect(0, 0, width, height);
}

export function drawHoldArc(
	ctx: CanvasRenderingContext2D,
	cx: number,
	cy: number,
	radius: number,
	progress: number,
	color: string,
	lineWidth: number,
	alpha = 0.92
): void {
	if (progress <= 0) return;
	ctx.save();
	ctx.globalAlpha = alpha;
	ctx.strokeStyle = color;
	ctx.lineWidth = lineWidth;
	ctx.lineCap = 'round';
	ctx.beginPath();
	ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(progress, 0, 1));
	ctx.stroke();
	ctx.restore();
}

export function drawHandMarker(
	ctx: CanvasRenderingContext2D,
	zone: RenderZone,
	width: number,
	height: number,
	style: RenderStyle,
	scale: number
): void {
	if (!zone.handPos) return;
	const x = clamp(zone.handPos.x, 0, 1) * width;
	const y = clamp(zone.handPos.y, 0, 1) * height;
	ctx.save();
	ctx.fillStyle = hexToRgba(style.ink, 0.92);
	ctx.beginPath();
	ctx.arc(x, y, Math.max(2.5, 3.4 * scale), 0, Math.PI * 2);
	ctx.fill();
	ctx.strokeStyle = hexToRgba(style.accent, 0.68);
	ctx.lineWidth = Math.max(1, 1.3 * scale);
	ctx.beginPath();
	ctx.arc(x, y, Math.max(7, 10 * scale), 0, Math.PI * 2);
	ctx.stroke();
	ctx.restore();
}

export function drawCornerBrackets(
	ctx: CanvasRenderingContext2D,
	cx: number,
	cy: number,
	radius: number,
	length: number,
	color: string,
	lineWidth: number,
	alpha = 0.72
): void {
	const x0 = cx - radius;
	const x1 = cx + radius;
	const y0 = cy - radius;
	const y1 = cy + radius;
	ctx.save();
	ctx.globalAlpha = alpha;
	ctx.strokeStyle = color;
	ctx.lineWidth = lineWidth;
	ctx.lineCap = 'square';
	ctx.beginPath();
	ctx.moveTo(x0, y0 + length);
	ctx.lineTo(x0, y0);
	ctx.lineTo(x0 + length, y0);
	ctx.moveTo(x1 - length, y0);
	ctx.lineTo(x1, y0);
	ctx.lineTo(x1, y0 + length);
	ctx.moveTo(x1, y1 - length);
	ctx.lineTo(x1, y1);
	ctx.lineTo(x1 - length, y1);
	ctx.moveTo(x0 + length, y1);
	ctx.lineTo(x0, y1);
	ctx.lineTo(x0, y1 - length);
	ctx.stroke();
	ctx.restore();
}
