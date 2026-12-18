import { expect, type Page, test } from '@playwright/test';

type BridgeMessage = {
	from?: string;
	type?: string;
	command?: string;
	commandId?: string;
	sessionId?: string;
	controllerSessionId?: string;
	seq?: number;
	accepted?: boolean;
	detail?: string;
	args?: { scenarioId?: string };
};

type BridgeRecord = { direction: 'in' | 'out'; message: BridgeMessage };

async function recordBridge(
	page: Page,
	options: { dropFirstAckForCommand?: string } = {}
): Promise<void> {
	await page.addInitScript((commandToDropAck) => {
		const NativeBroadcastChannel = window.BroadcastChannel;
		const records: Array<{ direction: 'in' | 'out'; message: Record<string, unknown> }> = [];
		let droppedAck = false;
		Object.defineProperty(window, '__weblwkRuntimeBridge', {
			configurable: true,
			value: records
		});
		class RecordingBroadcastChannel extends NativeBroadcastChannel {
			constructor(name: string) {
				super(name);
				this.addEventListener('message', (event) => {
					records.push({ direction: 'in', message: event.data as Record<string, unknown> });
				});
			}

			postMessage(message: unknown): void {
				const record = message as Record<string, unknown>;
				records.push({ direction: 'out', message: record });
				if (
					!droppedAck &&
					record.from === 'display' &&
					record.type === 'ack' &&
					record.command === commandToDropAck
				) {
					droppedAck = true;
					return;
				}
				super.postMessage(message);
			}
		}
		Object.defineProperty(window, 'BroadcastChannel', {
			configurable: true,
			value: RecordingBroadcastChannel
		});
	}, options.dropFirstAckForCommand ?? null);
}

async function openOperator(page: Page): Promise<void> {
	await page.goto('/operator');
	await expect(page.getByRole('heading', { name: 'Status Sistem' })).toBeVisible();
	await expect(page.getByText('Operator aktif')).toBeVisible();
}

test('duplicate command ACKs, stale sequence rejection, and state sync stay consistent', async ({
	context
}) => {
	test.setTimeout(60_000);
	const operator = await context.newPage();
	await recordBridge(operator);
	await openOperator(operator);

	const display = await context.newPage();
	await recordBridge(display, { dropFirstAckForCommand: 'start-demo' });
	await display.goto('/display');
	await expect(display.getByRole('button', { name: 'Aktifkan layar penuh' })).toBeVisible();
	await expect(operator.getByTestId('header-display')).toHaveText('Display terhubung', {
		timeout: 5000
	});

	await operator.getByTestId('control-demo-button').click();
	await operator.getByTestId('demo-confirm-checkbox').check();
	await operator.getByTestId('dialog-confirm').click();
	await expect(operator.getByTestId('control-provider-state')).toHaveText('running', {
		timeout: 5000
	});

	const startDemo = await operator.evaluate(() => {
		const records = (window as unknown as { __weblwkRuntimeBridge: BridgeRecord[] })
			.__weblwkRuntimeBridge;
		return records.findLast(
			(record) =>
				record.direction === 'out' &&
				record.message.from === 'operator' &&
				record.message.type === 'command' &&
				record.message.command === 'start-demo'
		)?.message;
	});
	expect(startDemo?.commandId).toBeTruthy();

	await expect
		.poll(() =>
			operator.evaluate((commandId) => {
				const records = (window as unknown as { __weblwkRuntimeBridge: BridgeRecord[] })
					.__weblwkRuntimeBridge;
				return records.filter(
					(record) =>
						record.direction === 'out' &&
						record.message.from === 'operator' &&
						record.message.type === 'command' &&
						record.message.commandId === commandId
				).length;
			}, startDemo?.commandId)
		)
		.toBeGreaterThanOrEqual(2);
	await expect
		.poll(() =>
			display.evaluate((commandId) => {
				const records = (window as unknown as { __weblwkRuntimeBridge: BridgeRecord[] })
					.__weblwkRuntimeBridge;
				return records.filter(
					(record) =>
						record.direction === 'out' &&
						record.message.from === 'display' &&
						record.message.type === 'ack' &&
						record.message.commandId === commandId
				).length;
			}, startDemo?.commandId)
		)
		.toBeGreaterThanOrEqual(2);
	const duplicateAcks = await display.evaluate((commandId) => {
		const records = (window as unknown as { __weblwkRuntimeBridge: BridgeRecord[] })
			.__weblwkRuntimeBridge;
		return records
			.filter(
				(record) =>
					record.direction === 'out' &&
					record.message.from === 'display' &&
					record.message.type === 'ack' &&
					record.message.commandId === commandId
			)
			.map((record) => record.message.accepted);
	}, startDemo?.commandId);
	expect(duplicateAcks.length).toBeGreaterThanOrEqual(2);
	expect(duplicateAcks.every((accepted) => accepted === true)).toBe(true);

	if (startDemo?.seq === undefined || !startDemo.sessionId || !startDemo.controllerSessionId) {
		throw new Error('The live Demo command did not contain its session and sequence fields.');
	}
	const staleCommandId = `stale-sequence-${Date.now()}`;
	await operator.evaluate(
		({ sessionId, controllerSessionId, seq, commandId }) => {
			const channel = new BroadcastChannel('weblwk-ils.v2');
			channel.postMessage({
				v: 2,
				sessionId,
				seq,
				from: 'operator',
				type: 'command',
				controllerSessionId,
				commandId,
				command: 'set-demo-scenario',
				args: { scenarioId: 'one-open' }
			});
			channel.close();
		},
		{
			sessionId: startDemo.sessionId,
			controllerSessionId: startDemo.controllerSessionId,
			seq: startDemo.seq,
			commandId: staleCommandId
		}
	);
	await expect
		.poll(async () => {
			const ack = await display.evaluate((commandId) => {
				const records = (window as unknown as { __weblwkRuntimeBridge: BridgeRecord[] })
					.__weblwkRuntimeBridge;
				return records.find(
					(record) =>
						record.direction === 'out' &&
						record.message.type === 'ack' &&
						record.message.commandId === commandId
				)?.message;
			}, staleCommandId);
			return ack?.detail;
		})
		.toBe('duplicate-or-old-sequence');

	await operator.getByTestId('control-demo-scenario').selectOption('one-open');
	await operator.getByTestId('arm-button').click();
	await expect(operator.getByTestId('control-state')).toHaveText('TRACKING', { timeout: 5000 });
	await expect(display.locator('.stage')).toHaveAttribute('data-state', 'TRACKING', {
		timeout: 5000
	});
	await operator.getByTestId('emergency-button').click();
	await expect(operator.getByTestId('control-state')).toHaveText('READY', { timeout: 5000 });
	await expect(display.locator('.stage')).toHaveAttribute('data-state', 'READY', { timeout: 5000 });
});
