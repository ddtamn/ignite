import { describe, expect, it } from 'vitest';
import { parseEvent } from '../persistence/repository';
import {
	createShowcaseEvent,
	SHOWCASE_EVENT_PRESETS,
	THEME_PALETTE_PRESETS
} from './showcase-presets';

describe('Phase 6 theme and showcase presets', () => {
	it('provides three valid event presets without bundled media', () => {
		expect(SHOWCASE_EVENT_PRESETS.map((preset) => preset.id)).toEqual([
			'signature',
			'corporate',
			'energy'
		]);
		expect(SHOWCASE_EVENT_PRESETS.map((preset) => preset.name)).toEqual([
			'Ignite — Signature Showcase',
			'Corporate Launch Demo',
			'Energy Product Launch Demo'
		]);

		for (const preset of SHOWCASE_EVENT_PRESETS) {
			const event = parseEvent(createShowcaseEvent(preset.id, new Date('2026-12-19T00:00:00Z')));
			expect(event.theme.themeId).toBe(preset.id);
			expect(event.launch.mediaAssetId).toBeUndefined();
			expect(event.ceremony.activationMode).toBe('automatic');
		}
	});

	it('keeps the Signature showcase attribution and supplied headline', () => {
		const signature = createShowcaseEvent(
			'signature',
			new Date('2026-12-19T00:00:00Z'),
			'ignite-signature-test'
		);
		expect(signature.name).toBe('Ignite — Signature Showcase');
		expect(signature.launch.headline).toBe('Every launch begins with a gesture.');
		expect(signature.subtitle).toBe('An open-source experiment by weblwk.');
		expect(signature.launch.description).toContain('www.weblwk.id');
	});

	it('offers both light and dark Corporate color presets', () => {
		const corporate = THEME_PALETTE_PRESETS.filter((preset) => preset.themeId === 'corporate');
		expect(corporate.map((preset) => preset.id)).toEqual(['corporate-light', 'corporate-dark']);
		expect(corporate[0].backgroundColor).not.toBe(corporate[1].backgroundColor);
	});
});
