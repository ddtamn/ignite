import { z } from 'zod';

export const CURRENT_SCHEMA_VERSION = 1;
export const MAX_ZONE_COUNT_SCHEMA = 4;
export const MVP_MAX_PARTICIPANTS = 2;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected a 6-digit hex color like #0A0A0B');

const idString = z.string().min(1).max(160);

export const activationModeSchema = z.enum(['automatic', 'assisted', 'manual']);
export const audioCueIdSchema = z.enum([
	'zone-enter',
	'zone-exit',
	'hold-complete',
	'countdown-tick',
	'launch-impact',
	'reveal'
]);

export const eventBrandingSchema = z.strictObject({
	eventLogoAssetId: idString.optional(),
	organizerLogoAssetId: idString.optional(),
	backgroundAssetId: idString.optional(),
	backgroundColor: hexColor,
	primaryAccent: hexColor,
	secondaryAccent: hexColor,
	typography: z.literal('inter')
});

export const eventLaunchSchema = z.strictObject({
	headline: z.string().min(1).max(120),
	description: z.string().max(500),
	mediaAssetId: idString.optional(),
	mediaKind: z.enum(['image', 'video']).optional(),
	mediaFit: z.enum(['cover', 'contain']).optional()
});

export const eventThemeSchema = z.strictObject({
	themeId: z.enum(['signature', 'corporate', 'energy']),
	effectsIntensity: z.number().min(0).max(1),
	renderingQuality: z.enum(['low', 'balanced', 'high', 'auto'])
});

export const eventAudioSchema = z.strictObject({
	enabled: z.boolean(),
	volume: z.number().min(0).max(1),
	cues: z
		.strictObject({
			'zone-enter': idString.optional(),
			'zone-exit': idString.optional(),
			'hold-complete': idString.optional(),
			'countdown-tick': idString.optional(),
			'launch-impact': idString.optional(),
			reveal: idString.optional()
		})
		.default({})
});

export const eventCeremonySchema = z.strictObject({
	// Schema keeps room for 4 zones (future); the MVP UI supports 1-2 participants.
	zoneCount: z.number().int().min(1).max(MAX_ZONE_COUNT_SCHEMA),
	activationMode: activationModeSchema,
	holdDurationMs: z.number().int().min(500).max(10_000),
	countdownEnabled: z.boolean(),
	countdownDurationMs: z.number().int().min(500).max(10_000),
	graceMs: z.number().int().min(0).max(1_500),
	launchDurationMs: z.number().int().min(1_500).max(15_000),
	autoReset: z.boolean(),
	autoResetDelayMs: z.number().int().min(1_000).max(60_000)
});

export const eventProfileSchema = z.strictObject({
	schemaVersion: z.number().int().min(1),
	id: idString,
	createdAt: z.string(),
	updatedAt: z.string(),
	name: z.string().min(1).max(120),
	subtitle: z.string().max(200),
	organizer: z.string().max(120),
	eventDate: z.string().max(40).optional(),
	branding: eventBrandingSchema,
	launch: eventLaunchSchema,
	theme: eventThemeSchema,
	audio: eventAudioSchema,
	ceremony: eventCeremonySchema
});

export const cameraRotationSchema = z.union([
	z.literal(0),
	z.literal(90),
	z.literal(180),
	z.literal(270)
]);

export const calibrationCameraSchema = z.strictObject({
	deviceId: z.string().max(300).optional(),
	width: z.union([z.literal(640), z.literal(1280), z.literal(1920)]),
	height: z.union([z.literal(480), z.literal(720), z.literal(1080)]),
	frameRate: z.union([z.literal(15), z.literal(24), z.literal(30)]),
	mirrored: z.boolean(),
	rotation: cameraRotationSchema
});

export const rectSchema = z.strictObject({
	x: z.number().min(0).max(1),
	y: z.number().min(0).max(1),
	w: z.number().min(0.05).max(1),
	h: z.number().min(0.05).max(1)
});

export const calibrationZoneSchema = z.strictObject({
	id: idString,
	x: z.number().min(0).max(1),
	y: z.number().min(0).max(1),
	radius: z.number().min(0.03).max(0.3)
});

export const calibrationProfileSchema = z.strictObject({
	schemaVersion: z.number().int().min(1),
	eventId: idString,
	camera: calibrationCameraSchema,
	interactionRect: rectSchema,
	zones: z.array(calibrationZoneSchema).min(1).max(MAX_ZONE_COUNT_SCHEMA),
	mapping: z.strictObject({ mode: z.literal('rect') }),
	smoothing: z.number().min(0).max(1),
	updatedAt: z.string()
});

export const cameraSettingsSchema = z.strictObject({
	deviceId: z.string().max(300).optional(),
	width: z.union([z.literal(640), z.literal(1280), z.literal(1920)]),
	height: z.union([z.literal(480), z.literal(720), z.literal(1080)]),
	frameRate: z.union([z.literal(15), z.literal(24), z.literal(30)]),
	mirrored: z.boolean(),
	rotation: cameraRotationSchema,
	minHandDetectionConfidence: z.number().min(0.1).max(0.95),
	minHandPresenceConfidence: z.number().min(0.1).max(0.95),
	minTrackingConfidence: z.number().min(0.1).max(0.95),
	// MVP supports 1-2 hands; raise this bound when multi-zone support ships.
	numHands: z.number().int().min(1).max(2),
	maxInferenceFps: z.number().int().min(10).max(30),
	maxResultAgeMs: z.number().int().min(100).max(1000),
	minPalmSize: z.number().min(0.02).max(0.15)
});

export type ParsedEventProfile = z.infer<typeof eventProfileSchema>;
export type ParsedCalibrationProfile = z.infer<typeof calibrationProfileSchema>;
export type ParsedCameraSettings = z.infer<typeof cameraSettingsSchema>;
