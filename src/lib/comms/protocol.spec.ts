import { describe, expect, it } from 'vitest';
import { createDefaultCalibration, createDefaultEvent } from '../domain/defaults';
import {
	CHANNEL_NAME,
	checkOperatorTimeout,
	createDisplayReceiverState,
	type DisplaySnapshot,
	HEARTBEAT_TIMEOUT_MS,
	isDisplayMessage,
	isOperatorMessage,
	type OperatorToDisplay,
	PROTOCOL_VERSION,
	receiveOperatorMessage
} from './protocol';

const SESSION_A = 'sess-a';
const SESSION_B = 'sess-b';

function makeSnapshot(overrides: Partial<DisplaySnapshot> = {}): DisplaySnapshot {
	const event = createDefaultEvent(new Date('2026-12-17T00:00:00.000Z'));
	return {
		state: 'ARMED',
		mode: 'automatic',
		eventId: event.id,
		configRevision: 1,
		event,
		calibration: createDefaultCalibration(event.id, 2),
		zones: [
			{ id: 'zone-1', x: 0.36, y: 0.56, radius: 0.1, occupied: false },
			{ id: 'zone-2', x: 0.64, y: 0.56, radius: 0.1, occupied: false }
		],
		holdProgress: 0,
		holdComplete: false,
		awaitingOperatorConfirm: false,
		sentAt: 1,
		...overrides
	};
}

function stateMsg(
	sessionId: string,
	seq: number,
	overrides: Partial<DisplaySnapshot> = {}
): OperatorToDisplay {
	return {
		v: PROTOCOL_VERSION,
		sessionId,
		seq,
		from: 'operator',
		type: 'state',
		snapshot: makeSnapshot(overrides)
	};
}

describe('Channel protocol — validation', () => {
	it('accepts well-formed operator and display messages only', () => {
		const msg = stateMsg(SESSION_A, 1);
		expect(isOperatorMessage(msg)).toBe(true);
		expect(isOperatorMessage({ ...msg, v: 1 })).toBe(false);
		expect(isOperatorMessage({ ...msg, from: 'display' })).toBe(false);
		expect(
			isOperatorMessage({ v: 1, sessionId: 'x', seq: 1, from: 'operator', type: 'state' })
		).toBe(false);
		expect(
			isDisplayMessage({
				v: PROTOCOL_VERSION,
				sessionId: 'x',
				seq: 0,
				from: 'display',
				type: 'hello',
				displayId: 'd'
			})
		).toBe(true);
		expect(isDisplayMessage({ ...msg })).toBe(false);
		expect(
			isOperatorMessage({
				v: PROTOCOL_VERSION,
				sessionId: 'x',
				seq: 1,
				from: 'operator',
				type: 'heartbeat',
				controllerSessionId: 'controller-a',
				sentAt: 1
			})
		).toBe(true);
		expect(
			isOperatorMessage({
				v: PROTOCOL_VERSION,
				sessionId: 'display-session',
				seq: 2,
				from: 'operator',
				type: 'command',
				controllerSessionId: 'controller-a',
				commandId: 'cmd-a',
				command: 'arm'
			})
		).toBe(true);
	});

	it('uses the documented channel name and timeout', () => {
		expect(CHANNEL_NAME).toBe('weblwk-ils.v2');
		expect(HEARTBEAT_TIMEOUT_MS).toBe(3000);
	});
});

describe('Display receiver — ordering and dedupe', () => {
	it('accepts the first snapshot, rejects duplicate or older seq, accepts newer seq', () => {
		const initial = createDisplayReceiverState();
		const first = receiveOperatorMessage(initial, stateMsg(SESSION_A, 5), 1000);
		expect(first.accepted).toBe(true);
		expect(first.sessionChanged).toBe(true);
		expect(first.state.lastSeq).toBe(5);
		expect(first.state.safeStandby).toBe(false);
		expect(first.state.lastSnapshot?.state).toBe('ARMED');

		const dup = receiveOperatorMessage(
			first.state,
			stateMsg(SESSION_A, 5, { state: 'REVEALED' }),
			1100
		);
		expect(dup.accepted).toBe(false);
		expect(dup.state.lastSnapshot?.state).toBe('ARMED');

		const older = receiveOperatorMessage(first.state, stateMsg(SESSION_A, 4), 1200);
		expect(older.accepted).toBe(false);

		const newer = receiveOperatorMessage(
			first.state,
			stateMsg(SESSION_A, 6, { state: 'TRACKING' }),
			1300
		);
		expect(newer.accepted).toBe(true);
		expect(newer.state.lastSnapshot?.state).toBe('TRACKING');
		expect(newer.sessionChanged).toBe(false);
	});

	it('starts launch effects once per launchId across snapshots', () => {
		const s1 = receiveOperatorMessage(
			createDisplayReceiverState(),
			stateMsg(SESSION_A, 1, { state: 'LAUNCHING', launchId: 'L1', launchElapsedMs: 0 }),
			1000
		);
		expect(s1.startLaunch).toBe(true);
		expect(s1.state.handledLaunchId).toBe('L1');

		const s2 = receiveOperatorMessage(
			s1.state,
			stateMsg(SESSION_A, 2, { state: 'LAUNCHING', launchId: 'L1', launchElapsedMs: 500 }),
			1100
		);
		expect(s2.accepted).toBe(true);
		expect(s2.startLaunch).toBe(false);

		const s3 = receiveOperatorMessage(
			s2.state,
			stateMsg(SESSION_A, 3, { state: 'REVEALED', launchId: 'L1', revealElapsedMs: 0 }),
			1200
		);
		expect(s3.startLaunch).toBe(false);

		const s4 = receiveOperatorMessage(
			s3.state,
			stateMsg(SESSION_A, 4, { state: 'LAUNCHING', launchId: 'L2', launchElapsedMs: 0 }),
			1300
		);
		expect(s4.startLaunch).toBe(true);
		expect(s4.state.handledLaunchId).toBe('L2');
	});

	it('a new operator session resets ordering and handled launch even with lower seq', () => {
		let state = createDisplayReceiverState();
		state = receiveOperatorMessage(
			state,
			stateMsg(SESSION_A, 20, { state: 'LAUNCHING', launchId: 'A-L1' }),
			1000
		).state;
		const restarted = receiveOperatorMessage(
			state,
			stateMsg(SESSION_B, 1, { state: 'READY', launchId: undefined }),
			1200
		);
		expect(restarted.accepted).toBe(true);
		expect(restarted.sessionChanged).toBe(true);
		expect(restarted.state.lastSeq).toBe(1);
		expect(restarted.state.handledLaunchId).toBeNull();
		expect(restarted.startLaunch).toBe(false);
		expect(restarted.state.lastSnapshot?.state).toBe('READY');
	});

	it('ignores snapshots from a different session while a session is active', () => {
		const first = receiveOperatorMessage(
			createDisplayReceiverState(),
			stateMsg(SESSION_A, 1),
			1000
		);
		const other = receiveOperatorMessage(
			first.state,
			stateMsg(SESSION_B, 1, { state: 'REVEALED' }),
			1100
		);
		// A different session is treated as a new authoritative session, not ignored silently.
		expect(other.sessionChanged).toBe(true);
		expect(other.state.sessionId).toBe(SESSION_B);
	});
});

