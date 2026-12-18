import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createDefaultCalibration, createDefaultEvent } from '../domain/defaults';
import {
	BUNDLE_FORMAT,
	type BundleAsset,
	BundleValidationError,
	detectAssetMime,
	exportEventBundle,
	importEventBundle,
	validateUploadFile
} from './transfer';

const PNG_MAGIC = new Uint8Array([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d
]);
const WAV_MAGIC = new Uint8Array([
	0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20
]);

function makeBundleBytes(entries: Record<string, Uint8Array>): Uint8Array {
	return zipSync(entries, { level: 0 });
}

function rawEntries(bytes: Uint8Array): Record<string, Uint8Array> {
	return unzipSync(bytes);
}

describe('weblwk bundle export/import', () => {
	it('round-trips an event, calibration, and assets', () => {
		const event = {
			...createDefaultEvent(new Date('2026-12-18T00:00:00Z'), 'evt_roundtrip'),
			name: 'Roundtrip Event'
		};
		event.branding.eventLogoAssetId = 'asset_logo';
		const calibration = createDefaultCalibration(event.id, event.ceremony.zoneCount);
		const assets: BundleAsset[] = [
			{
				assetId: 'asset_logo',
				name: 'logo.png',
				mime: 'image/png',
				kind: 'image',
				data: PNG_MAGIC
			},
			{ assetId: 'asset_cue', name: 'cue.wav', mime: 'audio/wav', kind: 'audio', data: WAV_MAGIC }
		];

		const bytes = exportEventBundle(event, calibration, assets);
		const entries = rawEntries(bytes);
		expect(entries['manifest.json']).toBeDefined();
		expect(entries['event.json']).toBeDefined();
		expect(entries['calibration.json']).toBeDefined();
		expect(Object.keys(entries).some((name) => name.startsWith('assets/'))).toBe(true);

		const imported = importEventBundle(bytes);
		expect(imported.manifest.format).toBe(BUNDLE_FORMAT);
		expect(imported.manifest.schemaVersion).toBe(1);
		expect(imported.event.id).toBe('evt_roundtrip');
		expect(imported.event.name).toBe('Roundtrip Event');
		expect(imported.calibration?.zones).toHaveLength(event.ceremony.zoneCount);
		expect(imported.assets).toHaveLength(2);
		expect(imported.assets.find((asset) => asset.assetId === 'asset_logo')?.mime).toBe('image/png');
		expect(imported.assets.find((asset) => asset.assetId === 'asset_cue')?.kind).toBe('audio');
		expect(imported.totalBytes).toBeGreaterThan(0);
	});

	it('preserves a browser-supported video MIME type and its filename in offline bundles', () => {
		const event = createDefaultEvent(new Date('2026-12-18T00:00:00Z'), 'evt_video');
		event.launch.mediaAssetId = 'asset_reveal';
		event.launch.mediaKind = 'video';
		event.launch.mediaFit = 'contain';
		const data = new Uint8Array([1, 2, 3, 4]);
		const bytes = exportEventBundle(event, undefined, [
			{
				assetId: 'asset_reveal',
				name: 'reveal.custom',
				mime: 'video/x-custom',
				data
			}
		]);
		const imported = importEventBundle(bytes);
		expect(imported.event.launch.mediaFit).toBe('contain');
		expect(imported.assets[0].name).toBe('asset_reveal.custom');
		expect(imported.assets[0].mime).toBe('video/x-custom');
		expect(imported.assets[0].data).toEqual(data);
	});

	it('rejects a non-zip payload', () => {
		expect(() => importEventBundle(strToU8('this is not a zip'))).toThrow(BundleValidationError);
	});

	it('rejects wrong format and unsupported schema versions', () => {
		const event = createDefaultEvent(new Date(), 'evt_schema');
		const manifest = {
			format: 'other-app',
			schemaVersion: 1,
			exportedAt: '',
			appVersion: '0.1.0',
			eventId: event.id
		};
		const wrongFormat = makeBundleBytes({
			'manifest.json': strToU8(JSON.stringify(manifest)),
			'event.json': strToU8(JSON.stringify(event))
		});
		expect(() => importEventBundle(wrongFormat)).toThrow(/Format bundle/);

		const wrongSchema = makeBundleBytes({
			'manifest.json': strToU8(
				JSON.stringify({ ...manifest, format: BUNDLE_FORMAT, schemaVersion: 2 })
			),
			'event.json': strToU8(JSON.stringify(event))
		});
		expect(() => importEventBundle(wrongSchema)).toThrow(/Schema bundle/);
	});

	it('rejects disallowed entries, unsafe paths, and missing required files', () => {
		const event = createDefaultEvent(new Date(), 'evt_entries');
		const manifest = {
			format: BUNDLE_FORMAT,
			schemaVersion: 1,
			exportedAt: '',
			appVersion: '0.1.0',
			eventId: event.id
		};
		const base = {
			'manifest.json': strToU8(JSON.stringify(manifest)),
			'event.json': strToU8(JSON.stringify(event))
		};
		expect(() =>
			importEventBundle(makeBundleBytes({ ...base, 'script.js': strToU8('alert(1)') }))
		).toThrow(/Entry tidak diizinkan/);
		expect(() =>
			importEventBundle(makeBundleBytes({ ...base, 'assets/../evil.png': PNG_MAGIC }))
		).toThrow(/Path di dalam ZIP tidak aman/);
		expect(() => importEventBundle(makeBundleBytes({ 'event.json': base['event.json'] }))).toThrow(
			/manifest.json dan event.json/
		);
	});

	it('rejects asset content whose magic bytes do not match the extension', () => {
		const event = createDefaultEvent(new Date(), 'evt_magic');
		const manifest = {
			format: BUNDLE_FORMAT,
			schemaVersion: 1,
			exportedAt: '',
			appVersion: '0.1.0',
			eventId: event.id
		};
		const bytes = makeBundleBytes({
			'manifest.json': strToU8(JSON.stringify(manifest)),
			'event.json': strToU8(JSON.stringify(event)),
			'assets/asset_fake.png': strToU8('not a real png')
		});
		expect(() => importEventBundle(bytes)).toThrow(/Isi asset tidak cocok/);
	});

	it('rejects calibration whose zone count does not match the event', () => {
		const event = createDefaultEvent(new Date(), 'evt_zones');
		event.ceremony.zoneCount = 2;
		const calibration = createDefaultCalibration(event.id, 1);
		const bytes = exportEventBundle(event, calibration, []);
		expect(() => importEventBundle(bytes)).toThrow(/Jumlah zone kalibrasi/);
	});

	it('rejects asset entries above the per-kind limit', () => {
		const event = createDefaultEvent(new Date(), 'evt_big');
		const manifest = {
			format: BUNDLE_FORMAT,
			schemaVersion: 1,
			exportedAt: '',
			appVersion: '0.1.0',
			eventId: event.id
		};
		const oversize = new Uint8Array(8 * 1024 * 1024 + 1);
		oversize.set(PNG_MAGIC);
		const bytes = makeBundleBytes({
			'manifest.json': strToU8(JSON.stringify(manifest)),
			'event.json': strToU8(JSON.stringify(event)),
			'assets/asset_big.png': oversize
		});
		expect(() => importEventBundle(bytes)).toThrow(/melebihi batas ukuran/);
	});

	it('detects supported asset signatures and rejects mismatches', () => {
		expect(detectAssetMime('logo.png', PNG_MAGIC)).toBe('image/png');
		expect(detectAssetMime('cue.wav', WAV_MAGIC)).toBe('audio/wav');
		expect(detectAssetMime('logo.png', WAV_MAGIC)).toBeNull();
		expect(detectAssetMime('file.txt', strToU8('hello'))).toBeNull();
	});
});

