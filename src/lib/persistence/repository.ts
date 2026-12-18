import { createDefaultCalibration, createDefaultEvent } from '../domain/defaults';
import { calibrationProfileSchema, eventProfileSchema } from '../domain/schemas';
import type { CalibrationProfile, EventProfile } from '../domain/types';
import { getSetting, requestToPromise, STORES, setSetting, transactionDone } from './db';

export class PersistenceValidationError extends Error {
	readonly code: string;
	constructor(code: string, message: string) {
		super(message);
		this.name = 'PersistenceValidationError';
		this.code = code;
	}
}

export interface StoredAsset {
	assetId: string;
	eventId: string;
	kind: 'image' | 'audio' | 'video';
	mime: string;
	name: string;
	size: number;
	blob: Blob;
	createdAt: string;
}

export interface EventListResult {
	events: EventProfile[];
	corruptIds: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

export function parseEvent(raw: unknown): EventProfile {
	const result = eventProfileSchema.safeParse(raw);
	if (!result.success) {
		throw new PersistenceValidationError('INVALID_EVENT', 'Event profile failed validation.');
	}
	if (result.data.schemaVersion !== 1) {
		throw new PersistenceValidationError(
			'UNSUPPORTED_SCHEMA',
			`Unsupported event schema version ${result.data.schemaVersion}.`
		);
	}
	return result.data;
}

export function parseCalibration(raw: unknown): CalibrationProfile {
	const result = calibrationProfileSchema.safeParse(raw);
	if (!result.success) {
		throw new PersistenceValidationError(
			'INVALID_CALIBRATION',
			'Calibration profile failed validation.'
		);
	}
	if (result.data.schemaVersion !== 1) {
		throw new PersistenceValidationError(
			'UNSUPPORTED_SCHEMA',
			`Unsupported calibration schema version ${result.data.schemaVersion}.`
		);
	}
	return result.data;
}

export async function listEventRecords(db: IDBDatabase): Promise<EventListResult> {
	const tx = db.transaction(STORES.events, 'readonly');
	const raw = (await requestToPromise(tx.objectStore(STORES.events).getAll())) as unknown[];
	const events: EventProfile[] = [];
	const corruptIds: string[] = [];
	for (const item of raw) {
		try {
			events.push(parseEvent(item));
		} catch {
			if (isRecord(item) && typeof item.id === 'string') corruptIds.push(item.id);
		}
	}
	return { events, corruptIds };
}

export async function getEvent(db: IDBDatabase, id: string): Promise<EventProfile | null> {
	const tx = db.transaction(STORES.events, 'readonly');
	const raw = await requestToPromise(tx.objectStore(STORES.events).get(id));
	if (raw === undefined) return null;
	try {
		return parseEvent(raw);
	} catch {
		return null;
	}
}

export async function saveEvent(db: IDBDatabase, event: EventProfile): Promise<EventProfile> {
	const parsed = parseEvent(event);
	const tx = db.transaction(STORES.events, 'readwrite');
	tx.objectStore(STORES.events).put(parsed);
	await transactionDone(tx);
	return parsed;
}

export async function getCalibration(
	db: IDBDatabase,
	eventId: string
): Promise<CalibrationProfile | null> {
	const tx = db.transaction(STORES.calibrations, 'readonly');
	const raw = await requestToPromise(tx.objectStore(STORES.calibrations).get(eventId));
	if (raw === undefined) return null;
	try {
		return parseCalibration(raw);
	} catch {
		return null;
	}
}

export async function saveCalibration(
	db: IDBDatabase,
	calibration: CalibrationProfile
): Promise<CalibrationProfile> {
	const parsed = parseCalibration(calibration);
	const tx = db.transaction(STORES.calibrations, 'readwrite');
	tx.objectStore(STORES.calibrations).put(parsed);
	await transactionDone(tx);
	return parsed;
}

export async function putAsset(db: IDBDatabase, asset: StoredAsset): Promise<void> {
	const tx = db.transaction(STORES.assets, 'readwrite');
	tx.objectStore(STORES.assets).put(asset);
	await transactionDone(tx);
}

export async function getAsset(db: IDBDatabase, assetId: string): Promise<StoredAsset | null> {
	const tx = db.transaction(STORES.assets, 'readonly');
	const raw = await requestToPromise(tx.objectStore(STORES.assets).get(assetId));
	return (raw as StoredAsset | undefined) ?? null;
}

export async function deleteEvent(db: IDBDatabase, id: string): Promise<void> {
	const tx = db.transaction(
		[STORES.events, STORES.calibrations, STORES.assets, STORES.settings],
		'readwrite'
	);
	const events = tx.objectStore(STORES.events);
	events.delete(id);
	tx.objectStore(STORES.calibrations).delete(id);

	const assets = tx.objectStore(STORES.assets);
	const assetKeys = await requestToPromise(assets.getAllKeys());
	for (const key of assetKeys) {
		const asset = (await requestToPromise(assets.get(key))) as StoredAsset | undefined;
		if (asset?.eventId === id) assets.delete(key);
	}

	const settings = tx.objectStore(STORES.settings);
	const activeId = await requestToPromise(settings.get('activeEventId'));
	if (activeId === id) {
		const remaining = (await requestToPromise(events.getAll())) as unknown[];
		const nextValid = remaining.find((item) => {
			try {
				parseEvent(item);
				return true;
			} catch {
				return false;
			}
		}) as EventProfile | undefined;
		settings.put(nextValid?.id ?? null, 'activeEventId');
	}
	await transactionDone(tx);
}

export async function getActiveEventId(db: IDBDatabase): Promise<string | null> {
	const value = await getSetting<unknown>(db, 'activeEventId');
	return typeof value === 'string' ? value : null;
}

export async function setActiveEventId(db: IDBDatabase, eventId: string): Promise<void> {
	await setSetting(db, 'activeEventId', eventId);
}

export interface SeedResult {
	events: EventProfile[];
	activeEvent: EventProfile;
	activeCalibration: CalibrationProfile;
	createdDefault: boolean;
	corruptIds: string[];
}

/**
 * Ensures there is at least one valid event, an active event, and a calibration profile.
 * Corrupt events are skipped, never auto-deleted.
 */
export async function ensureSeed(db: IDBDatabase): Promise<SeedResult> {
	const { events, corruptIds } = await listEventRecords(db);
	let createdDefault = false;
	if (events.length === 0) {
		const seeded = createDefaultEvent();
		await saveEvent(db, seeded);
		await saveCalibration(db, createDefaultCalibration(seeded.id, seeded.ceremony.zoneCount));
		await setActiveEventId(db, seeded.id);
		events.push(seeded);
		createdDefault = true;
	}
	const storedActiveId = await getActiveEventId(db);
	let activeEvent = events.find((e) => e.id === storedActiveId) ?? null;
	if (!activeEvent) {
		activeEvent = events[0];
		await setActiveEventId(db, activeEvent.id);
	}
	let activeCalibration = await getCalibration(db, activeEvent.id);
	if (!activeCalibration) {
		activeCalibration = createDefaultCalibration(activeEvent.id, activeEvent.ceremony.zoneCount);
		await saveCalibration(db, activeCalibration);
	}
	return { events, activeEvent, activeCalibration, createdDefault, corruptIds };
}