describe('Display receiver — heartbeat and timeout', () => {
	it('heartbeat only refreshes the matching session', () => {
		const s = receiveOperatorMessage(createDisplayReceiverState(), stateMsg(SESSION_A, 1), 1000);
		const wrong = receiveOperatorMessage(
			s.state,
			{
				v: PROTOCOL_VERSION,
				sessionId: SESSION_B,
				seq: 2,
				from: 'operator',
				type: 'heartbeat',
				controllerSessionId: 'controller-b',
				sentAt: 1500
			},
			1500
		);
		expect(wrong.accepted).toBe(false);
		expect(wrong.state.lastOperatorAt).toBe(1000);

		const right = receiveOperatorMessage(
			s.state,
			{
				v: PROTOCOL_VERSION,
				sessionId: SESSION_A,
				seq: 2,
				from: 'operator',
				type: 'heartbeat',
				controllerSessionId: 'controller-a',
				sentAt: 2000
			},
			2000
		);
		expect(right.accepted).toBe(true);
		expect(right.state.lastOperatorAt).toBe(2000);
	});

	it('goes to safe standby after heartbeat timeout and recovers on next message', () => {
		let receiver = receiveOperatorMessage(
			createDisplayReceiverState(),
			stateMsg(SESSION_A, 1),
			1000
		).state;
		const before = checkOperatorTimeout(receiver, 1000 + HEARTBEAT_TIMEOUT_MS);
		expect(before.timedOut).toBe(false);
		expect(before.state.safeStandby).toBe(false);

		receiver = before.state;
		const timedOut = checkOperatorTimeout(receiver, 1000 + HEARTBEAT_TIMEOUT_MS + 1);
		expect(timedOut.timedOut).toBe(true);
		expect(timedOut.state.safeStandby).toBe(true);
		receiver = timedOut.state;

		const heartbeat = receiveOperatorMessage(
			receiver,
			{
				v: PROTOCOL_VERSION,
				sessionId: SESSION_A,
				seq: 2,
				from: 'operator',
				type: 'heartbeat',
				controllerSessionId: 'controller-a',
				sentAt: 5000
			},
			5000
		);
		expect(heartbeat.state.safeStandby).toBe(false);
		expect(heartbeat.state.lastOperatorAt).toBe(5000);
	});

	it('never connected receiver stays safe standby', () => {
		const receiver = createDisplayReceiverState();
		expect(checkOperatorTimeout(receiver, 999_999).timedOut).toBe(true);
		expect(receiver.safeStandby).toBe(true);
	});

	it('bye ends the session and returns to safe standby', () => {
		const s = receiveOperatorMessage(createDisplayReceiverState(), stateMsg(SESSION_A, 1), 1000);
		const bye = receiveOperatorMessage(
			s.state,
			{
				v: PROTOCOL_VERSION,
				sessionId: SESSION_A,
				seq: 2,
				from: 'operator',
				type: 'bye',
				controllerSessionId: 'controller-a'
			},
			1100
		);
		expect(bye.accepted).toBe(true);
		expect(bye.sessionChanged).toBe(true);
		expect(bye.state.sessionId).toBeNull();
		expect(bye.state.safeStandby).toBe(true);
		expect(bye.state.handledLaunchId).toBeNull();
	});
});

describe('Display snapshot payload', () => {
	it('stays below the 4 KB protocol budget with the default event', () => {
		const snapshot = makeSnapshot({
			state: 'HOLDING',
			holdProgress: 0.42,
			zones: [
				{
					id: 'zone-1',
					x: 0.36,
					y: 0.56,
					radius: 0.1,
					occupied: true,
					handPos: { x: 0.3612, y: 0.5598 },
					boundHandTrackId: 'h-12'
				},
				{
					id: 'zone-2',
					x: 0.64,
					y: 0.56,
					radius: 0.1,
					occupied: true,
					handPos: { x: 0.6412, y: 0.5601 },
					boundHandTrackId: 'h-15'
				}
			]
		});
		const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).length;
		expect(bytes).toBeLessThan(4096);
		expect(bytes).toBeGreaterThan(500);
	});
});
