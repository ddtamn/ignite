import type { Rect } from '../domain/types';
import { processedDimensions, transformPoint } from './geometry';
import type { PipelineResult } from './pipeline';
import type { CameraTransform, NormalizedLandmark } from './types';

export const HAND_CONNECTIONS: [number, number][] = [
	[0, 1],
	[1, 2],
	[2, 3],
	[3, 4],
	[0, 5],
	[5, 6],
	[6, 7],
	[7, 8],
	[5, 9],
	[9, 10],
	[10, 11],
	[11, 12],
	[9, 13],
	[13, 14],
	[14, 15],
	[15, 16],
	[13, 17],
	[17, 18],
	[18, 19],
	[19, 20],
	[0, 17]
];

export const HAND_COLORS = ['#F2C230', '#4FD1C5', '#F472B6', '#93C5FD'];

/**
 * Sets the canvas transform so drawImage(video, 0, 0, rawW, rawH) produces exactly the
 * mirrored/rotated (processed) frame that the pipeline uses for normalized coordinates.
 */
export function applyVideoTransform(
	ctx: CanvasRenderingContext2D,
	camera: CameraTransform,
	rawW: number,
	rawH: number
): void {
	const dims = processedDimensions(rawW, rawH, camera.rotation);
	const toPx = (x: number, y: number) => {
		const t = transformPoint({ x, y }, camera);
		return { x: t.x * dims.width, y: t.y * dims.height };
	};
	const origin = toPx(0, 0);
	const unitX = toPx(1, 0);
	const unitY = toPx(0, 1);
	ctx.setTransform(
		unitX.x - origin.x,
		unitX.y - origin.y,
		unitY.x - origin.x,
		unitY.y - origin.y,
		origin.x,
		origin.y
	);
}

export function drawPreviewBackground(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	simulated: boolean
): void {
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.fillStyle = '#0A0A0B';
	ctx.fillRect(0, 0, width, height);
	ctx.strokeStyle = 'rgba(255,255,255,0.06)';
	ctx.lineWidth = 1;
	for (let i = 1; i < 8; i++) {
		const x = (width * i) / 8;
		ctx.beginPath();
		ctx.moveTo(x, 0);
		ctx.lineTo(x, height);
		ctx.stroke();
	}
	for (let j = 1; j < 6; j++) {
		const y = (height * j) / 6;
		ctx.beginPath();
		ctx.moveTo(0, y);
		ctx.lineTo(width, y);
		ctx.stroke();
	}
	if (simulated) {
		ctx.fillStyle = 'rgba(242,194,48,0.9)';
		ctx.font = '600 22px Inter, sans-serif';
		ctx.fillText('SIMULATED, bukan kamera nyata', 20, 36);
	}
}

export interface OverlayOptions {
	width: number;
	height: number;
	interactionRect: Rect;
	pipeline: PipelineResult | null;
	showSkeleton: boolean;
	showPalmCenter: boolean;
	showLabels: boolean;
	showInteractionRect: boolean;
}

function findAssignment(pipeline: PipelineResult | null, trackerId: string): string | undefined {
	return pipeline?.handAssignments[trackerId];
}

export function drawOverlay(ctx: CanvasRenderingContext2D, opts: OverlayOptions): void {
	const { width, height } = opts;
	ctx.setTransform(1, 0, 0, 1, 0, 0);

	if (opts.showInteractionRect) {
		const r = opts.interactionRect;
		ctx.strokeStyle = 'rgba(147,197,253,0.85)';
		ctx.lineWidth = 2;
		ctx.setLineDash([8, 6]);
		ctx.strokeRect(r.x * width, r.y * height, r.w * width, r.h * height);
		ctx.setLineDash([]);
		ctx.fillStyle = 'rgba(147,197,253,0.9)';
		ctx.font = '500 13px Inter, sans-serif';
		ctx.fillText('interactionRect', r.x * width + 6, r.y * height + 18);
	}

	const hands = opts.pipeline?.hands ?? [];
	hands.forEach((hand, handIndex) => {
		const color = HAND_COLORS[handIndex % HAND_COLORS.length];
		const landmarkPx = (p: NormalizedLandmark) => ({ x: p.x * width, y: p.y * height });

		if (opts.showSkeleton) {
			ctx.strokeStyle = hand.openPalm ? color : 'rgba(248,113,113,0.9)';
			ctx.lineWidth = 2;
			for (const [a, b] of HAND_CONNECTIONS) {
				const pa = hand.landmarks[a];
				const pb = hand.landmarks[b];
				if (!pa || !pb) continue;
				const x1 = landmarkPx(pa);
				const x2 = landmarkPx(pb);
				ctx.beginPath();
				ctx.moveTo(x1.x, x1.y);
				ctx.lineTo(x2.x, x2.y);
				ctx.stroke();
			}
			ctx.fillStyle = color;
			for (const landmark of hand.landmarks) {
				const p = landmarkPx(landmark);
				ctx.beginPath();
				ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
				ctx.fill();
			}
		}

		// Palm size line wrist -> middle MCP.
		const wrist = hand.landmarks[0];
		const middleMcp = hand.landmarks[9];
		if (wrist && middleMcp) {
			const w = landmarkPx(wrist);
			const m = landmarkPx(middleMcp);
			ctx.strokeStyle = 'rgba(255,255,255,0.65)';
			ctx.lineWidth = 1.5;
			ctx.setLineDash([4, 4]);
			ctx.beginPath();
			ctx.moveTo(w.x, w.y);
			ctx.lineTo(m.x, m.y);
			ctx.stroke();
			ctx.setLineDash([]);
		}

		if (opts.showPalmCenter) {
			const pcx = hand.palmCenter.x * width;
			const pcy = hand.palmCenter.y * height;
			ctx.fillStyle = hand.openPalm ? '#22C55E' : '#F59E0B';
			ctx.strokeStyle = '#FFFFFF';
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.arc(pcx, pcy, 7, 0, Math.PI * 2);
			ctx.fill();
			ctx.stroke();

			if (opts.showLabels) {
				const assignment = findAssignment(opts.pipeline, hand.trackerId);
				const label = `${hand.trackerId} · ${hand.openPalm ? 'OPEN PALM' : 'INVALID'} · Q ${hand.trackingQuality.toFixed(2)} · ${assignment ? `→ ${assignment}` : 'unassigned'}`;
				ctx.font = '600 13px Inter, sans-serif';
				const textWidth = ctx.measureText(label).width;
				const bx = Math.min(Math.max(pcx - textWidth / 2 - 6, 4), width - textWidth - 16);
				const by = Math.max(pcy - 42, 4);
				ctx.fillStyle = 'rgba(10,10,11,0.78)';
				ctx.fillRect(bx, by, textWidth + 12, 22);
				ctx.fillStyle = hand.openPalm ? '#A7F3D0' : '#FCA5A5';
				ctx.fillText(label, bx + 6, by + 15);
			}
		}
	});
}
