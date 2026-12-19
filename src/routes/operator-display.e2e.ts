import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';

const PNG_1X1 = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3v2QAAAABJRU5ErkJggg==',
	'base64'
);

async function openOperator(page: Page): Promise<void> {
	await page.goto('/operator');
	await expect(page.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
	await expect(page.getByText('Operator aktif')).toBeVisible();
}

async function uploadRevealVideo(page: Page): Promise<void> {
	const encoded = await page.evaluate(async () => {
		if (!MediaRecorder.isTypeSupported('video/webm;codecs=vp8')) {
			throw new Error('This browser cannot create the generated WebM test fixture.');
		}
		const canvas = document.createElement('canvas');
		canvas.width = 320;
		canvas.height = 180;
		const context = canvas.getContext('2d');
		if (!context) throw new Error('Canvas is unavailable for the test fixture.');
		const stream = canvas.captureStream(10);
		const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
		const chunks: Blob[] = [];
		recorder.addEventListener('dataavailable', (event) => {
			if (event.data.size > 0) chunks.push(event.data);
		});
		const stopped = new Promise<void>((resolve) =>
			recorder.addEventListener('stop', () => resolve(), { once: true })
		);
		recorder.start(100);
		for (let frame = 0; frame < 10; frame += 1) {
			context.fillStyle = frame % 2 === 0 ? '#18243f' : '#365b88';
			context.fillRect(0, 0, canvas.width, canvas.height);
			await new Promise((resolve) => window.setTimeout(resolve, 100));
		}
		recorder.stop();
		await stopped;
		stream.getTracks().forEach((track) => {
			track.stop();
		});
		const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
		let binary = '';
		for (const byte of bytes) binary += String.fromCharCode(byte);
		return btoa(binary);
	});
	const buffer = Buffer.from(encoded, 'base64');
	await page.getByTestId('upload-media').setInputFiles({
		name: 'reveal.webm',
		mimeType: 'video/webm',
		buffer
	});
}

async function setSimulatedVisibility(page: Page, state: 'visible' | 'hidden'): Promise<void> {
	await page.evaluate((visibility) => {
		Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibility });
		Object.defineProperty(document, 'hidden', {
			configurable: true,
			value: visibility === 'hidden'
		});
		Object.defineProperty(document, 'hasFocus', {
			configurable: true,
			value: () => visibility === 'visible'
		});
		document.dispatchEvent(new Event('visibilitychange'));
		window.dispatchEvent(new Event(visibility === 'visible' ? 'focus' : 'blur'));
	}, state);
}

test.describe('Phase 4 — Control Room manual override flow', () => {
	test('arms, starts countdown, cancels, launches, reveals, and resets without a camera', async ({
		page
	}) => {
		await openOperator(page);
		const display = await page.context().newPage();
		await display.goto('/display');
		await display.getByRole('button', { name: 'Aktifkan layar penuh' }).click();
		await expect(page.getByTestId('header-display')).toHaveText('Display terhubung');
		await page.getByTestId('mode-manual').check();
		await expect(page.getByTestId('dialog-confirm')).toBeVisible();
		await page.getByTestId('dialog-confirm').click();
		await expect(page.getByTestId('mode-manual')).toBeChecked();

		await expect(page.getByTestId('arm-button')).toBeEnabled();
		await page.getByTestId('arm-button').click();
		await expect(page.getByTestId('control-state')).toHaveText('ARMED');

		await page.getByTestId('countdown-button').click();
		await page.getByTestId('dialog-confirm').click();
		await expect(page.getByTestId('control-state')).toHaveText('COUNTDOWN');

		await page.getByTestId('cancel-button').click();
		await expect(page.getByTestId('control-state')).toHaveText('ARMED');
		await expect(page.getByTestId('control-state')).not.toHaveText('COUNTDOWN');

		await page.getByTestId('launch-button').click();
		await expect(page.getByTestId('dialog-confirm')).toBeVisible();
		await page.getByTestId('dialog-confirm').click();
		await expect(page.getByTestId('control-state')).toHaveText('LAUNCHING');
		await expect(page.getByTestId('control-state')).toHaveText('REVEALED', { timeout: 8000 });
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'REVEALED');

		await page.getByTestId('reset-button').click();
		await expect(page.getByTestId('control-state')).toHaveText('READY', { timeout: 4000 });
	});
});

