import { expect, it } from 'vitest';
import { createDefaultEvent } from '../domain/defaults';
import { OperatorRuntime } from './runtime.svelte';

it('rejects a live theme switch after the ceremony leaves READY', async () => {
	const runtime = new OperatorRuntime();
	const event = createDefaultEvent(new Date('2026-12-19T00:00:00Z'), 'evt-theme-guard');
	runtime.activeEvent = event;
	runtime.events = [event];
	runtime.ceremonyState = {
		...runtime.ceremonyState,
		name: 'HOLDING'
	} as OperatorRuntime['ceremonyState'];
	(runtime as unknown as { db: IDBDatabase | null }).db = {} as IDBDatabase;

	const changed = structuredClone(event);
	changed.theme.themeId = 'corporate';
	const result = await runtime.updateEvent(event.id, changed);

	expect(result).toEqual({ ok: false, error: 'Theme hanya dapat diganti saat seremoni READY.' });
	expect(runtime.activeEvent?.theme.themeId).toBe('signature');
	expect(runtime.ceremonyState.name).toBe('HOLDING');
});
