import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { CalibrationProfile, EventProfile } from '../domain/types';
import { parseCalibration, parseEvent } from './repository';

export const BUNDLE_FORMAT = 'weblwk-ils';
export const MAX_BUNDLE_BYTES = 250 * 1024 * 1024;
export const MAX_BUNDLE_ENTRIES = 100;

export interface BundleAssetInput {
	assetId: string;
	name: string;
	mime: string;
	data: Uint8Array;
}

export interface BundleAsset extends BundleAssetInput {
	kind: 'image' | 'audio' | 'video';
}

export interface ImportedBundle {
	manifest: {
		format: string;
		schemaVersion: number;
		exportedAt: string;
		appVersion: string;
		eventId: string;
	};
	event: EventProfile;
	calibration?: CalibrationProfile;
	assets: BundleAsset[];
	totalBytes: number;
}

export class BundleValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'BundleValidationError';
	}
}

const MIME_BY_EXT: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	webp: 'image/webp',
	mp4: 'video/mp4',
	webm: 'video/webm',
	mov: 'video/quicktime',
	m4v: 'video/x-m4v',
	ogv: 'video/ogg',
	mkv: 'video/x-matroska',
	avi: 'video/x-msvideo',
	mpg: 'video/mpeg',
	mpeg: 'video/mpeg',
	'3gp': 'video/3gpp',
	wav: 'audio/wav',
	ogg: 'audio/ogg',
	mp3: 'audio/mpeg'
};

const KIND_BY_MIME: Record<string, BundleAsset['kind']> = {
	'image/png': 'image',
	'image/jpeg': 'image',
	'image/webp': 'image',
	'video/mp4': 'video',
	'video/webm': 'video',
	'video/quicktime': 'video',
	'video/x-m4v': 'video',
	'video/ogg': 'video',
	'video/x-matroska': 'video',
	'video/x-msvideo': 'video',
	'video/mpeg': 'video',
	'video/3gpp': 'video',
	'audio/wav': 'audio',
	'audio/ogg': 'audio',
	'audio/mpeg': 'audio'
};

export const ASSET_LIMITS: Record<BundleAsset['kind'], number> = {
	image: 8 * 1024 * 1024,
	audio: 12 * 1024 * 1024,
	video: 80 * 1024 * 1024
};

function extOf(name: string): string {
	const index = name.lastIndexOf('.');
	return index >= 0 ? name.slice(index + 1).toLowerCase() : '';
}

export function extensionForMime(mime: string): string {
	const entry = Object.entries(MIME_BY_EXT).find(([, value]) => value === mime);
	return entry ? entry[0] : 'bin';
}

