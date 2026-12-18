import { expect, test } from '@playwright/test';

test.describe('Phase 1 foundation — routes', () => {
	test('operator route loads directly and survives reload', async ({ page }) => {
		await page.goto('/operator');
		await expect(page.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
		await expect(page.getByText('Operator aktif')).toBeVisible();
		await expect(page.getByText('Event aktif valid')).toBeVisible();
		await page.reload();
		await expect(page.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
		await expect(page.getByText('Operator aktif')).toBeVisible();
	});

	test('display route loads directly and survives reload', async ({ page }) => {
		await page.goto('/display');
		await expect(page.getByRole('button', { name: 'Aktifkan layar penuh' })).toBeVisible();
		await expect(
			page.getByRole('dialog', { name: 'Aktifkan display' }).getByText('ignite.', { exact: true })
		).toBeVisible();
		await page.reload();
		await expect(page.getByRole('button', { name: 'Aktifkan layar penuh' })).toBeVisible();
	});

	test('nested operator route loads directly', async ({ page }) => {
		await page.goto('/operator/diagnostics');
		await expect(page.getByRole('heading', { name: 'Hand Tracking Diagnostics' })).toBeVisible();
		await expect(page.getByText('Operator aktif')).toBeVisible();
	});

	test('root path redirects to operator', async ({ page }) => {
		await page.goto('/');
		await expect(page).toHaveURL(/\/operator$/);
		await expect(page.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
	});
});

test.describe('Phase 1 foundation — single authoritative operator', () => {
	test('second operator window is rejected and the first keeps working', async ({ context }) => {
		const first = await context.newPage();
		await first.goto('/operator');
		await expect(first.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();

		const second = await context.newPage();
		await second.goto('/operator');
		await expect(second.getByText('Operator sudah terbuka di window lain')).toBeVisible();
		await expect(second.getByRole('heading', { name: 'Status Sistem' })).toHaveCount(0);

		await first.reload();
		await expect(first.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
		await expect(first.getByText('Operator aktif')).toBeVisible();
	});
});

test.describe('Phase 1 foundation — operator and display handshake', () => {
	test('display announces itself and operator reports it connected', async ({ context }) => {
		const operator = await context.newPage();
		await operator.goto('/operator');
		await expect(operator.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
		await expect(operator.getByText('Display belum terhubung')).toBeVisible();

		const display = await context.newPage();
		await display.goto('/display');
		await expect(display.getByRole('button', { name: 'Aktifkan layar penuh' })).toBeVisible();

		await expect(operator.getByText('Display terhubung')).toBeVisible({ timeout: 5000 });
	});

	test('no external network requests are made at runtime', async ({ page }) => {
		const external: string[] = [];
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (url.protocol === 'http:' || url.protocol === 'https:') {
				if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')
					external.push(request.url());
			}
		});
		await page.goto('/operator');
		await expect(page.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
		await page.waitForLoadState('networkidle');
		expect(external).toEqual([]);
	});
});