test.describe('Phase 5 — tracking-driven display and recovery', () => {
	test('demo flow, committed reload recovery, and local Display EStop', async ({ context }) => {
		test.setTimeout(90_000);
		const operator = await context.newPage();
		await openOperator(operator);

		const display = await context.newPage();
		await display.goto('/display');
		await expect(display.getByRole('button', { name: 'Aktifkan layar penuh' })).toBeVisible();
		await display.getByRole('button', { name: 'Aktifkan layar penuh' }).click();
		await expect(operator.getByTestId('header-display')).toHaveText('Display terhubung', {
			timeout: 5000
		});
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'READY', {
			timeout: 5000
		});
		await expect(display.getByRole('button')).toHaveCount(0);
		await expect(display.getByTestId('arm-button')).toHaveCount(0);

		await operator.getByTestId('control-demo-button').click();
		await expect(operator.getByTestId('dialog-confirm')).toBeDisabled();
		await operator.getByTestId('demo-confirm-checkbox').check();
		await operator.getByTestId('dialog-confirm').click();
		await expect(operator.getByTestId('camera-mode-badge')).toHaveText('DEMO SIMULASI');
		await expect(operator.getByTestId('control-provider-state')).toHaveText('running');
		await expect(operator.getByTestId('header-demo')).toBeVisible();

		// One open hand must not fill two zones or advance hold.
		await operator.getByTestId('control-demo-scenario').selectOption('one-open');
		await expect(operator.getByTestId('arm-button')).toBeEnabled();
		await operator.getByTestId('arm-button').click();
		await expect(operator.getByTestId('control-state')).toHaveText('TRACKING');
		await operator.waitForTimeout(700);
		await expect(operator.getByTestId('control-state')).toHaveText('TRACKING');
		await expect(operator.getByTestId('control-hold-progress')).toHaveAttribute('data-value', '0');

		// Two hands complete hold -> countdown -> launch -> reveal.
		await operator.getByTestId('control-demo-scenario').selectOption('two-open');
		await expect(operator.getByTestId('control-state')).toHaveText('HOLDING', { timeout: 8000 });
		await expect(display.locator('.stage')).toHaveAttribute('data-state', /HOLDING|COUNTDOWN/, {
			timeout: 5000
		});
		await display.bringToFront();
		await setSimulatedVisibility(operator, 'hidden');
		await expect.poll(() => operator.evaluate(() => document.visibilityState)).toBe('hidden');
		await expect(operator.getByTestId('control-state')).toHaveText('COUNTDOWN', {
			timeout: 20_000
		});
		await expect(display.locator('.stage')).toHaveAttribute('data-state', /COUNTDOWN|LAUNCHING/, {
			timeout: 10_000
		});
		for (let i = 0; i < 2; i++) {
			await operator.bringToFront();
			await setSimulatedVisibility(operator, 'visible');
			await expect.poll(() => operator.evaluate(() => document.hasFocus())).toBe(true);
			await display.bringToFront();
			await setSimulatedVisibility(operator, 'hidden');
			await expect.poll(() => operator.evaluate(() => document.visibilityState)).toBe('hidden');
		}
		await operator.evaluate(() => {
			const scenario = document.querySelector(
				'[data-testid="control-demo-scenario"]'
			) as HTMLSelectElement;
			scenario.value = 'one-open';
			scenario.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await expect(operator.getByTestId('control-state')).toHaveText('COUNTDOWN');
		await expect(operator.getByTestId('control-state')).toHaveText('REVEALED', { timeout: 12_000 });
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'REVEALED', {
			timeout: 5000
		});
		await expect(display.getByTestId('stage-reveal')).toBeVisible();

		// Reload during REVEALED must not restart launch/countdown.
		await display.reload();
		await expect(display.getByRole('button', { name: 'Aktifkan layar penuh' })).toBeVisible();
		await display.getByRole('button', { name: 'Aktifkan layar penuh' }).click();
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'REVEALED', {
			timeout: 5000
		});
		await expect(display.getByTestId('stage-reveal')).toBeVisible();
		await display.waitForTimeout(700);
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'REVEALED');

		// After commitment the Display remains authoritative if Operator disconnects.
		await operator.close();
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'REVEALED', {
			timeout: 6000
		});
		await display.keyboard.press('Control+Alt+Shift+E');
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'READY', {
			timeout: 5000
		});
	});
});