describe('validateUploadFile', () => {
	it('accepts supported files within limits', () => {
		expect(
			validateUploadFile({ name: 'logo.webp', type: 'image/webp', size: 1024 }, 'image')
		).toEqual({
			ok: true,
			mime: 'image/webp'
		});
		expect(
			validateUploadFile({ name: 'reveal.mp4', type: 'video/mp4', size: 1024 }, 'video')
		).toEqual({
			ok: true,
			mime: 'video/mp4'
		});
		expect(
			validateUploadFile({ name: 'reveal.mov', type: 'video/quicktime', size: 1024 }, 'video')
		).toEqual({ ok: true, mime: 'video/quicktime' });
		expect(
			validateUploadFile({ name: 'reveal.custom', type: 'video/x-custom', size: 1024 }, 'video')
		).toEqual({ ok: true, mime: 'video/x-custom' });
	});

	it('rejects unsupported extensions, MIME mismatches, wrong kinds, and oversize files', () => {
		expect(
			validateUploadFile({ name: 'logo.svg', type: 'image/svg+xml', size: 100 }, 'image').ok
		).toBe(false);
		expect(
			validateUploadFile({ name: 'logo.png', type: 'image/jpeg', size: 100 }, 'image').ok
		).toBe(false);
		expect(validateUploadFile({ name: 'logo.png', type: 'image/png', size: 100 }, 'video').ok).toBe(
			false
		);
		expect(
			validateUploadFile(
				{ name: 'logo.png', type: 'image/png', size: 8 * 1024 * 1024 + 1 },
				'image'
			).ok
		).toBe(false);
		expect(validateUploadFile({ name: 'cue.mp3', type: '', size: 1024 }, 'audio').ok).toBe(true);
	});
});
