export type ActivationMode = 'automatic' | 'assisted' | 'manual';

export type CeremonyStateName =
	| 'IDLE'
	| 'PREPARING'
	| 'READY'
	| 'ARMED'
	| 'TRACKING'
	| 'HOLDING'
	| 'COUNTDOWN'
	| 'LAUNCHING'
	| 'REVEALED'
	| 'RESETTING'
	| 'ERROR';

export type ThemeId = 'signature' | 'corporate' | 'energy';
export type RenderingQuality = 'low' | 'balanced' | 'high' | 'auto';
export type QualityLevel = 'low' | 'balanced' | 'high';
export type TypographyPreset = 'inter';

export type AudioCueId =
	'zone-enter' | 'zone-exit' | 'hold-complete' | 'countdown-tick' | 'launch-impact' | 'reveal';

export type CeremonyEffectCue = AudioCueId | 'cancel' | 'emergency-stop' | 'reset';

export interface EventBranding {
	eventLogoAssetId?: string;
	organizerLogoAssetId?: string;
	backgroundAssetId?: string;
	backgroundColor: string;
	primaryAccent: string;
	secondaryAccent: string;
	typography: TypographyPreset;
}

export interface EventLaunch {
	headline: string;
	description: string;
	mediaAssetId?: string;
	mediaKind?: 'image' | 'video';
	mediaFit?: 'cover' | 'contain';
}

export interface EventThemeConfig {
	themeId: ThemeId;
	effectsIntensity: number;
	renderingQuality: RenderingQuality;
}

export interface EventAudioConfig {
	enabled: boolean;
	volume: number;
	cues: Partial<Record<AudioCueId, string>>;
}

export interface EventCeremonyConfig {
	zoneCount: number;
	activationMode: ActivationMode;
	holdDurationMs: number;
	countdownEnabled: boolean;
	countdownDurationMs: number;
	graceMs: number;
	launchDurationMs: number;
	autoReset: boolean;
	autoResetDelayMs: number;
}

export interface EventProfile {
	schemaVersion: number;
	id: string;
	createdAt: string;
	updatedAt: string;
	name: string;
	subtitle: string;
	organizer: string;
	eventDate?: string;
	branding: EventBranding;
	launch: EventLaunch;
	theme: EventThemeConfig;
	audio: EventAudioConfig;
	ceremony: EventCeremonyConfig;
}

export type CameraRotation = 0 | 90 | 180 | 270;

export interface CalibrationCamera {
	deviceId?: string;
	width: number;
	height: number;
	frameRate: number;
	mirrored: boolean;
	rotation: CameraRotation;
}

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface CalibrationZone {
	id: string;
	x: number;
	y: number;
	radius: number;
}

export interface CalibrationProfile {
	schemaVersion: number;
	eventId: string;
	camera: CalibrationCamera;
	interactionRect: Rect;
	zones: CalibrationZone[];
	mapping: { mode: 'rect' };
	smoothing: number;
	updatedAt: string;
}

export interface CameraSettings {
	deviceId?: string;
	width: number;
	height: number;
	frameRate: number;
	mirrored: boolean;
	rotation: CameraRotation;
	minHandDetectionConfidence: number;
	minHandPresenceConfidence: number;
	minTrackingConfidence: number;
	numHands: number;
	maxInferenceFps: number;
	maxResultAgeMs: number;
	minPalmSize: number;
}

/** Activation status for one engine tick. 'grace' pauses hold; 'invalid' resets it. */
export type ActivationStatus = 'valid' | 'grace' | 'invalid';

export interface ActivationTick {
	status: ActivationStatus;
}

export interface CeremonyError {
	code: string;
	message: string;
	recoverable: boolean;
}

export interface CeremonyState {
	name: CeremonyStateName;
	mode: ActivationMode;
	sessionId: string;
	launchSeq: number;
	armedAt?: number;
	holdAccumulatedMs: number;
	holdProgress: number;
	holdComplete: boolean;
	holdLastTickAt?: number;
	countdownStartedAt?: number;
	countdownRemainingMs?: number;
	countdownLastSecond?: number;
	launchId?: string;
	launchStartedAt?: number;
	revealStartedAt?: number;
	resetStartedAt?: number;
	lastTickAt?: number;
	error?: CeremonyError;
}

export interface CeremonyContext {
	now: number;
	config: CeremonyConfig;
	eventReady: boolean;
	providerRunning: boolean;
}

export interface CeremonyConfig {
	mode: ActivationMode;
	holdDurationMs: number;
	countdownEnabled: boolean;
	countdownDurationMs: number;
	graceMs: number;
	launchDurationMs: number;
	/** Derived from EventProfile.launch; video launches skip the native Launch scene. */
	videoReveal: boolean;
	autoReset: boolean;
	autoResetDelayMs: number;
	resetTransitionMs: number;
}

export type CeremonyEvent =
	| { type: 'BOOT' }
	| { type: 'CONFIG_READY' }
	| { type: 'BOOT_FAILED'; error?: CeremonyError }
	| { type: 'RETRY' }
	| { type: 'ARM' }
	| { type: 'DISARM' }
	| { type: 'PROVIDER_STARTED' }
	| { type: 'PROVIDER_STOPPED' }
	| { type: 'TRACKING_FAULT' }
	| { type: 'START_COUNTDOWN' }
	| { type: 'CONFIRM_LAUNCH' }
	| { type: 'TRIGGER_LAUNCH' }
	| { type: 'CANCEL_COUNTDOWN' }
	| { type: 'RESET' }
	| { type: 'EMERGENCY_STOP' }
	| { type: 'FAULT'; error: CeremonyError }
	| { type: 'LAUNCH_COMPLETE' }
	| { type: 'RESET_COMPLETE' }
	| { type: 'TICK'; now: number; activation?: ActivationTick };

export interface CeremonyEffect {
	type: 'publish' | 'reset-activation' | 'cue' | 'log';
	cue?: CeremonyEffectCue;
	level?: 'info' | 'warn';
	code?: string;
}

export interface CeremonyResult {
	state: CeremonyState;
	effects: CeremonyEffect[];
	changed: boolean;
}
