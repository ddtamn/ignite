let counter = 0;

/**
 * Allocates a process-wide unique, monotonically increasing camera generation.
 * Shared by live and simulated providers so stale-result checks stay correct when
 * a provider is stopped and another (or a restarted) provider starts.
 */
export function allocateGeneration(): number {
	counter += 1;
	return counter;
}
