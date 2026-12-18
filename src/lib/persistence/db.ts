import { CURRENT_SCHEMA_VERSION } from '../domain/schemas';

export const DB_NAME = 'weblwk-ils';
export const DB_VERSION = 1;

export const STORES = {
	events: 'events',
	assets: 'assets',
	calibrations: 'calibrations',
	settings: 'settings',
	meta: 'meta'
} as const;

export interface MetaRecord {
	key: string;
	value: unknown;
}

export function openDatabase(
	factory: IDBFactory = indexedDB,
	name = DB_NAME
): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = factory.open(name, DB_VERSION);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(STORES.events)) {
				db.createObjectStore(STORES.events, { keyPath: 'id' });
			}
			if (!db.objectStoreNames.contains(STORES.assets)) {
				db.createObjectStore(STORES.assets, { keyPath: 'assetId' });
			}
			if (!db.objectStoreNames.contains(STORES.calibrations)) {
				db.createObjectStore(STORES.calibrations, { keyPath: 'eventId' });
			}
			if (!db.objectStoreNames.contains(STORES.settings)) {
				db.createObjectStore(STORES.settings);
			}
			if (!db.objectStoreNames.contains(STORES.meta)) {
				db.createObjectStore(STORES.meta);
			}
			const tx = request.transaction;
			if (tx) {
				tx.objectStore(STORES.meta).put(
					{ key: 'schemaVersion', value: CURRENT_SCHEMA_VERSION },
					'schemaVersion'
				);
			}
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
		request.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'));
	});
}

export function closeDatabase(db: IDBDatabase): void {
	db.close();
}

export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
	});
}

export function transactionDone(tx: IDBTransaction): Promise<void> {
	return new Promise((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
		tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
	});
}

export async function getMeta<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
	const tx = db.transaction(STORES.meta, 'readonly');
	const record = (await requestToPromise(tx.objectStore(STORES.meta).get(key))) as
		| MetaRecord
		| undefined;
	return record?.value as T | undefined;
}

export async function setMeta(db: IDBDatabase, key: string, value: unknown): Promise<void> {
	const tx = db.transaction(STORES.meta, 'readwrite');
	tx.objectStore(STORES.meta).put({ key, value }, key);
	await transactionDone(tx);
}

export async function getSetting<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
	const tx = db.transaction(STORES.settings, 'readonly');
	return (await requestToPromise(tx.objectStore(STORES.settings).get(key))) as T | undefined;
}

export async function setSetting(db: IDBDatabase, key: string, value: unknown): Promise<void> {
	const tx = db.transaction(STORES.settings, 'readwrite');
	tx.objectStore(STORES.settings).put(value, key);
	await transactionDone(tx);
}
