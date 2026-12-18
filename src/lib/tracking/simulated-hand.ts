import type { Point } from './geometry';
import type { NormalizedLandmark } from './types';

export type SimulatedGesture = 'open' | 'fist' | 'pointing';

export interface SimulatedHandShapeOptions {
	/** Palm center in processed camera coordinates (normalized x,y). */
	center: Point;
	/** Frame aspect (width / height) after mirror/rotation. */
	aspect: number;
	/** Palm size in frame-height units. */
	palmSize?: number;
	gesture: SimulatedGesture;
}

type FingerName = 'index' | 'middle' | 'ring' | 'pinky';

const SPREAD: Record<FingerName, number> = {
	index: -0.18,
	middle: 0,
	ring: 0.16,
	pinky: 0.34
};

const MCP: Record<FingerName, { x: number; y: number }> = {
	index: { x: -0.42, y: -0.42 },
	middle: { x: 0, y: -0.5 },
	ring: { x: 0.42, y: -0.42 },
	pinky: { x: 0.82, y: -0.34 }
};

const FINGER_JOINTS: Record<FingerName, [number, number, number, number]> = {
	index: [5, 6, 7, 8],
	middle: [9, 10, 11, 12],
	ring: [13, 14, 15, 16],
	pinky: [17, 18, 19, 20]
};

/**
 * Builds synthetic 21-landmark hands in processed-camera normalized coordinates.
 * Open hands pass evaluateOpenPalm; fist and pointing hands fail it.
 */
export function buildSimulatedHandLandmarks(
	options: SimulatedHandShapeOptions
): NormalizedLandmark[] {
	const s = options.palmSize ?? 0.14;
	const aspect = options.aspect > 0 ? options.aspect : 1;
	const centerX = options.center.x * aspect;
	const centerY = options.center.y;

	const points: Point[] = new Array(21);
	const put = (index: number, dx: number, dy: number) => {
		points[index] = { x: centerX + dx * s, y: centerY + dy * s };
	};

	put(0, 0, 0.5);
	for (const name of Object.keys(MCP) as FingerName[]) {
		const mcp = MCP[name];
		put(FINGER_JOINTS[name][0], mcp.x, mcp.y);

		const straight =
			options.gesture === 'open' || (options.gesture === 'pointing' && name === 'index');
		if (straight) {
			const len = Math.hypot(SPREAD[name], 1);
			const dirX = SPREAD[name] / len;
			const dirY = -1 / len;
			const pip = { x: mcp.x + dirX * 0.38, y: mcp.y + dirY * 0.38 };
			const dip = { x: pip.x + dirX * 0.26, y: pip.y + dirY * 0.26 };
			const tip = { x: dip.x + dirX * 0.22, y: dip.y + dirY * 0.22 };
			put(FINGER_JOINTS[name][1], pip.x, pip.y);
			put(FINGER_JOINTS[name][2], dip.x, dip.y);
			put(FINGER_JOINTS[name][3], tip.x, tip.y);
		} else {
			const curlX = SPREAD[name] * 0.12;
			const pip = { x: mcp.x + curlX, y: mcp.y - 0.12 };
			const dip = { x: mcp.x + curlX, y: mcp.y - 0.02 };
			const tip = { x: mcp.x + curlX * 0.6, y: mcp.y + 0.06 };
			put(FINGER_JOINTS[name][1], pip.x, pip.y);
			put(FINGER_JOINTS[name][2], dip.x, dip.y);
			put(FINGER_JOINTS[name][3], tip.x, tip.y);
		}
	}

	if (options.gesture === 'open' || options.gesture === 'pointing') {
		put(1, -0.28, 0.1);
		put(2, -0.55, -0.02);
		put(3, -0.82, -0.2);
		put(4, -1.05, -0.42);
	} else {
		put(1, -0.28, 0.1);
		put(2, -0.38, -0.02);
		put(3, -0.3, -0.18);
		put(4, -0.22, -0.1);
	}

	// Center palm center exactly on the requested target.
	const palmIndices = [0, 5, 9, 13, 17];
	let avgX = 0;
	let avgY = 0;
	for (const index of palmIndices) {
		avgX += points[index].x;
		avgY += points[index].y;
	}
	avgX /= palmIndices.length;
	avgY /= palmIndices.length;
	const shiftX = centerX - avgX;
	const shiftY = centerY - avgY;

	return points.map((p) => ({
		x: (p.x + shiftX) / aspect,
		y: p.y + shiftY,
		z: 0
	}));
}