test.describe('Phase 4–5 — simulated background continuity', () => {
	test('keeps the Display-owned fake-camera provider active while Operator is backgrounded', async ({
		context
	}) => {
		const operator = await context.newPage();
		await openOperator(operator);

		const display = await context.newPage();
		await display.goto('/display');
		await display.getByRole('button', { name: 'Aktifkan layar penuh' }).click();
		await expect(operator.getByTestId('header-display')).toHaveText('Display terhubung', {
			timeout: 5000
		});

		await operator.getByTestId('control-start-camera').click();
		await expect(operator.getByTestId('control-provider-state')).toHaveText('running', {
			timeout: 20_000
		});
		await expect(display.locator('.display-root')).toHaveAttribute(
			'data-provider-state',
			'running'
		);
		await expect
			.poll(async () => Number(await operator.getByTestId('control-fps').textContent()), {
				timeout: 20_000
			})
			.toBeGreaterThan(0);

		await setSimulatedVisibility(operator, 'hidden');
		await expect.poll(() => operator.evaluate(() => document.visibilityState)).toBe('hidden');
		await display.waitForTimeout(4000);
		await expect(display.locator('.display-root')).toHaveAttribute(
			'data-provider-state',
			'running'
		);
		await operator.bringToFront();
		await setSimulatedVisibility(operator, 'visible');
		await expect(operator.getByTestId('control-provider-state')).toHaveText('running');
		await expect
			.poll(async () => Number(await operator.getByTestId('control-fps').textContent()), {
				timeout: 20_000
			})
			.toBeGreaterThan(0);

		for (let i = 0; i < 3; i++) {
			await display.bringToFront();
			await setSimulatedVisibility(operator, 'hidden');
			await expect.poll(() => operator.evaluate(() => document.visibilityState)).toBe('hidden');
			await expect(display.locator('.display-root')).toHaveAttribute(
				'data-provider-state',
				'running'
			);
			await operator.bringToFront();
			await setSimulatedVisibility(operator, 'visible');
			await expect(operator.getByTestId('control-provider-state')).toHaveText('running');
		}
	});
});

