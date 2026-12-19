import { createDefaultEvent } from './defaults';
import type { EventProfile, ThemeId } from './types';

export type ShowcasePresetId = ThemeId;

export interface ThemePalettePreset {
	id: string;
	name: string;
	description: string;
	themeId: ThemeId;
	backgroundColor: string;
	primaryAccent: string;
	secondaryAccent: string;
}

export const THEME_PALETTE_PRESETS: readonly ThemePalettePreset[] = [
	{
		id: 'signature-warm',
		name: 'Signature · Warm monochrome',
		description: 'A dark, restrained base with one warm accent.',
		themeId: 'signature',
		backgroundColor: '#0A0A0B',
		primaryAccent: '#F2C230',
		secondaryAccent: '#F4F2EC'
	},
	{
		id: 'corporate-light',
		name: 'Corporate · Light',
		description: 'A bright neutral field with deep, readable text.',
		themeId: 'corporate',
		backgroundColor: '#F2F5F7',
		primaryAccent: '#28647A',
		secondaryAccent: '#162D3A'
	},
	{
		id: 'corporate-dark',
		name: 'Corporate · Dark',
		description: 'A deep blue-gray field with a clear institutional accent.',
		themeId: 'corporate',
		backgroundColor: '#111A21',
		primaryAccent: '#76B5C7',
		secondaryAccent: '#F1F5F6'
	},
	{
		id: 'energy-ember',
		name: 'Energy · Ember',
		description: 'A dark neutral field with a concentrated orange accent.',
		themeId: 'energy',
		backgroundColor: '#111116',
		primaryAccent: '#F16B43',
		secondaryAccent: '#FFF1E5'
	}
] as const;

export interface ShowcaseEventPreset {
	id: ShowcasePresetId;
	name: string;
	summary: string;
	organizer: string;
	subtitle: string;
	headline: string;
	description: string;
	palettePresetId: string;
	effectsIntensity: number;
}

export const SHOWCASE_EVENT_PRESETS: readonly ShowcaseEventPreset[] = [
	{
		id: 'signature',
		name: 'Ignite — Signature Showcase',
		summary: 'Ignite brand and creator attribution on the Signature theme.',
		organizer: 'weblwk',
		subtitle: 'An open-source experiment by weblwk.',
		headline: 'Every launch begins with a gesture.',
		description: 'An open-source experiment by weblwk · www.weblwk.id',
		palettePresetId: 'signature-warm',
		effectsIntensity: 0.7
	},
	{
		id: 'corporate',
		name: 'Corporate Launch Demo',
		summary: 'A formal launch sample with editable corporate colors.',
		organizer: 'Sample Organization',
		subtitle: 'A neutral corporate theme demonstration.',
		headline: 'A New Chapter Begins',
		description: 'Sample event configuration for the Ignite Corporate theme.',
		palettePresetId: 'corporate-light',
		effectsIntensity: 0.45
	},
	{
		id: 'energy',
		name: 'Energy Product Launch Demo',
		summary: 'A gesture-responsive product launch sample.',
		organizer: 'Demo Studio',
		subtitle: 'A neutral energy theme demonstration.',
		headline: 'Momentum Starts Here',
		description: 'Sample event configuration for the Ignite Energy theme.',
		palettePresetId: 'energy-ember',
		effectsIntensity: 0.72
	}
] as const;

export function createShowcaseEvent(
	presetId: ShowcasePresetId,
	now = new Date(),
	id = `evt_showcase_${presetId}`
): EventProfile {
	const preset = SHOWCASE_EVENT_PRESETS.find((item) => item.id === presetId);
	if (!preset) throw new Error(`Unknown Ignite showcase preset: ${presetId}`);
	const palette = THEME_PALETTE_PRESETS.find((item) => item.id === preset.palettePresetId);
	if (!palette) throw new Error(`Missing color preset: ${preset.palettePresetId}`);
	const base = createDefaultEvent(now, id);

	return {
		...base,
		name: preset.name,
		subtitle: preset.subtitle,
		organizer: preset.organizer,
		branding: {
			...base.branding,
			backgroundColor: palette.backgroundColor,
			primaryAccent: palette.primaryAccent,
			secondaryAccent: palette.secondaryAccent
		},
		launch: {
			...base.launch,
			headline: preset.headline,
			description: preset.description
		},
		theme: {
			...base.theme,
			themeId: preset.id,
			effectsIntensity: preset.effectsIntensity
		}
	};
}
