import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'src',
	testMatch: '**/*.e2e.{ts,js}',
	fullyParallel: false,
	workers: 1,
	reporter: 'list',
	use: {
		baseURL: 'http://127.0.0.1:4173',
		trace: 'retain-on-failure',
		launchOptions: {
			args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
		}
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'] }
		}
	],
	webServer: {
		command: 'pnpm run build && node scripts/serve.mjs',
		port: 4173,
		reuseExistingServer: !process.env.CI,
		timeout: 180_000
	}
});
