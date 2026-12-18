import { CHANNEL_NAME, PROTOCOL_VERSION } from './protocol';

const OPERATOR_LOCK_NAME = 'weblwk-ils-operator';
const OPERATOR_LOCK_CHANNEL = 'weblwk-ils.v2.operator-lock';
const DISPLAY_LOCK_NAME = 'weblwk-ils-display-runtime';
const DISPLAY_LOCK_CHANNEL = 'weblwk-ils.v2.display-lock';
const PROBE_TIMEOUT_MS = 180;

type LockMessage =
	{ type: 'probe'; instanceId: string } | { type: 'taken'; instanceId: string; holder: string };

export interface OperatorRole {
	acquired: boolean;
	instanceId: string;
	release: () => void;
	reason?: 'lock-held' | 'channel-held' | 'lock-unavailable';
}

function makeInstanceId(prefix: string): string {
	return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
		? crypto.randomUUID()
		: `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Ensures only one operator window is authoritative.
 * Uses the Web Locks API when available, plus a BroadcastChannel probe fallback.
 */
async function acquireExclusiveRole(
	lockName: string,
	lockChannelName: string,
	prefix: string
): Promise<OperatorRole> {
	const instanceId = makeInstanceId(prefix);
	let releaseLock: () => void = () => {};

	if (typeof navigator !== 'undefined' && navigator.locks?.request) {
		let resolveAcquired: (value: boolean) => void = () => {};
		const acquiredPromise = new Promise<boolean>((resolve) => {
			resolveAcquired = resolve;
		});
		void navigator.locks.request(lockName, { ifAvailable: true }, async (lock) => {
			if (!lock) {
				resolveAcquired(false);
				return;
			}
			resolveAcquired(true);
			await new Promise<void>((resolve) => {
				releaseLock = resolve;
			});
		});
		const hasLock = await acquiredPromise;
		if (!hasLock) {
			return {
				acquired: false,
				instanceId,
				release: () => {},
				reason: 'lock-held'
			};
		}
	}

	const channel =
		typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(lockChannelName) : null;
	if (!channel && !(typeof navigator !== 'undefined' && navigator.locks?.request)) {
		releaseLock();
		return { acquired: false, instanceId, release: () => {}, reason: 'lock-unavailable' };
	}
	let held = true;
	let releaseChannel: (() => void) | null = null;

	if (channel) {
		const blocked = await new Promise<boolean>((resolve) => {
			let settled = false;
			let timer = 0;
			const finish = (value: boolean) => {
				if (settled) return;
				settled = true;
				if (timer) window.clearTimeout(timer);
				resolve(value);
			};
			const onMessage = (event: MessageEvent<LockMessage>) => {
				const data = event.data;
				if (data?.type === 'probe' && data.instanceId !== instanceId) {
					channel.postMessage({
						type: 'taken',
						instanceId,
						holder: instanceId
					} satisfies LockMessage);
					return;
				}
				if (data?.type === 'taken' && data.holder !== instanceId) {
					finish(true);
				}
			};
			channel.onmessage = onMessage;
			timer = window.setTimeout(() => finish(false), PROBE_TIMEOUT_MS);
			channel.postMessage({ type: 'probe', instanceId } satisfies LockMessage);
		});
		if (blocked) {
			held = false;
			channel.close();
			releaseLock();
			return { acquired: false, instanceId, release: () => {}, reason: 'channel-held' };
		}
		channel.onmessage = (event: MessageEvent<LockMessage>) => {
			const data = event.data;
			if (data?.type === 'probe' && held && data.instanceId !== instanceId) {
				channel.postMessage({
					type: 'taken',
					instanceId,
					holder: instanceId
				} satisfies LockMessage);
			}
		};
		releaseChannel = () => {
			channel.onmessage = null;
			channel.close();
		};
	}

	return {
		acquired: true,
		instanceId,
		release: () => {
			held = false;
			releaseChannel?.();
			releaseLock();
		}
	};
}

export function acquireOperatorRole(): Promise<OperatorRole> {
	return acquireExclusiveRole(OPERATOR_LOCK_NAME, OPERATOR_LOCK_CHANNEL, 'op');
}

export function acquireDisplayRole(): Promise<OperatorRole> {
	return acquireExclusiveRole(DISPLAY_LOCK_NAME, DISPLAY_LOCK_CHANNEL, 'display');
}

export function operatorChannelName(): string {
	return CHANNEL_NAME;
}

export function protocolVersion(): number {
	return PROTOCOL_VERSION;
}
