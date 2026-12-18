export type InternalLogLevel = 'info' | 'warn';

export interface InternalLogEntry {
	seq: number;
	at: number;
	level: InternalLogLevel;
	code: string;
	state?: string;
}

export const MAX_INTERNAL_LOG_ENTRIES = 200;

/**
 * Bounded in-memory diagnostic log for the operator engine.
 * Oldest entries are dropped first. Entries are never sent to the display.
 */
export class InternalLog {
	private entries: InternalLogEntry[] = [];
	private seq = 0;

	constructor(private readonly capacity = MAX_INTERNAL_LOG_ENTRIES) {}

	add(entry: Omit<InternalLogEntry, 'seq'>): void {
		this.seq += 1;
		this.entries.push({ ...entry, seq: this.seq });
		while (this.entries.length > this.capacity) this.entries.shift();
	}

	clear(): void {
		this.entries = [];
	}

	entriesSnapshot(): InternalLogEntry[] {
		return this.entries.map((entry) => ({ ...entry }));
	}

	get size(): number {
		return this.entries.length;
	}
}
