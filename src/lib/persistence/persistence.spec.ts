import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createDefaultCalibration, createDefaultEvent } from '../domain/defaults';
import { closeDatabase, getMeta, getSetting, openDatabase, setSetting } from './db';
import {
	deleteEvent,
	ensureSeed,
	getActiveEventId,
	getAsset,
	getCalibration,
	getEvent,
	listEventRecords,
	PersistenceValidationError,
	parseCalibration,
	parseEvent,
	putAsset,
	type StoredAsset,
	saveCalibration,
	saveEvent,
	setActiveEventId
} from './repository';

const openDbs: IDBDatabase[] = [];

async function freshDb(): Promise<IDBDatabase> {
	const db = await openDatabase(indexedDB, `weblwk-test-${crypto.randomUUID()}`);
	openDbs.push(db);
	return db;
}

afterEach(() => {
	for (const db of openDbs.splice(0)) closeDatabase(db);
});

describe('Persistence — schema and validation', () => {
	it('parses the default event and calibration', () => {
		const event = createDefaultEvent(new Date('2026-12-17T00:00:00Z'));
		expect(parseEvent(event).name).toBe('Ignite Demo');
		expect(parseEvent(event).launch.headline).toBe('Every launch begins with a gesture.');
		expect(parseEvent(event).ceremony.zoneCount).toBe(2);
		expect(parseCalibration(createDefaultCalibration(event.id)).zones).toHaveLength(2);
	});

	it('rejects invalid events and unsupported schema versions', () => {
		const event = createDefaultEvent();
		expect(() =>
			parseEvent({ ...event, branding: { ...event.branding, backgroundColor: 'blue' } })
		).toThrow(PersistenceValidationError);
		try {
			parseEvent({ ...event, schemaVersion: 9 });
			throw new Error('should have thrown');
		} catch (error) {
			expect(error).toBeInstanceOf(PersistenceValidationError);
			expect((error as PersistenceValidationError).code).toBe('UNSUPPORTED_SCHEMA');
		}
	});

	it('rejects invalid zoneCount and durations outside bounds', () => {
		const event = createDefaultEvent();
		expect(() => parseEvent({ ...event, ceremony: { ...event.ceremony, zoneCount: 0 } })).toThrow();
		expect(() => parseEvent({ ...event, ceremony: { ...event.ceremony, zoneCount: 5 } })).toThrow();
		expect(() =>
			parseEvent({ ...event, ceremony: { ...event.ceremony, holdDurationMs: 100 } })
		).toThrow();
	});
});

describe('Persistence — IndexedDB repositories', () => {
	it('opens version 1, stores schema version metadata, and seeds the default event', async () => {
		const db = await freshDb();
		expect(db.version).toBe(1);
		expect(await getMeta<number>(db, 'schemaVersion')).toBe(1);

		const seeded = await ensureSeed(db);
		expect(seeded.createdDefault).toBe(true);
		expect(seeded.events).toHaveLength(1);
		expect(seeded.activeEvent.id).toBe('evt_weblwk_showcase');
		expect(seeded.activeEvent.ceremony.zoneCount).toBe(2);
		expect(seeded.activeCalibration.zones).toHaveLength(2);
		expect(await getActiveEventId(db)).toBe('evt_weblwk_showcase');

		const again = await ensureSeed(db);
		expect(again.createdDefault).toBe(false);
		expect(again.events).toHaveLength(1);
	});

	it('saves, reads, and validates events and calibrations', async () => {
		const db = await freshDb();
		const event = createDefaultEvent();
		await saveEvent(db, event);
		await setActiveEventId(db, event.id);

		const loaded = await getEvent(db, event.id);
		expect(loaded?.launch.headline).toBe('Every launch begins with a gesture.');

		const calibration = createDefaultCalibration(event.id, 2);
		calibration.smoothing = 0.7;
		await saveCalibration(db, calibration);
		const loadedCalibration = await getCalibration(db, event.id);
		expect(loadedCalibration?.smoothing).toBe(0.7);

		const invalid = { ...event, name: '' };
		await expect(saveEvent(db, invalid)).rejects.toBeInstanceOf(PersistenceValidationError);
		expect(await getEvent(db, event.id)).not.toBeNull();
	});

	it('stores settings and assets', async () => {
		const db = await freshDb();
		await setSetting(db, 'operatorPrefs', { volumeMonitor: false });
		expect(await getSetting(db, 'operatorPrefs')).toEqual({ volumeMonitor: false });

		const asset: StoredAsset = {
			assetId: 'asset-1',
			eventId: 'evt_weblwk_showcase',
			kind: 'image',
			mime: 'image/png',
			name: 'logo.png',
			size: 3,
			blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
			createdAt: new Date().toISOString()
		};
		await putAsset(db, asset);
		const loaded = await getAsset(db, 'asset-1');
		expect(loaded?.name).toBe('logo.png');
		expect(loaded?.size).toBe(3);
	});

	it('flags corrupt events instead of crashing and falls back to a valid active event', async () => {
		const db = await freshDb();
		const valid = createDefaultEvent(new Date(), 'evt-valid');
		await saveEvent(db, valid);
		// Write corrupt data directly, bypassing validation.
		const tx = db.transaction('events', 'readwrite');
		tx.objectStore('events').put({ id: 'evt-broken', name: 42 });
		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error);
		});
		await setActiveEventId(db, 'evt-broken');

		const listed = await listEventRecords(db);
		expect(listed.events.map((e) => e.id)).toEqual(['evt-valid']);
		expect(listed.corruptIds).toEqual(['evt-broken']);
		expect(await getEvent(db, 'evt-broken')).toBeNull();

		const seeded = await ensureSeed(db);
		expect(seeded.createdDefault).toBe(false);
		expect(seeded.activeEvent.id).toBe('evt-valid');
		expect(seeded.corruptIds).toEqual(['evt-broken']);
		expect(await getActiveEventId(db)).toBe('evt-valid');
	});

	it('deletes an event with its calibration and assets, then repoints the active event', async () => {
		const db = await freshDb();
		const first = createDefaultEvent(new Date(), 'evt-first');
		const second = createDefaultEvent(new Date(), 'evt-second');
		await saveEvent(db, first);
		await saveEvent(db, second);
		await saveCalibration(db, createDefaultCalibration(first.id, 2));
		await saveCalibration(db, createDefaultCalibration(second.id, 2));
		await setActiveEventId(db, first.id);
		await putAsset(db, {
			assetId: 'asset-first',
			eventId: first.id,
			kind: 'image',
			mime: 'image/png',
			name: 'a.png',
			size: 1,
			blob: new Blob([new Uint8Array([1])]),
			createdAt: new Date().toISOString()
		});
		await putAsset(db, {
			assetId: 'asset-second',
			eventId: second.id,
			kind: 'image',
			mime: 'image/png',
			name: 'b.png',
			size: 1,
			blob: new Blob([new Uint8Array([2])]),
			createdAt: new Date().toISOString()
		});

		await deleteEvent(db, first.id);
		expect(await getEvent(db, first.id)).toBeNull();
		expect(await getCalibration(db, first.id)).toBeNull();
		expect(await getAsset(db, 'asset-first')).toBeNull();
		expect(await getAsset(db, 'asset-second')).not.toBeNull();
		expect(await getActiveEventId(db)).toBe(second.id);
	});
});
