import { describe, expect, it, vi } from 'vitest';
import { OperatorRuntime } from './runtime.svelte.js';

type RuntimeInternals = {
	commandDisplay: (
		command: string,
		args?: unknown
	) => Promise<{ accepted: boolean; detail?: string }>;
	stopLocalPreview: () => Promise<void>;
	displaySessionId: string;
	calibrationPreviewStarting: boolean;
};

function internals(runtime: OperatorRuntime): RuntimeInternals {
	return runtime as unknown as RuntimeInternals;
}

function ready(runtime: OperatorRuntime): void {
	runtime.ceremonyState = {
		...runtime.ceremonyState,
		name: 'READY'
	} as OperatorRuntime['ceremonyState'];
}

describe('OperatorRuntime camera ownership', () => {
	it('restarts a calibration preview locally instead of starting a Display provider', async () => {
		const runtime = new OperatorRuntime();
		ready(runtime);
		runtime.cameraOwner = 'operator-preview';
		runtime.providerMode = 'live';
		const restartLocal = vi.spyOn(runtime, 'startCalibrationPreview').mockResolvedValue();
		const sendRemote = vi.spyOn(internals(runtime), 'commandDisplay');

		await runtime.restartLive();

		expect(restartLocal).toHaveBeenCalledOnce();
		expect(sendRemote).not.toHaveBeenCalled();
	});

	it('releases an Operator preview before confirming Display camera release', async () => {
		const runtime = new OperatorRuntime();
		ready(runtime);
		runtime.cameraOwner = 'operator-preview';
		runtime.displayConnected = true;
		internals(runtime).displaySessionId = 'display-1';
		runtime.displayStatus = {
			runtimeOwner: true,
			providerStatus: { state: 'running' }
		} as OperatorRuntime['displayStatus'];
		const calls: string[] = [];
		vi.spyOn(internals(runtime), 'stopLocalPreview').mockImplementation(async () => {
			calls.push('operator-stop');
			runtime.cameraOwner = 'none';
			runtime.providerMode = 'none';
		});
		vi.spyOn(internals(runtime), 'commandDisplay').mockImplementation(async () => {
			calls.push('display-release');
			return { accepted: true };
		});

		await expect(runtime.releaseDisplayCameraForLocalUse()).resolves.toBe(true);

		expect(calls).toEqual(['operator-stop', 'display-release']);
	});

	it('does not send duplicate Start Live commands while one is awaiting acknowledgement', async () => {
		const runtime = new OperatorRuntime();
		ready(runtime);
		runtime.displayConnected = true;
		runtime.displayStatus = { runtimeOwner: true } as OperatorRuntime['displayStatus'];
		internals(runtime).displaySessionId = 'display-1';
		let resolveCommand!: (result: { accepted: boolean; detail?: string }) => void;
		const command = vi
			.spyOn(internals(runtime), 'commandDisplay')
			.mockImplementation(() => new Promise((resolve) => (resolveCommand = resolve)));

		const first = runtime.startLive();
		const second = runtime.startLive();
		await Promise.resolve();

		expect(command).toHaveBeenCalledOnce();
		resolveCommand({ accepted: true });
		await Promise.all([first, second]);
	});

	it('hands a Calibration preview back before direct Start Live on Display', async () => {
		const runtime = new OperatorRuntime();
		ready(runtime);
		runtime.cameraOwner = 'operator-preview';
		runtime.displayConnected = true;
		runtime.displayStatus = { runtimeOwner: true } as OperatorRuntime['displayStatus'];
		const order: string[] = [];
		vi.spyOn(runtime, 'releaseDisplayCameraForLocalUse').mockImplementation(async () => {
			order.push('release-camera');
			runtime.cameraOwner = 'none';
			return true;
		});
		vi.spyOn(internals(runtime), 'commandDisplay').mockImplementation(async (command) => {
			order.push(command);
			return { accepted: true };
		});

		await runtime.startLive();

		expect(order).toEqual(['release-camera', 'start-live']);
	});

	it('blocks Arm while a Diagnostics provider owns the local preview', async () => {
		const runtime = new OperatorRuntime();
		runtime.diagnosticsProviderActive = true;
		const command = vi.spyOn(internals(runtime), 'commandDisplay');

		await runtime.arm();

		expect(command).not.toHaveBeenCalled();
		expect(runtime.errorMessage).toContain('Diagnostics');
	});

	it('cancels a pending Calibration preview when its route is left', async () => {
		const runtime = new OperatorRuntime();
		internals(runtime).calibrationPreviewStarting = true;
		runtime.startingProvider = true;
		const stopLocal = vi.spyOn(internals(runtime), 'stopLocalPreview').mockResolvedValue();

		await runtime.stopCalibrationPreview();

		expect(stopLocal).toHaveBeenCalledOnce();
		expect(runtime.startingProvider).toBe(false);
		expect(internals(runtime).calibrationPreviewStarting).toBe(false);
	});
});