test.describe('Phase 5 — fullscreen video reveal', () => {
	test('preloads video, plays once, ignores released hands, holds final frame, resets, and repeats', async ({
		context
	}) => {
		test.setTimeout(120_000);
		const operator = await context.newPage();
		await openOperator(operator);

		const display = await context.newPage();
		await display.addInitScript(() => {
			const stageStates: string[] = [];
			Object.defineProperty(window, '__weblwkStageStates', {
				configurable: true,
				value: stageStates
			});
			const recordState = () => {
				const state = document.querySelector('.stage')?.getAttribute('data-state');
				if (state && stageStates.at(-1) !== state) stageStates.push(state);
			};
			new MutationObserver(recordState).observe(document, {
				attributes: true,
				attributeFilter: ['data-state'],
				childList: true,
				subtree: true
			});
			document.addEventListener('DOMContentLoaded', recordState);
		});
		await display.addInitScript(() => {
			const originalPlay = HTMLMediaElement.prototype.play;
			HTMLMediaElement.prototype.play = function () {
				if (this instanceof HTMLVideoElement) {
					const key = 'weblwk-e2e-video-play-count';
					const count = Number(sessionStorage.getItem(key) ?? '0');
					sessionStorage.setItem(key, String(count + 1));
				}
				return originalPlay.call(this);
			};
		});
		await display.goto('/display');
		await display.getByRole('button', { name: 'Aktifkan layar penuh' }).click();
		await expect(operator.getByTestId('header-display')).toHaveText('Display terhubung');

		await operator.goto('/operator/ceremony');
		const audioEnabled = operator.getByTestId('ceremony-audio-enabled');
		if (await audioEnabled.isChecked()) await audioEnabled.uncheck();
		const autoReset = operator.getByTestId('ceremony-auto-reset');
		if (!(await autoReset.isChecked())) await autoReset.check();
		await operator.getByTestId('ceremony-save').click();
		await expect(
			operator.getByText('Pengaturan seremoni tersimpan dan diterapkan ke engine.')
		).toBeVisible();

		await operator.goto('/operator/appearance');
		await uploadRevealVideo(operator);
		await expect(operator.getByTestId('video-readiness')).toContainText('Status lokal: ready', {
			timeout: 10_000
		});
		await expect(operator.getByTestId('video-metadata')).toContainText('320 × 180');
		await operator.getByTestId('video-fit').selectOption('contain');
		await display.bringToFront();
		await expect
			.poll(() =>
				display.getByTestId('reveal-video').evaluate((video: HTMLVideoElement) => video.readyState)
			)
			.toBeGreaterThanOrEqual(2);
		await operator.bringToFront();
		await expect(operator.getByTestId('video-readiness')).toContainText('Display: ready', {
			timeout: 10_000
		});
		await expect(operator.getByTestId('test-video-playback')).toBeEnabled();
		await operator.getByTestId('test-video-playback').click();
		const previewVideo = operator.locator('.stage').nth(1).locator('video');
		await expect
			.poll(() => previewVideo.evaluate((video: HTMLVideoElement) => !video.paused))
			.toBe(true);
		await operator.goto('/operator');
		await expect(operator.getByTestId('control-state')).toHaveText('READY');
		await expect(operator.getByTestId('readiness-video')).toHaveAttribute('data-status', 'ok');
		await expect(operator.getByTestId('arm-button')).toBeDisabled(); // Automatic needs a provider.
		await expect(operator.getByText('Video reveal siap')).toBeVisible();

		await operator.getByTestId('control-demo-button').click();
		await operator.getByTestId('demo-confirm-checkbox').check();
		await operator.getByTestId('dialog-confirm').click();
		await operator.getByTestId('control-demo-scenario').selectOption('two-open');
		await expect(operator.getByTestId('arm-button')).toBeEnabled();
		await operator.getByTestId('arm-button').click();
		await expect(operator.getByTestId('control-state')).toHaveText('HOLDING', { timeout: 8000 });
		await display.bringToFront();
		await setSimulatedVisibility(operator, 'hidden');
		await expect.poll(() => operator.evaluate(() => document.visibilityState)).toBe('hidden');
		await expect(operator.getByTestId('control-state')).toHaveText('COUNTDOWN', {
			timeout: 20_000
		});

		// Hands are only required to complete the hold. Removing them cannot cancel countdown.
		await operator.evaluate(() => {
			const scenario = document.querySelector(
				'[data-testid="control-demo-scenario"]'
			) as HTMLSelectElement;
			scenario.value = 'one-open';
			scenario.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await expect(operator.getByTestId('control-state')).toHaveText('COUNTDOWN');
		await expect(operator.getByTestId('control-state')).toHaveText('REVEALED', { timeout: 12_000 });
		const firstLaunchStates = await display.evaluate(
			() => (window as unknown as { __weblwkStageStates: string[] }).__weblwkStageStates
		);
		expect(firstLaunchStates).toContain('REVEALED');
		expect(firstLaunchStates).not.toContain('LAUNCHING');
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'REVEALED');
		await expect(display.locator('.stage')).toHaveAttribute('data-video-reveal', 'true');
		await expect(display.locator('.stage .reveal-video')).toBeVisible();
		await expect(display.getByTestId('stage-reveal')).toHaveCount(0);
		const liveVideo = display.locator('.stage .reveal-video');
		await expect(liveVideo).toHaveJSProperty('loop', false);
		await expect(liveVideo).toHaveJSProperty('controls', false);
		await expect(liveVideo).toHaveClass(/video-contain/);
		await expect
			.poll(() => liveVideo.evaluate((video: HTMLVideoElement) => video.ended))
			.toBe(true);
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'REVEALED');
		await expect(display.locator('.stage .reveal-video')).toBeVisible();
		await expect(display.locator('.stage .reveal-video')).toHaveJSProperty('paused', true);
		await expect
			.poll(() => liveVideo.evaluate((video: HTMLVideoElement) => video.currentTime))
			.toBeGreaterThanOrEqual(0.9);
		expect(
			await display.evaluate(() => sessionStorage.getItem('weblwk-e2e-video-play-count'))
		).toBe('1');

		// A display reload restores the final frame and does not call play() again.
		await display.reload();
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'REVEALED', {
			timeout: 10_000
		});
		await expect(display.locator('.stage .reveal-video')).toBeVisible();
		await expect(display.locator('.stage .reveal-video')).toHaveJSProperty('paused', true);
		expect(
			await display.evaluate(() => sessionStorage.getItem('weblwk-e2e-video-play-count'))
		).toBe('1');

		await operator.getByTestId('reset-button').click();
		await expect(operator.getByTestId('control-state')).toHaveText('READY', { timeout: 4000 });
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'READY');
		await expect(display.locator('.stage .reveal-video')).toHaveJSProperty('currentTime', 0);

		// A new launchId permits one new playback after reset.
		await operator.getByTestId('control-demo-button').click();
		await operator.getByTestId('demo-confirm-checkbox').check();
		await operator.getByTestId('dialog-confirm').click();
		await operator.getByTestId('control-demo-scenario').selectOption('two-open');
		await operator.getByTestId('arm-button').click();
		await expect(operator.getByTestId('control-state')).toHaveText('COUNTDOWN', { timeout: 8000 });
		await display.bringToFront();
		await operator.evaluate(() => {
			const scenario = document.querySelector(
				'[data-testid="control-demo-scenario"]'
			) as HTMLSelectElement;
			scenario.value = 'one-open';
			scenario.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await expect(operator.getByTestId('control-state')).toHaveText('REVEALED', { timeout: 12_000 });
		await expect
			.poll(async () =>
				Number(await display.evaluate(() => sessionStorage.getItem('weblwk-e2e-video-play-count')))
			)
			.toBe(2);
	});

	test('blocks Arm for an invalid selected video and falls back visibly to Native Reveal on autoplay failure', async ({
		context
	}) => {
		test.setTimeout(90_000);
		const operator = await context.newPage();
		await openOperator(operator);
		const display = await context.newPage();
		await display.addInitScript(() => {
			const originalPlay = HTMLMediaElement.prototype.play;
			HTMLMediaElement.prototype.play = function () {
				if (this instanceof HTMLVideoElement) {
					return Promise.reject(new DOMException('autoplay blocked', 'NotAllowedError'));
				}
				return originalPlay.call(this);
			};
		});
		await display.goto('/display');
		await display.getByRole('button', { name: 'Aktifkan layar penuh' }).click();
		await operator.goto('/operator/appearance');
		await operator.getByTestId('upload-media').setInputFiles({
			name: 'reveal.mov',
			mimeType: 'video/quicktime',
			buffer: Buffer.from([1, 2, 3, 4])
		});
		await display.bringToFront();
		await expect(operator.getByTestId('video-readiness')).toContainText('Display: error', {
			timeout: 10_000
		});
		await operator.goto('/operator');
		await operator.getByTestId('mode-manual').check();
		await operator.getByTestId('dialog-confirm').click();
		await expect(operator.getByTestId('arm-button')).toBeDisabled();
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'READY');
		await expect(display.locator('body')).not.toContainText('video-decode-failed');

		await operator.goto('/operator/appearance');
		await operator.getByRole('button', { name: 'Hapus' }).click();
		await expect(operator.getByText('Perubahan tampilan tersimpan.')).toBeVisible();
		await uploadRevealVideo(operator);
		await expect(operator.getByTestId('video-readiness')).toContainText('Status lokal: ready', {
			timeout: 10_000
		});
		await display.bringToFront();
		await expect(operator.getByTestId('video-readiness')).toContainText('Display: ready', {
			timeout: 10_000
		});
		await operator.goto('/operator');
		await expect(operator.getByTestId('readiness-video')).toHaveAttribute('data-status', 'ok');
		const manualMode = operator.getByTestId('mode-manual');
		if (!(await manualMode.isChecked())) {
			await manualMode.check();
			await operator.getByTestId('dialog-confirm').click();
		}
		await expect(operator.getByTestId('arm-button')).toBeEnabled();
		await operator.getByTestId('arm-button').click();
		await operator.getByTestId('launch-button').click();
		await operator.getByTestId('dialog-confirm').click();
		await display.bringToFront();
		await expect(operator.getByTestId('control-state')).toHaveText('REVEALED', { timeout: 10_000 });
		await expect(display.getByTestId('stage-reveal')).toBeVisible();
		await expect(display.locator('.stage .reveal-video')).toBeHidden();
		await expect(operator.getByText(/Browser memblokir audio otomatis/)).toBeVisible();
		await expect(display.locator('body')).not.toContainText('autoplay-blocked');
	});
});

