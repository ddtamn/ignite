export interface VideoPlaybackInput {
	launchId: string;
	handledLaunchId: string | null;
	persistedLaunchId: string | null;
	completedLaunchId?: string | null;
	revealElapsedMs: number;
	durationSec: number;
}

export type VideoPlaybackPlan =
	| { action: 'ignore' }
	| { action: 'start'; atSec: 0 }
	| { action: 'resume'; atSec: number }
	| { action: 'hold-final'; atSec: number };

function finalFrameTime(durationSec: number): number {
	return Number.isFinite(durationSec) && durationSec > 0 ? Math.max(0, durationSec - 0.04) : 0;
}

/** Resolves one-play-per-launch behavior using the operator's monotonic reveal elapsed time. */
export function planVideoPlayback(input: VideoPlaybackInput): VideoPlaybackPlan {
	if (input.handledLaunchId === input.launchId) return { action: 'ignore' };
	if (input.completedLaunchId === input.launchId) {
		return { action: 'hold-final', atSec: finalFrameTime(input.durationSec) };
	}
	const elapsedSec = Math.max(0, input.revealElapsedMs) / 1000;
	if (
		Number.isFinite(input.durationSec) &&
		input.durationSec > 0 &&
		elapsedSec >= input.durationSec
	) {
		return { action: 'hold-final', atSec: finalFrameTime(input.durationSec) };
	}
	const resumed = input.persistedLaunchId === input.launchId;
	return resumed ? { action: 'resume', atSec: elapsedSec } : { action: 'start', atSec: 0 };
}
