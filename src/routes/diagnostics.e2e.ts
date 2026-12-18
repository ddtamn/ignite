import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

async function startDemo(page: import('@playwright/test').Page): Promise<void> {
	await page.getByTestId('demo-start').click();
	await expect(page.getByTestId('demo-confirm-panel')).toBeVisible();
	await expect(page.getByTestId('demo-confirm-start')).toBeDisabled();
	await page.getByTestId('demo-confirm-checkbox').check();
	await page.getByTestId('demo-confirm-start').click();
	await expect(page.getByTestId('demo-panel')).toBeVisible();
	await expect(page.getByTestId('provider-state')).toHaveText('running');
}

test.describe('Phase 2 diagnostics — simulated provider', () => {
	test('renders all diagnostics panels and starts idle without camera access', async ({ page }) => {
		await page.goto('/operator/diagnostics');
		await expect(page.getByRole('heading', { name: 'Hand Tracking Diagnostics' })).toBeVisible();
		await expect(page.getByTestId('preview-canvas')).toBeVisible();
		await expect(page.getByTestId('mode-badge')).toHaveText('BELUM AKTIF');
		await expect(page.getByTestId('provider-state')).toHaveText('idle');
		await expect(page.getByTestId('delegate-status')).toHaveText('unknown');
		await expect(page.getByTestId('inference-fps')).toHaveText('0.0');
		await expect(page.getByTestId('tracking-loss-count')).toHaveText('0');
		await expect(page.getByTestId('hold-progress')).toHaveAttribute('data-value', '0');
		await expect(page.getByTestId('features-list')).toContainText('Web Worker');
		await expect(page.getByTestId('features-list')).toContainText('WebGL2');
		await expect(page.getByTestId('zone-status-zone-1')).toContainText('Kosong');
		await expect(page.getByTestId('zone-status-zone-2')).toContainText('Kosong');
		await expect(page.getByText('Tidak ada tangan terdeteksi pada frame terakhir.')).toBeVisible();
		// Controls requested for calibration are present.
		for (const id of [
			'camera-device-select',
			'camera-resolution-select',
			'mirror-checkbox',
			'rotation-select',
			'numhands-select',
			'min-detection-confidence',
			'max-inference-fps',
			'rect-x',
			'zone-0-x',
			'zone-0-radius',
			'smoothing',
			'grace-ms',
			'zone-count-select',
			'save-calibration',
			'reset-calibration',
			'benchmark-start',
			'export-json',
			'export-markdown'
		]) {
			await expect(page.getByTestId(id)).toBeVisible();
		}
	});

	test('requires confirmation for Demo Mode and rejects unconfirmed activation', async ({
		page
	}) => {
		await page.goto('/operator/diagnostics');
		await page.getByTestId('demo-start').click();
		await expect(page.getByTestId('demo-confirm-panel')).toBeVisible();
		await expect(page.getByTestId('provider-state')).toHaveText('idle');
		await page.getByTestId('demo-confirm-start').click({ force: true });
		await expect(page.getByTestId('provider-state')).toHaveText('idle');
		await page.getByTestId('demo-cancel').click();
		await expect(page.getByTestId('demo-confirm-panel')).toHaveCount(0);
		await expect(page.getByTestId('mode-badge')).toHaveText('BELUM AKTIF');
	});

	test('two simulated hands validate open palm, bind zones, fill hold, and handle fist + tracking loss', async ({
		page
	}) => {
		await page.goto('/operator/diagnostics');
		await startDemo(page);

		await expect(page.getByTestId('mode-badge')).toHaveText('DEMO SIMULASI');
		await expect(page.getByTestId('delegate-status')).toHaveText('SIMULATED');
		await expect(page.getByTestId('camera-resolution')).toHaveText('1280×720');
		await expect(page.getByTestId('start-camera')).toBeDisabled();

		await expect(page.getByTestId('hand-open-palm-hand-1')).toHaveText('OPEN PALM');
		await expect(page.getByTestId('hand-open-palm-hand-2')).toHaveText('OPEN PALM');
		await expect(page.getByTestId('zone-status-zone-1')).toContainText('Terisi');
		await expect(page.getByTestId('zone-status-zone-2')).toContainText('Terisi');
		await expect(page.getByTestId('hand-assignment-hand-1')).toHaveText('zone-1');
		await expect(page.getByTestId('hand-assignment-hand-2')).toHaveText('zone-2');

		// Hold progress is time based and starts filling while both zones are occupied.
		await expect
			.poll(async () => Number(await page.getByTestId('hold-progress').getAttribute('data-value')))
			.toBeGreaterThan(0.02);
		await expect
			.poll(async () => Number(await page.getByTestId('inference-fps').innerText()))
			.toBeGreaterThan(5);

		// Invalid gesture on hand 1: open palm rejected, zone-1 released, hold resets.
		await page.getByTestId('scenario-select').selectOption('two-fist');
		await expect(page.getByTestId('hand-open-palm-hand-1')).toContainText('TIDAK VALID');
		await expect(page.getByTestId('zone-status-zone-1')).toContainText('Kosong');
		await expect(page.getByTestId('zone-status-zone-2')).toContainText('Terisi');
		await expect(page.getByTestId('hold-progress')).toHaveAttribute('data-value', '0');

		// One open hand, then simulated tracking loss: binding released after grace, loss counter grows.
		await page.getByTestId('scenario-select').selectOption('one-open');
		await expect(page.getByTestId('zone-status-zone-1')).toContainText('Terisi');
		await expect(page.getByTestId('hand-open-palm-hand-1')).toHaveText('OPEN PALM');
		await page.getByTestId('simulate-loss').click();
		await expect
			.poll(async () => Number(await page.getByTestId('tracking-loss-count').innerText()))
			.toBeGreaterThan(0);
		await expect(page.getByTestId('zone-status-zone-1')).toContainText('Kosong');
		await expect(page.getByTestId('hold-progress')).toHaveAttribute('data-value', '0');
	});

	test('calibration controls, zone count and reset apply to the pipeline', async ({ page }) => {
		await page.goto('/operator/diagnostics');
		await startDemo(page);
		await expect(page.getByTestId('zone-status-zone-2')).toBeVisible();

		await page.getByTestId('zone-count-select').selectOption('1');
		await expect(page.getByTestId('zone-status-zone-2')).toHaveCount(0);
		await expect(page.getByTestId('hand-open-palm-hand-1')).toHaveText('OPEN PALM');
		await expect(page.getByTestId('zone-status-zone-1')).toContainText('Terisi');

		await page.getByTestId('mirror-checkbox').click();
		await expect(page.getByTestId('hand-open-palm-hand-1')).toHaveText('OPEN PALM');

		await page.getByTestId('save-calibration').click();
		await expect(page.getByText('Kalibrasi disimpan ke event aktif.')).toBeVisible();

		await page.getByTestId('reset-calibration').click();
		await expect(page.getByTestId('zone-status-zone-2')).toBeVisible();
		await expect(page.getByText('Kalibrasi direset ke default dan disimpan.')).toBeVisible();
		await expect(page.getByTestId('hand-open-palm-hand-1')).toHaveText('OPEN PALM');
		await expect(page.getByTestId('zone-status-zone-1')).toContainText('Terisi');
	});

	test('starts the 60-second benchmark and cancels it when the provider stops', async ({
		page
	}) => {
		await page.goto('/operator/diagnostics');
		await startDemo(page);
		await expect(page.getByTestId('benchmark-start')).toBeEnabled();
		await page.getByTestId('benchmark-start').click();
		await expect(page.getByTestId('benchmark-status')).toContainText('Berjalan');
		await page.getByTestId('benchmark-start').click({ force: true });
		await page.getByTestId('stop-provider').click();
		await expect(page.getByTestId('benchmark-status')).toHaveCount(0);
		await expect(page.getByTestId('benchmark-start')).toBeDisabled();
		await expect(page.getByTestId('benchmark-result')).toHaveCount(0);
	});

	test('exports JSON and Markdown diagnostic reports without camera frames', async ({ page }) => {
		await page.goto('/operator/diagnostics');
		await startDemo(page);
		await expect(page.getByTestId('zone-status-zone-1')).toContainText('Terisi');
		await expect(page.getByTestId('zone-status-zone-2')).toContainText('Terisi');

		const jsonDownloadPromise = page.waitForEvent('download');
		await page.getByTestId('export-json').click();
		const jsonDownload = await jsonDownloadPromise;
		const jsonPath = await jsonDownload.path();
		expect(jsonPath).toBeTruthy();
		const jsonText = await readFile(jsonPath as string, 'utf8');
		const report = JSON.parse(jsonText);
		expect(report.reportVersion).toBe('weblwk-ils.diagnostics.v1');
		expect(report.source).toBe('simulated');
		expect(report.simulated).toBe(true);
		expect(report.cameraFramesIncluded).toBe(false);
		expect(report.hardwareValidationNotice).toContain('NOT real camera');
		expect(report.provider.delegate).toBe('SIMULATED');
		expect(report.calibration.zones).toHaveLength(2);
		expect(report.features.length).toBeGreaterThan(4);
		expect(report.pipeline.zones).toHaveLength(2);
		expect(report.pipeline.hands.length).toBeGreaterThan(0);
		expect(report.pipeline.hands[0]).not.toHaveProperty('landmarks');
		expect(Array.isArray(report.pipeline.hands[0].rejectReasons)).toBe(true);
		expect(jsonText).not.toContain('data:image');
		expect(jsonText).not.toContain('"bitmap"');
		expect(report.benchmark).toBeNull();

		const mdDownloadPromise = page.waitForEvent('download');
		await page.getByTestId('export-markdown').click();
		const mdDownload = await mdDownloadPromise;
		const mdPath = await mdDownload.path();
		const mdText = await readFile(mdPath as string, 'utf8');
		expect(mdText).toContain('# Ignite — Diagnostic Report');
		expect(mdText).toContain('Source: **simulated**');
		expect(mdText).toContain('SIMULATED');
		expect(mdText).toContain('Camera frames included: no');
		expect(mdText).toContain('handedness score is label confidence only');
	});
});