test.describe('Phase 4 — event management and bundle transfer', () => {
	test('creates, edits, activates, duplicates, deletes, exports, and imports an event', async ({
		page
	}) => {
		test.setTimeout(60_000);
		await openOperator(page);
		await page.getByTestId('nav-events').click();
		await expect(page.getByRole('heading', { name: 'Events' })).toBeVisible();
		await expect(page.getByTestId('event-list').locator('li')).toHaveCount(1);

		await page.getByTestId('new-event-name').fill('E2E Roadshow');
		await page.getByTestId('new-event-create').click();
		await expect(page.getByTestId('event-list').locator('li')).toHaveCount(2);
		await expect(page.getByTestId('event-name-input')).toHaveValue('E2E Roadshow');

		await page.getByTestId('event-name-input').fill('E2E Roadshow Updated');
		await page.getByTestId('event-save').click();
		await expect(page.getByText('Event tersimpan.')).toBeVisible();

		await page.getByTestId('event-activate').click();
		await expect(page.getByTestId('header-event-name')).toHaveText('E2E Roadshow Updated');
		await expect(page.getByTestId('event-list')).toContainText('E2E Roadshow Updated');

		await page.getByTestId('event-duplicate').click();
		await expect(page.getByTestId('event-list').locator('li')).toHaveCount(3);
		await expect(page.getByTestId('event-name-input')).toHaveValue(/salinan/);

		await page.getByTestId('event-delete').click();
		await expect(page.getByTestId('event-delete-confirm')).toBeVisible();
		await page.getByTestId('event-delete-confirm').click();
		await expect(page.getByTestId('event-list').locator('li')).toHaveCount(2);

		const downloadPromise = page.waitForEvent('download');
		await page.getByTestId('events-export').click();
		const download = await downloadPromise;
		const filePath = await download.path();
		expect(download.suggestedFilename()).toMatch(/\.weblwk$/);

		await page.getByTestId('events-import-input').setInputFiles(filePath as string);
		await expect(page.getByTestId('import-preview')).toBeVisible();
		await expect(page.getByTestId('import-preview')).toContainText('E2E Roadshow Updated');
		await page.getByTestId('import-confirm').click();
		await expect(page.getByTestId('event-list').locator('li')).toHaveCount(3);
		await expect(page.getByText(/Bundle diimpor sebagai event baru/)).toBeVisible();
	});
});

