import type { CalibrationProfile } from '../domain/types';
import { displayToCameraPoint } from '../tracking/mapping';
import type { SimulatedHandTarget } from '../tracking/simulated-provider';

export type DemoScenarioId =
	'one-open' | 'two-open' | 'two-fist' | 'two-pointing' | 'moving' | 'outside';

export const DEMO_SCENARIOS: { id: DemoScenarioId; label: string }[] = [
	{ id: 'one-open', label: '1 tangan terbuka (Zone 1)' },
	{ id: 'two-open', label: '2 tangan terbuka (Zone 1 & 2)' },
	{ id: 'two-fist', label: 'Tangan 1 kepalan, tangan 2 terbuka' },
	{ id: 'two-pointing', label: 'Tangan 1 pointing, tangan 2 terbuka' },
	{ id: 'moving', label: '2 tangan bergerak (uji continuity/smoothing)' },
	{ id: 'outside', label: '1 tangan terbuka di luar zone' }
];

function outsideDisplayPoint(calibration: CalibrationProfile): { x: number; y: number } {
	const zones = calibration.zones;
	if (zones.length >= 2) {
		return {
			x: (zones[0].x + zones[1].x) / 2,
			y: Math.min(0.95, Math.max(0.05, (zones[0].y + zones[1].y) / 2))
		};
	}
	const zone = zones[0] ?? { x: 0.5, y: 0.56 };
	return { x: zone.x, y: Math.max(0.05, zone.y - 0.35) };
}

/**
 * Build simulated provider targets (processed-camera coordinates) for a demo scenario.
 * Used by rehearsal/Demo Mode and by integration tests of Tracking -> Activation -> Ceremony.
 */
export function buildDemoScenarioTargets(
	scenarioId: DemoScenarioId,
	calibration: CalibrationProfile
): SimulatedHandTarget[] {
	const rect = calibration.interactionRect;
	const zoneTargets = calibration.zones.map((zone) =>
		displayToCameraPoint({ x: zone.x, y: zone.y }, rect)
	);
	const outsideDisplay = outsideDisplayPoint(calibration);
	const z0 = zoneTargets[0] ?? displayToCameraPoint({ x: 0.5, y: 0.56 }, rect);
	const z1 =
		zoneTargets[1] ??
		displayToCameraPoint({ x: Math.min(0.95, outsideDisplay.x + 0.2), y: outsideDisplay.y }, rect);
	const motion = { ampX: 0.012, ampY: 0.006, frequencyHz: 0.6 };

	switch (scenarioId) {
		case 'one-open':
			return [{ x: z0.x, y: z0.y, gesture: 'open' }];
		case 'two-open':
			return [
				{ x: z0.x, y: z0.y, gesture: 'open' },
				{ x: z1.x, y: z1.y, gesture: 'open' }
			];
		case 'two-fist':
			return [
				{ x: z0.x, y: z0.y, gesture: 'fist' },
				{ x: z1.x, y: z1.y, gesture: 'open' }
			];
		case 'two-pointing':
			return [
				{ x: z0.x, y: z0.y, gesture: 'pointing' },
				{ x: z1.x, y: z1.y, gesture: 'open' }
			];
		case 'moving':
			return [
				{ x: z0.x, y: z0.y, gesture: 'open', motion },
				{ x: z1.x, y: z1.y, gesture: 'open', motion }
			];
		case 'outside': {
			const outsideCam = displayToCameraPoint(outsideDisplay, rect);
			return [{ x: outsideCam.x, y: outsideCam.y, gesture: 'open' }];
		}
	}
}
