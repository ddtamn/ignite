import type { ThemeId } from '../domain/types';
import { CorporateRenderer } from './corporate';
import { EnergyRenderer } from './energy';
import { SignatureRenderer } from './signature';
import type { ThemeRenderer } from './types';

export interface ThemeDefinition {
	id: ThemeId;
	name: string;
	description: string;
}

export const THEME_DEFINITIONS: readonly ThemeDefinition[] = [
	{
		id: 'signature',
		name: 'Signature',
		description: 'Dark monochrome, fine palm rings, warm particles, and a quiet cinematic launch.'
	},
	{
		id: 'corporate',
		name: 'Corporate',
		description:
			'Formal framing, measured geometry, and clean typography that adapts to light or dark colors.'
	},
	{
		id: 'energy',
		name: 'Energy',
		description:
			'Gesture-responsive waves, moving particles, and a converging launch with a focused accent.'
	}
];

const renderers: Record<ThemeId, () => ThemeRenderer> = {
	signature: () => new SignatureRenderer(),
	corporate: () => new CorporateRenderer(),
	energy: () => new EnergyRenderer()
};

export function createThemeRenderer(themeId: ThemeId): ThemeRenderer {
	return renderers[themeId]();
}