test.describe('Phase 2 diagnostics — live pipeline with fake camera', () => {
	test('starts local MediaPipe worker, reports delegate and FPS, makes no external requests, stops cleanly', async ({
		page
	}) => {
		test.setTimeout(120_000);
		const external: string[] = [];
		const localRequests: string[] = [];
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
			localRequests.push(url.pathname);
			if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')
				external.push(request.url());
		});

		await page.goto('/operator/diagnostics');
		await expect(page.getByTestId('start-camera')).toBeEnabled();
		await page.getByTestId('start-camera').click();

		await expect(page.getByTestId('provider-state')).toHaveText('running', { timeout: 60_000 });
		await expect(page.getByTestId('mode-badge')).toHaveText('LIVE CAMERA');
		await expect(page.getByTestId('delegate-status')).toHaveText(/^(GPU|CPU)$/);
		await expect(page.getByTestId('camera-resolution')).toHaveText(/^\d+×\d+$/);
		await expect
			.poll(async () => Number(await page.getByTestId('inference-fps').innerText()), {
				timeout: 30_000
			})
			.toBeGreaterThan(0);

		expect(localRequests.some((path) => path.includes('hand-landmarker.worker'))).toBe(true);
		expect(localRequests.some((path) => path.includes('/models/hand_landmarker.task'))).toBe(true);
		expect(localRequests.some((path) => path.includes('/mediapipe/wasm/'))).toBe(true);
		expect(external).toEqual([]);

		await page.getByTestId('stop-provider').click();
		await expect(page.getByTestId('provider-state')).toHaveText('idle');
		await expect(page.getByTestId('mode-badge')).toHaveText('BELUM AKTIF');
	});
});
