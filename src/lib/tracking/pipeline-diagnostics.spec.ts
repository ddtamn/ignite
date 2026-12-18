import { describe, expect, it } from 'vitest';
import { PipelineDiagnostics } from './pipeline-diagnostics';

describe('pipeline diagnostics', () => {
	it('records monotonic gaps, wall timestamps and capture/inference boundaries without frames', () => {
		const diagnostics = new PipelineDiagnostics();
		diagnostics.record('video-frame', 1000);
		diagnostics.record('video-frame', 1040);
		diagnostics.record('worker-result', 1045, { state: 'TRACKING' });
		diagnostics.record('snapshot-send', 1050, { sequence: 8, state: 'HOLDING' });
		const report = diagnostics.snapshot({
			now: 1100,
			visibility: 'hidden',
			focused: false,
			operatorFullscreen: false,
			displayFullscreen: true,
			displayVisibility: 'visible',
			connected: true,
			state: 'HOLDING',
			sessionId: 'sess-1',
			snapshotSequence: 8
		});

		expect(report.stages['video-frame'].rateHz).toBe(2);
		expect(report.stages['video-frame'].lastGapMs).toBe(40);
		expect(report.stages['worker-result'].lastAtMs).toBe(1045);
		expect(report.stages['snapshot-send'].rateHz).toBe(1);
		expect(report.visibility).toBe('hidden');
		expect(report.focused).toBe(false);
		expect(report.displayFullscreen).toBe(true);
		expect(report.connected).toBe(true);
		expect(report.snapshotSequence).toBe(8);
		expect(report.cameraFramesIncluded).toBe(false);
		expect(report.events.every((event) => !('frame' in event) && !('landmarks' in event))).toBe(
			true
		);
	});

	it('keeps a bounded in-memory event history', () => {
		const diagnostics = new PipelineDiagnostics();
		for (let i = 0; i < 2100; i++) diagnostics.record('ceremony-tick', i * 500);
		const report = diagnostics.snapshot({
			now: 1_050_000,
			visibility: 'visible',
			focused: true,
			operatorFullscreen: false,
			displayFullscreen: false,
			displayVisibility: 'unknown',
			connected: false,
			state: 'READY',
			sessionId: 'sess-1',
			snapshotSequence: 0
		});
		expect(report.events).toHaveLength(2000);
		expect(report.stages['ceremony-tick'].eventCount).toBe(2100);
		expect(report.stages['ceremony-tick'].maxGapMs).toBe(500);
	});
});