test.describe('Phase 4 — management pages and diagnostics system panel', () => {
	test('calibration wizard, ceremony config, appearance, settings, and diagnostics export work', async ({
		page
	}) => {
		test.setTimeout(90_000);
		await openOperator(page);

		await page.getByTestId('nav-calibration').click();
		await expect(page.getByRole('heading', { name: 'Calibration' })).toBeVisible();
		await expect(page.getByTestId('calibration-device')).toBeVisible();
		await page.locator('ol[aria-label="Langkah kalibrasi"] button').nth(7).click();
		await expect(page.getByText('Langkah 8 dari 8: Simpan & reset')).toBeVisible();
		await page.getByTestId('calibration-reset').click();
		await expect(page.getByText('Kalibrasi direset ke default dan disimpan.')).toBeVisible();

		await page.getByTestId('nav-ceremony').click();
		await expect(page.getByRole('heading', { name: 'Ceremony' })).toBeVisible();
		await page.getByTestId('ceremony-hold').fill('2000');
		await page.getByTestId('ceremony-save').click();
		await expect(
			page.getByText('Pengaturan seremoni tersimpan dan diterapkan ke engine.')
		).toBeVisible();
		await page.reload();
		await expect(page.getByRole('heading', { name: 'Ceremony' })).toBeVisible();
		await expect(page.getByTestId('ceremony-hold')).toHaveValue('2000');

		await page.getByTestId('nav-appearance').click();
		await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible();
		await expect(page.getByTestId('theme-signature')).toBeChecked();
		await page.getByTestId('upload-logo').setInputFiles({
			name: 'fake.png',
			mimeType: 'image/png',
			buffer: Buffer.from('bukan png')
		});
		await expect(page.getByText('Isi file tidak cocok dengan ekstensinya.')).toBeVisible();
		await page.getByTestId('upload-logo').setInputFiles({
			name: 'logo.png',
			mimeType: 'image/png',
			buffer: PNG_1X1
		});
		await page.getByTestId('upload-organizer-logo').setInputFiles({
			name: 'organizer.png',
			mimeType: 'image/png',
			buffer: PNG_1X1
		});
		await expect(page.getByAltText('Preview logo organizer')).toBeVisible();
		await page.getByTestId('theme-quality').selectOption('low');
		await expect(page.getByText('Perubahan tampilan tersimpan.')).toBeVisible({ timeout: 5000 });
		await expect(page.locator('.stage').first()).toBeVisible();
		await expect(page.locator('.stage img').first()).toBeVisible();

		await page.getByTestId('nav-settings').click();
		await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
		await expect(page.getByTestId('settings-display-url')).toHaveValue(/\/display$/);
		await expect(page.getByTestId('prefs-confirm-reset')).toBeChecked();
		await page.getByTestId('prefs-confirm-reset').uncheck();
		await expect(page.getByText('Preferensi operator tersimpan.')).toBeVisible();
		await page.reload();
		await expect(page.getByTestId('prefs-confirm-reset')).not.toBeChecked();

		await page.getByTestId('nav-diagnostics').click();
		await expect(page.getByRole('heading', { name: 'Hand Tracking Diagnostics' })).toBeVisible();
		await expect(page.getByTestId('diagnostics-system-panel')).toBeVisible();
		await expect(page.getByTestId('diagnostics-readiness')).toContainText('Event aktif valid');
		const reportPromise = page.waitForEvent('download');
		await page.getByTestId('diagnostics-export').click();
		const reportDownload = await reportPromise;
		const reportPath = await reportDownload.path();
		const reportText = await readFile(reportPath as string, 'utf8');
		const report = JSON.parse(reportText) as {
			state: { name: string };
			readiness: unknown[];
			internalLog: unknown[];
		};
		expect(report.state.name).toBe('READY');
		expect(report.readiness.length).toBeGreaterThan(5);
		expect(Array.isArray(report.internalLog)).toBe(true);
	});
});