function isUnsafePath(path: string): boolean {
	if (!path || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return true;
	if (/^[a-zA-Z]:/.test(path)) return true;
	return path.split('/').some((part) => part === '..' || part === '.' || part === '');
}

function startsWithBytes(data: Uint8Array, bytes: number[]): boolean {
	if (data.length < bytes.length) return false;
	return bytes.every((byte, index) => data[index] === byte);
}

function isVideoMime(mime: string): boolean {
	return /^video\/[a-z0-9.+-]+$/i.test(mime);
}

function kindForMime(mime: string): BundleAsset['kind'] | undefined {
	return KIND_BY_MIME[mime] ?? (isVideoMime(mime) ? 'video' : undefined);
}

export function detectAssetMime(
	name: string,
	data: Uint8Array,
	declaredMime?: string
): string | null {
	const ext = extOf(name);
	const expected = MIME_BY_EXT[ext];
	if (!expected) return declaredMime && isVideoMime(declaredMime) ? declaredMime : null;
	const text = (offset: number, length: number) =>
		String.fromCharCode(...data.subarray(offset, offset + length));
	switch (expected) {
		case 'image/png':
			return startsWithBytes(data, [0x89, 0x50, 0x4e, 0x47]) ? expected : null;
		case 'image/jpeg':
			return startsWithBytes(data, [0xff, 0xd8, 0xff]) ? expected : null;
		case 'image/webp':
			return text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP' ? expected : null;
		case 'video/mp4':
			return text(4, 4) === 'ftyp' ? expected : null;
		case 'video/webm':
			return startsWithBytes(data, [0x1a, 0x45, 0xdf, 0xa3]) ? expected : null;
		case 'audio/wav':
			return text(0, 4) === 'RIFF' && text(8, 4) === 'WAVE' ? expected : null;
		case 'audio/ogg':
			return text(0, 4) === 'OggS' ? expected : null;
		case 'audio/mpeg':
			return text(0, 3) === 'ID3' ||
				startsWithBytes(data, [0xff, 0xfb]) ||
				startsWithBytes(data, [0xff, 0xf3]) ||
				startsWithBytes(data, [0xff, 0xf2])
				? expected
				: null;
		default:
			return expected.startsWith('video/') && (!declaredMime || expected === declaredMime)
				? expected
				: null;
	}
}

export function validateUploadFile(
	file: { name: string; type: string; size: number },
	expectedKind: BundleAsset['kind']
): { ok: true; mime: string } | { ok: false; error: string } {
	const ext = extOf(file.name);
	const extensionMime = MIME_BY_EXT[ext];
	const mime =
		extensionMime ?? (expectedKind === 'video' && isVideoMime(file.type) ? file.type : undefined);
	if (!mime)
		return {
			ok: false,
			error:
				'Tipe file tidak didukung. Gunakan PNG, JPG, WebP, video yang didukung browser, WAV, OGG, atau MP3.'
		};
	if (kindForMime(mime) !== expectedKind) {
		return {
			ok: false,
			error: `File ini bukan ${expectedKind === 'image' ? 'gambar' : expectedKind === 'video' ? 'video' : 'audio'} yang didukung.`
		};
	}
	if (file.type && file.type !== mime && !(mime === 'image/jpeg' && file.type === 'image/jpg')) {
		return { ok: false, error: 'Tipe MIME file tidak sesuai dengan ekstensinya.' };
	}
	const limit = ASSET_LIMITS[expectedKind];
	if (file.size > limit) {
		return {
			ok: false,
			error: `Ukuran file melebihi batas ${Math.round(limit / (1024 * 1024))} MB.`
		};
	}
	return { ok: true, mime };
}

export function exportEventBundle(
	event: EventProfile,
	calibration: CalibrationProfile | undefined,
	assets: BundleAssetInput[],
	appVersion = '0.2.0'
): Uint8Array {
	const entries: Record<string, Uint8Array> = {};
	const assetTypes: Record<string, string> = {};
	entries['event.json'] = strToU8(JSON.stringify(event, null, 2));
	if (calibration) {
		entries['calibration.json'] = strToU8(JSON.stringify(calibration, null, 2));
	}
	for (const asset of assets) {
		const ext = extOf(asset.name) || extensionForMime(asset.mime);
		const path = `assets/${asset.assetId}.${ext}`;
		entries[path] = asset.data;
		assetTypes[path] = asset.mime;
	}
	entries['manifest.json'] = strToU8(
		JSON.stringify(
			{
				format: BUNDLE_FORMAT,
				schemaVersion: 1,
				exportedAt: new Date().toISOString(),
				appVersion,
				eventId: event.id,
				assetTypes
			},
			null,
			2
		)
	);
	return zipSync(entries, { level: 6 });
}

export function importEventBundle(bytes: Uint8Array): ImportedBundle {
	if (bytes.byteLength > MAX_BUNDLE_BYTES) {
		throw new BundleValidationError('Ukuran file melebihi batas 250 MB.');
	}
	let entries: Record<string, Uint8Array>;
	try {
		entries = unzipSync(bytes);
	} catch {
		throw new BundleValidationError('File .weblwk tidak dapat dibuka. Pastikan file ZIP valid.');
	}
	const names = Object.keys(entries);
	if (names.length === 0) throw new BundleValidationError('File .weblwk kosong.');
	if (names.length > MAX_BUNDLE_ENTRIES) {
		throw new BundleValidationError('Jumlah entry ZIP melebihi batas 100.');
	}
	let totalBytes = 0;
	for (const name of names) {
		if (isUnsafePath(name)) throw new BundleValidationError('Path di dalam ZIP tidak aman.');
		const data = entries[name];
		if (!data) continue;
		totalBytes += data.byteLength;
		if (totalBytes > MAX_BUNDLE_BYTES) {
			throw new BundleValidationError('Ukuran isi ZIP melebihi batas 250 MB.');
		}
		const allowed =
			name === 'manifest.json' ||
			name === 'event.json' ||
			name === 'calibration.json' ||
			name.startsWith('assets/');
		if (!allowed) throw new BundleValidationError(`Entry tidak diizinkan: ${name}`);
	}
	if (!entries['manifest.json'] || !entries['event.json']) {
		throw new BundleValidationError('Bundle harus memiliki manifest.json dan event.json.');
	}
	let manifestRaw: unknown;
	let eventRaw: unknown;
	let calibrationRaw: unknown;
	try {
		manifestRaw = JSON.parse(strFromU8(entries['manifest.json']));
		eventRaw = JSON.parse(strFromU8(entries['event.json']));
		if (entries['calibration.json'])
			calibrationRaw = JSON.parse(strFromU8(entries['calibration.json']));
	} catch {
		throw new BundleValidationError('JSON di dalam bundle tidak valid.');
	}
	if (typeof manifestRaw !== 'object' || manifestRaw === null) {
		throw new BundleValidationError('Manifest tidak valid.');
	}
	const manifest = manifestRaw as Record<string, unknown>;
	if (manifest.format !== BUNDLE_FORMAT) {
		throw new BundleValidationError('Format bundle bukan weblwk-ils.');
	}
	if (manifest.schemaVersion !== 1) {
		throw new BundleValidationError(
			`Schema bundle versi ${String(manifest.schemaVersion)} tidak didukung.`
		);
	}
	const declaredAssetTypes =
		typeof manifest.assetTypes === 'object' && manifest.assetTypes !== null
			? (manifest.assetTypes as Record<string, unknown>)
			: {};
	let event: EventProfile;
	try {
		event = parseEvent(eventRaw);
	} catch (error) {
		throw new BundleValidationError(error instanceof Error ? error.message : 'Event tidak valid.');
	}
	let calibration: CalibrationProfile | undefined;
	if (calibrationRaw !== undefined) {
		try {
			calibration = parseCalibration(calibrationRaw);
		} catch (error) {
			throw new BundleValidationError(
				error instanceof Error ? error.message : 'Kalibrasi tidak valid.'
			);
		}
		if (calibration.zones.length !== event.ceremony.zoneCount) {
			throw new BundleValidationError(
				'Jumlah zone kalibrasi tidak cocok dengan jumlah peserta event.'
			);
		}
	}
	const assets: BundleAsset[] = [];
	for (const [name, data] of Object.entries(entries)) {
		if (!name.startsWith('assets/')) continue;
		const declaredMime = declaredAssetTypes[name];
		const mime = detectAssetMime(
			name,
			data,
			typeof declaredMime === 'string' ? declaredMime : undefined
		);
		if (!mime) throw new BundleValidationError(`Isi asset tidak cocok dengan ekstensinya: ${name}`);
		if (typeof declaredMime === 'string' && declaredMime !== mime) {
			throw new BundleValidationError(`Tipe asset tidak cocok dengan manifest: ${name}`);
		}
		const kind = kindForMime(mime);
		if (!kind) throw new BundleValidationError(`Jenis asset tidak didukung: ${name}`);
		if (data.byteLength > ASSET_LIMITS[kind]) {
			throw new BundleValidationError(`Asset ${name} melebihi batas ukuran.`);
		}
		const base = name.slice('assets/'.length);
		const extIndex = base.lastIndexOf('.');
		const assetId = extIndex >= 0 ? base.slice(0, extIndex) : base;
		assets.push({
			assetId,
			name: `${assetId}.${extOf(name)}`,
			mime,
			kind,
			data
		});
	}
	return {
		manifest: {
			format: BUNDLE_FORMAT,
			schemaVersion: 1,
			exportedAt: typeof manifest.exportedAt === 'string' ? manifest.exportedAt : '',
			appVersion: typeof manifest.appVersion === 'string' ? manifest.appVersion : '',
			eventId: typeof manifest.eventId === 'string' ? manifest.eventId : event.id
		},
		event,
		calibration,
		assets,
		totalBytes
	};
}
