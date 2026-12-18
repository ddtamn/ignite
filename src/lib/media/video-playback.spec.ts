import { describe, expect, it } from 'vitest';
import { planVideoPlayback } from './video-playback';

describe('video reveal playback', () => {
	it('starts a new launch at zero and ignores repeated snapshots for that launch', () => {
		const start = planVideoPlayback({
			launchId: 'session-L1',
			handledLaunchId: null,
			persistedLaunchId: null,
			revealElapsedMs: 900,
			durationSec: 15
		});
		expect(start).toEqual({ action: 'start', atSec: 0 });
		expect(
			planVideoPlayback({
				launchId: 'session-L1',
				handledLaunchId: 'session-L1',
				persistedLaunchId: 'session-L1',
				revealElapsedMs: 1500,
				durationSec: 15
			})
		).toEqual({ action: 'ignore' });
	});

	it('resumes a reloaded or newly opened display at the ceremony elapsed time', () => {
		expect(
			planVideoPlayback({
				launchId: 'session-L2',
				handledLaunchId: null,
				persistedLaunchId: 'session-L2',
				revealElapsedMs: 7250,
				durationSec: 15
			})
		).toEqual({ action: 'resume', atSec: 7.25 });
	});

	it('holds the final decoded frame after the video duration has elapsed', () => {
		expect(
			planVideoPlayback({
				launchId: 'session-L3',
				handledLaunchId: null,
				persistedLaunchId: null,
				revealElapsedMs: 15_100,
				durationSec: 15
			})
		).toEqual({ action: 'hold-final', atSec: 14.96 });
	});

	it('retains the final frame after a reload when the video already ended', () => {
		expect(
			planVideoPlayback({
				launchId: 'session-L4',
				handledLaunchId: null,
				persistedLaunchId: 'session-L4',
				completedLaunchId: 'session-L4',
				revealElapsedMs: 900,
				durationSec: 1.2
			})
		).toEqual({ action: 'hold-final', atSec: 1.16 });
	});
});