test.describe('Phase 5 — operator reload recovery', () => {
	test('display reconnects to the new operator session after an operator reload', async ({
		context
	}) => {
		const operator = await context.newPage();
		await openOperator(operator);
		const display = await context.newPage();
		await display.goto('/display');
		await display.getByRole('button', { name: 'Aktifkan layar penuh' }).click();
		await expect(operator.getByTestId('header-display')).toHaveText('Display terhubung', {
			timeout: 5000
		});
		await operator.getByTestId('mode-manual').check();
		await operator.getByTestId('dialog-confirm').click();
		await operator.getByTestId('arm-button').click();
		await expect(operator.getByTestId('control-state')).toHaveText('ARMED');
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'ARMED', {
			timeout: 5000
		});

		await operator.reload();
		await expect(operator.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'READY', {
			timeout: 6000
		});
		await expect(operator.getByTestId('header-display')).toHaveText('Display terhubung', {
			timeout: 5000
		});
	});
});

test.describe('Phase 4 — keyboard shortcuts and desktop layout', () => {
	test('help dialog, focus guards, and no horizontal overflow at 1366x768 and 1920x1080', async ({
		page
	}) => {
		test.setTimeout(90_000);
		const routes: [string, string][] = [
			['/operator', 'Control Room'],
			['/operator/events', 'Events'],
			['/operator/appearance', 'Appearance'],
			['/operator/calibration', 'Calibration'],
			['/operator/ceremony', 'Ceremony'],
			['/operator/diagnostics', 'Hand Tracking Diagnostics'],
			['/operator/settings', 'Settings']
		];
		for (const [width, height] of [
			[1366, 768],
			[1920, 1080]
		]) {
			await page.setViewportSize({ width, height });
			for (const [path, heading] of routes) {
				await page.goto(path);
				await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
				const overflow = await page.evaluate(
					() => document.documentElement.scrollWidth - document.documentElement.clientWidth
				);
				expect(overflow, `${path} at ${width}x${height}`).toBeLessThanOrEqual(1);
			}
		}

		await page.goto('/operator');
		await expect(page.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
		await page.keyboard.press('?');
		await expect(page.getByRole('dialog')).toContainText('Keyboard shortcuts');
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toHaveCount(0);

		await page.goto('/operator/events');
		const nameInput = page.getByTestId('new-event-name');
		await nameInput.click();
		await nameInput.pressSequentially('?');
		await expect(nameInput).toHaveValue('?');
		await expect(page.getByRole('dialog')).toHaveCount(0);
	});
});

test.describe('Operator color mode', () => {
	test('follows system by default and toggles only Light/Dark persistently', async ({ page }) => {
		await page.emulateMedia({ colorScheme: 'dark' });
		await openOperator(page);
		const toggle = page.getByTestId('theme-toggle');
		await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
		await expect(toggle).toHaveAccessibleName('Ganti ke mode terang');
		const shell = page.locator('[data-operator-shell]').last();
		expect(await shell.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
			'rgb(17, 18, 21)'
		);
		const panel = page.locator('section.bg-white').first();
		expect(await panel.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
			'rgb(27, 29, 33)'
		);

		await toggle.click();
		await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
		await expect(toggle).toHaveAccessibleName('Ganti ke mode gelap');
		expect(await panel.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(
			'rgb(255, 255, 255)'
		);
		expect(await page.evaluate(() => localStorage.getItem('weblwk-operator-theme'))).toBe('light');

		await page.emulateMedia({ colorScheme: 'dark' });
		await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('data-mode', 'light');
		await page.getByTestId('theme-toggle').click();
		await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
		const display = await page.context().newPage();
		await display.goto('/display');
		await expect(display.locator('html')).not.toHaveAttribute('data-mode', 'dark');
		await expect(display.locator('.display-root')).toHaveCSS('background-color', 'rgb(10, 10, 11)');
	});
});

test.describe('Phase 6 — themes and showcase presets', () => {
	test('adds an editable showcase, previews simulated states, exports it, and runs it in Demo Mode', async ({
		page
	}) => {
		test.setTimeout(90_000);
		await openOperator(page);
		await expect(page.getByTestId('control-state')).toHaveText('READY');

		await page.getByTestId('nav-events').click();
		const originalEvent = page.getByTestId('event-row-evt_weblwk_showcase');
		await expect(page.getByTestId('event-list').locator('li')).toHaveCount(1);
		await expect(originalEvent).toContainText('AKTIF');

		await page.getByTestId('showcase-preset').selectOption('corporate');
		await page.getByTestId('showcase-add').click();
		await expect(page.getByTestId('event-name-input')).toHaveValue('Corporate Launch Demo');
		const corporateRowId = await page
			.getByTestId(/^event-row-/)
			.filter({ hasText: 'Corporate Launch Demo' })
			.getAttribute('data-testid');
		expect(corporateRowId).toBeTruthy();
		const corporateRow = page.getByTestId(corporateRowId as string);
		await expect(corporateRow).not.toContainText('AKTIF');
		await expect(originalEvent).toContainText('AKTIF');

		await page.getByTestId('event-headline-input').fill('A New Chapter Begins');
		await page.getByTestId('event-save').click();
		await expect(page.getByText('Event tersimpan.')).toBeVisible();
		await page.getByTestId('event-duplicate').click();
		await expect(page.getByTestId('event-name-input')).toHaveValue(
			'Corporate Launch Demo (salinan)'
		);
		await page.getByTestId('event-headline-input').fill('Corporate Launch Sample Copy');
		await page.getByTestId('event-save').click();
		await expect(page.getByText('Event tersimpan.')).toBeVisible();
		await corporateRow.click();
		await page.getByTestId('event-activate').click();
		await expect(page.getByTestId('header-event-name')).toHaveText('Corporate Launch Demo');

		await page.getByTestId('nav-appearance').click();
		await expect(page.getByTestId('theme-corporate')).toBeChecked();
		await page.getByTestId('theme-palette-preset').selectOption('corporate-dark');
		await expect(page.getByTestId('brand-bg-color')).toHaveValue('#111a21');
		await page.getByTestId('theme-palette-preset').selectOption('corporate-light');
		await expect(page.getByTestId('brand-bg-color')).toHaveValue('#f2f5f7');
		await page.getByTestId('theme-preview-state').selectOption('HOLDING');
		const previewStage = page.getByTestId('theme-preview').locator('.stage');
		await expect(previewStage).toHaveAttribute('data-theme', 'corporate');
		await expect(previewStage).toHaveAttribute('data-state', 'HOLDING');
		await expect(previewStage.getByTestId('stage-hint')).toBeVisible();

		await page.getByTestId('theme-preview-state').selectOption('COUNTDOWN');
		await expect(previewStage).toHaveAttribute('data-state', 'COUNTDOWN');
		await expect(previewStage.getByTestId('countdown-only')).toBeVisible();
		await expect(previewStage.locator('[role="progressbar"]')).toHaveCount(0);
		await page.getByTestId('nav-control').click();
		await expect(page.getByTestId('control-state')).toHaveText('READY');

		await page.getByTestId('nav-appearance').click();
		await page.getByTestId('theme-energy').check();
		await page.getByTestId('theme-palette-preset').selectOption('energy-ember');
		await expect(page.getByTestId('theme-energy')).toBeChecked();
		await expect(page.getByTestId('brand-bg-color')).toHaveValue('#111116');
		await expect(page.getByText('Perubahan tampilan tersimpan.')).toBeVisible();
		await page.reload();
		await expect(page.getByTestId('theme-energy')).toBeChecked();
		await expect(page.getByTestId('theme-preview').locator('.stage')).toHaveAttribute(
			'data-theme',
			'energy'
		);

		await page.getByTestId('nav-events').click();
		await expect(page.getByTestId('event-name-input')).toHaveValue('Corporate Launch Demo');
		const exportPromise = page.waitForEvent('download');
		await page.getByTestId('events-export').click();
		const exportFile = await exportPromise;
		expect(exportFile.suggestedFilename()).toMatch(/\.weblwk$/);

		await page.getByTestId('nav-control').click();
		const display = await page.context().newPage();
		await display.goto('/display');
		await display.getByRole('button', { name: 'Aktifkan layar penuh' }).click();
		await expect(page.getByTestId('header-display')).toHaveText('Display terhubung');
		await expect(display.locator('.stage')).toHaveAttribute('data-theme', 'energy');
		await page.getByTestId('control-demo-button').click();
		await page.getByTestId('demo-confirm-checkbox').check();
		await page.getByTestId('dialog-confirm').click();
		await expect(page.getByTestId('control-provider-state')).toHaveText('running');
		await page.getByTestId('control-demo-scenario').selectOption('two-open');
		await page.getByTestId('arm-button').click();
		await expect(page.getByTestId('control-state')).toHaveText('HOLDING', { timeout: 10_000 });
		await expect(display.locator('.stage')).toHaveAttribute('data-theme', 'energy');
		await page.getByTestId('nav-appearance').click();
		await expect(page.getByTestId('theme-corporate')).toBeDisabled();
		await page.getByTestId('theme-preview-state').selectOption('COUNTDOWN');
		await expect(page.getByTestId('theme-preview').locator('.stage')).toHaveAttribute(
			'data-state',
			'COUNTDOWN'
		);
		await expect(display.locator('.stage')).toHaveAttribute('data-state', 'HOLDING');
	});
});
