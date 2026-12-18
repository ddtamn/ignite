import type { CalibrationProfile, CeremonyState, EventProfile } from '../domain/types';
import type { DisplaySnapshot, DisplayZoneSnapshot } from './protocol';

export interface BuildSnapshotArgs {
	event: EventProfile;
	calibration: CalibrationProfile;
	state: CeremonyState;
	configRevision: number;
	zones?: DisplayZoneSnapshot[];
	launchElapsedMs?: number;
	revealElapsedMs?: number;
	sentAt?: number;
	watermarkDemo?: boolean;
}

export function buildZonesFromCalibration(calibration: CalibrationProfile): DisplayZoneSnapshot[] {
	return calibration.zones.map((zone) => ({
		id: zone.id,
		x: zone.x,
		y: zone.y,
		radius: zone.radius,
		occupied: false
	}));
}

export function buildDisplaySnapshot(args: BuildSnapshotArgs): DisplaySnapshot {
	return {
		state: args.state.name,
		mode: args.state.mode,
		eventId: args.event.id,
		configRevision: args.configRevision,
		event: args.event,
		calibration: args.calibration,
		zones: args.zones ?? buildZonesFromCalibration(args.calibration),
		holdProgress: args.state.holdProgress,
		holdComplete: args.state.holdComplete,
		awaitingOperatorConfirm: false,
		countdownRemainingMs: args.state.countdownRemainingMs,
		countdownTotalMs: args.event.ceremony.countdownDurationMs,
		launchId: args.state.launchId,
		launchElapsedMs: args.launchElapsedMs,
		revealElapsedMs: args.revealElapsedMs,
		sentAt: args.sentAt ?? Date.now(),
		watermarkDemo: args.watermarkDemo
	};
}
