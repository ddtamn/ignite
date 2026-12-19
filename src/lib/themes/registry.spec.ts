import { describe, expect, it } from 'vitest';
import { createThemeRenderer, THEME_DEFINITIONS } from './registry';

describe('theme renderer registry', () => {
	it('registers a renderer for each built-in theme', () => {
		expect(THEME_DEFINITIONS.map((theme) => theme.id)).toEqual([
			'signature',
			'corporate',
			'energy'
		]);

		for (const theme of THEME_DEFINITIONS) {
			const renderer = createThemeRenderer(theme.id);
			expect(renderer.id).toBe(theme.id);
			expect(typeof renderer.attachContext).toBe('function');
			expect(typeof renderer.resize).toBe('function');
			expect(typeof renderer.render).toBe('function');
			renderer.dispose();
		}
	});
});
