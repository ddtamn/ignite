import { landmarksInsideFrame, type Point } from './geometry';
import type { NormalizedLandmark } from './types';

export type FingerName = 'index' | 'middle' | 'ring' | 'pinky';

export const FINGER_LANDMARKS: Record<FingerName, [number, number, number, number]> = {
	index: [5, 6, 7, 8],
	middle: [9, 10, 11, 12],
	ring: [13, 14, 15, 16],
	pinky: [17, 18, 19, 20]
};

export const THUMB_LANDMARKS: [number, number, number, number] = [1, 2, 3, 4];
export const PALM_CENTER_INDICES = [0, 5, 9, 13, 17] as const;
export const WRIST_INDEX = 0;
export const MIDDLE_MCP_INDEX = 9;

export interface PalmThresholds {
	minPalmSize: number;
	frameMargin?: number;
}

export interface FingerState {
	anglePipDeg: number;
	tipRatio: number;
	extended: boolean;
	flexed: boolean;
}

export interface PalmAnalysis {
	/** Palm center in processed camera coordinates (normalized x,y). */
	palmCenter: Point;
	/** Wrist-to-middle-MCP distance in frame-height units (aspect corrected). */
	palmSize: number;
	aspect: number;
	/** [thumb, index, middle, ring, pinky]. Thumb true means it is extended/out. */
	fingersExtended: [boolean, boolean, boolean, boolean, boolean];
	fingerStates: Record<FingerName, FingerState>;
	thumbOut: boolean;
	insideFrame: boolean;
	openPalmGeometry: boolean;
	rejectReasons: string[];
}

const DEFAULT_MARGIN = 0.02;

function angleAt(a: Point, b: Point, c: Point): number {
	const abx = a.x - b.x;
	const aby = a.y - b.y;
	const cbx = c.x - b.x;
	const cby = c.y - b.y;
	const denom = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
	if (denom === 0) return 0;
	const cos = Math.max(-1, Math.min(1, (abx * cbx + aby * cby) / denom));
	return (Math.acos(cos) * 180) / Math.PI;
}

/** Converts normalized landmarks to aspect-corrected coordinates (y in frame-height units). */
function toCorrected(landmarks: NormalizedLandmark[], aspect: number): Point[] {
	return landmarks.map((p) => ({ x: p.x * aspect, y: p.y }));
}

export function evaluateOpenPalm(
	landmarks: NormalizedLandmark[],
	aspect: number,
	thresholds: PalmThresholds
): PalmAnalysis {
	const rejectReasons: string[] = [];
	const safeAspect = aspect > 0 ? aspect : 1;

	if (landmarks.length !== 21) {
		const emptyState: FingerState = { anglePipDeg: 0, tipRatio: 0, extended: false, flexed: true };
		return {
			palmCenter: { x: 0.5, y: 0.5 },
			palmSize: 0,
			aspect: safeAspect,
			fingersExtended: [false, false, false, false, false],
			fingerStates: {
				index: { ...emptyState },
				middle: { ...emptyState },
				ring: { ...emptyState },
				pinky: { ...emptyState }
			},
			thumbOut: false,
			insideFrame: false,
			openPalmGeometry: false,
			rejectReasons: ['invalid-landmark-count']
		};
	}

	const corrected = toCorrected(landmarks, safeAspect);
	const rawCenter = { x: 0, y: 0, count: 0 };
	for (const index of PALM_CENTER_INDICES) {
		rawCenter.x += landmarks[index].x;
		rawCenter.y += landmarks[index].y;
		rawCenter.count += 1;
	}
	const palmCenter: Point = {
		x: rawCenter.x / rawCenter.count,
		y: rawCenter.y / rawCenter.count
	};

	const wristCorrected = corrected[WRIST_INDEX];
	const middleMcpCorrected = corrected[MIDDLE_MCP_INDEX];
	const palmSize = Math.hypot(
		middleMcpCorrected.x - wristCorrected.x,
		middleMcpCorrected.y - wristCorrected.y
	);

	const fingerStates = {} as Record<FingerName, FingerState>;
	const extendedList: boolean[] = [];
	for (const name of Object.keys(FINGER_LANDMARKS) as FingerName[]) {
		const [mcp, pip, dip, tip] = FINGER_LANDMARKS[name];
		const anglePipDeg = angleAt(corrected[mcp], corrected[pip], corrected[dip]);
		const wrist = corrected[WRIST_INDEX];
		const distWristPip = Math.hypot(corrected[pip].x - wrist.x, corrected[pip].y - wrist.y);
		const distWristTip = Math.hypot(corrected[tip].x - wrist.x, corrected[tip].y - wrist.y);
		const tipRatio = distWristPip > 0 ? distWristTip / distWristPip : 0;
		const extended = anglePipDeg >= 160 && tipRatio >= 1.15;
		const flexed = anglePipDeg <= 120 || tipRatio <= 1.0;
		fingerStates[name] = { anglePipDeg, tipRatio, extended, flexed };
		extendedList.push(extended);
	}

	const thumbAngleIp = angleAt(corrected[2], corrected[3], corrected[4]);
	const thumbTip = corrected[4];
	const indexMcp = corrected[5];
	const thumbIp = corrected[3];
	const thumbTipToIndexMcp = Math.hypot(thumbTip.x - indexMcp.x, thumbTip.y - indexMcp.y);
	const thumbIpToIndexMcp = Math.hypot(thumbIp.x - indexMcp.x, thumbIp.y - indexMcp.y);
	const thumbRatio = palmSize > 0 ? thumbTipToIndexMcp / palmSize : 0;
	const thumbOut =
		thumbRatio >= 0.55 || (thumbAngleIp >= 150 && thumbTipToIndexMcp > thumbIpToIndexMcp);

	const insideFrame = landmarksInsideFrame(landmarks, thresholds.frameMargin ?? DEFAULT_MARGIN);
	const allFourExtended = extendedList.every(Boolean);
	// The thumb is not required to point away for an open palm; a tucked thumb is accepted
	// when the four fingers are clearly extended (HAND-TRACKING §6.3).
	const thumbAccepted = thumbOut || allFourExtended;

	const palmTooSmall = palmSize < thresholds.minPalmSize;
	if (!insideFrame) rejectReasons.push('landmarks-outside-frame');
	if (palmTooSmall) rejectReasons.push('palm-too-small');
	if (!allFourExtended) {
		const count = extendedList.filter(Boolean).length;
		rejectReasons.push(`only-${count}-of-4-fingers-extended`);
	}
	if (!thumbAccepted) rejectReasons.push('thumb-not-extended');

	const openPalmGeometry = allFourExtended && !palmTooSmall && insideFrame && thumbAccepted;

	return {
		palmCenter,
		palmSize,
		aspect: safeAspect,
		fingersExtended: [thumbOut, extendedList[0], extendedList[1], extendedList[2], extendedList[3]],
		fingerStates,
		thumbOut,
		insideFrame,
		openPalmGeometry,
		rejectReasons
	};
}
