type SchedulerMessage = { type: 'start'; intervalMs: number } | { type: 'stop' };

let timer: ReturnType<typeof setInterval> | null = null;

self.onmessage = (event: MessageEvent<SchedulerMessage>) => {
	if (event.data.type === 'stop') {
		if (timer !== null) clearInterval(timer);
		timer = null;
		return;
	}
	if (timer !== null) clearInterval(timer);
	const intervalMs = Math.max(16, Math.min(250, event.data.intervalMs));
	timer = setInterval(
		() => self.postMessage({ type: 'tick', monotonicAtMs: performance.now() }),
		intervalMs
	);
};
