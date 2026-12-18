import { CURRENT_SCHEMA_VERSION } from './schemas';
import type {
	ActivationMode,
	CalibrationProfile,
	CalibrationZone,
	CameraSettings,
	CeremonyConfig,
	EventProfile
} from './types';

export const DEFAULT_EVENT_ID = 'evt_weblwk_showcase';
export const DEFAULT_ZONE_COUNT = 2;

export function zoneDefaults(count: number): CalibrationZone[] {
	const n = Math.max(1, Math.min(4, Math.trunc(count)));
	if (n === 1) return [{ id: 'zone-1', x: 0.5, y: 0.56, radius: 0.1 }];
	if (n === 2) {
		return [
			{ id: 'zone-1', x: 0.36, y: 0.56, radius: 0.1 },
			{ id: 'zone-2', x: 0.64, y: 0.56, radius: 0.1 }
		];
	}
	if (n === 3) {
		return [
			{ id: 'zone-1', x: 0.5, y: 0.38, radius: 0.09 },
			{ id: 'zone-2', x: 0.32, y: 0.64, radius: 0.09 },
			{ id: 'zone-3', x: 0.68, y: 0.64, radius: 0.09 }
		];
	}
	return [
		{ id: 'zone-1', x: 0.32, y: 0.42, radius: 0.085 },
		{ id: 'zone-2', x: 0.68, y: 0.42, radius: 0.085 },
		{ id: 'zone-3', x: 0.32, y: 0.68, radius: 0.085 },
		{ id: 'zone-4', x: 0.68, y: 0.68, radius: 0.085 }
	];
}

export function createDefaultEvent(now = new Date(), id = DEFAULT_EVENT_ID): EventProfile {
	const iso = now.toISOString();
	return {
		schemaVersion: CURRENT_SCHEMA_VERSION,
		id,
		createdAt: iso,
		updatedAt: iso,
		name: 'Ignite Demo',
		subtitle: 'An open-source experiment by weblwk.',
		organizer: 'weblwk',
		branding: {
			backgroundColor: '#0A0A0B',
			primaryAccent: '#F2C230',
			secondaryAccent: '#F4F2EC',
			typography: 'inter'
		},
		launch: {
			headline: 'Every launch begins with a gesture.',
			description: 'An open-source experiment by weblwk.'
		},
		theme: {
			themeId: 'signature',
			effectsIntensity: 0.7,
			renderingQuality: 'balanced'
		},
		audio: {
			enabled: true,
			volume: 0.8,
			cues: {}
		},
		ceremony: {
			zoneCount: DEFAULT_ZONE_COUNT,
			activationMode: 'automatic',
			holdDurationMs: 3000,
			countdownEnabled: true,
			countdownDurationMs: 3000,
			graceMs: 300,
			launchDurationMs: 5000,
			autoReset: false,
			autoResetDelayMs: 10_000
		}
	};
}

export function createDefaultCalibration(
	eventId: string,
	zoneCount = DEFAULT_ZONE_COUNT
): CalibrationProfile {
	return {
		schemaVersion: CURRENT_SCHEMA_VERSION,
		eventId,
		camera: {
			width: 1280,
			height: 720,
			frameRate: 30,
			mirrored: true,
			rotation: 0
		},
		interactionRect: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 },
		zones: zoneDefaults(zoneCount),
		mapping: { mode: 'rect' },
		smoothing: 0.5,
		updatedAt: new Date().toISOString()
	};
}

export function createDefaultCameraSettings(): CameraSettings {
	return {
		width: 1280,
		height: 720,
		frameRate: 30,
		mirrored: true,
		rotation: 0,
		minHandDetectionConfidence: 0.5,
		minHandPresenceConfidence: 0.5,
		minTrackingConfidence: 0.5,
		numHands: 2,
		maxInferenceFps: 30,
		maxResultAgeMs: 300,
		minPalmSize: 0.05
	};
}

export const RESET_TRANSITION_MS = 600;

export function toCeremonyConfig(
	event: Pick<EventProfile, 'ceremony' | 'launch'>,
	modeOverride?: ActivationMode
): CeremonyConfig {
	return {
		mode: modeOverride ?? event.ceremony.activationMode,
		holdDurationMs: event.ceremony.holdDurationMs,
		countdownEnabled: event.ceremony.countdownEnabled,
		countdownDurationMs: event.ceremony.countdownDurationMs,
		graceMs: event.ceremony.graceMs,
		launchDurationMs: event.ceremony.launchDurationMs,
		videoReveal: event.launch.mediaKind === 'video' && Boolean(event.launch.mediaAssetId),
		autoReset:
			event.launch.mediaKind === 'video' && event.launch.mediaAssetId
				? false
				: event.ceremony.autoReset,
		autoResetDelayMs: event.ceremony.autoResetDelayMs,
		resetTransitionMs: RESET_TRANSITION_MS
	};
}
