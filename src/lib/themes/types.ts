import type { CeremonyStateName, QualityLevel } from '../domain/types';

export type StageScene = 'standby' | 'zones' | 'launch' | 'reveal' | 'safe';

export interface RenderZone {
	id: string;
	x: number;
	y: number;
	radius: number;
	occupied: boolean;
	inGrace?: boolean;
	handPos?: { x: number; y: number };
}

export interface RenderScene {
	scene: StageScene;
	state: CeremonyStateName | 'SAFE';
	zones: RenderZone[];
	holdProgress: number;
	holdComplete: boolean;
	awaitingConfirm: boolean;
	launchElapsedMs?: number;
	launchDurationMs: number;
	revealElapsedMs?: number;
}

export interface RenderStyle {
	background: string;
	accent: string;
	ink: string;
	intensity: number;
}

export interface ThemeRenderer {
	readonly id: string;
	attachContext(ctx: CanvasRenderingContext2D): void;
	resize(width: number, height: number, dpr: number): void;
	render(scene: RenderScene, nowMs: number, style: RenderStyle, quality: QualityLevel): void;
	dispose(): void;
}
