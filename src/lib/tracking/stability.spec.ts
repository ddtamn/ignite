import { describe, expect, it } from 'vitest';
import { OpenPalmStabilizer } from './stability';

describe('open palm temporal stability', () => {
	it('becomes valid after 3 consecutive valid results and reports stable time', () => {
		const s = new OpenPalmStabilizer();
		expect(s.update(true, 1000).openPalm).toBe(false);
		expect(s.update(true, 1050).openPalm).toBe(false);
		const third = s.update(true, 1100);
		expect(third.openPalm).toBe(true);
		expect(third.gestureStableMs).toBe(100);
		const fourth = s.update(true, 1200);
		expect(fourth.openPalm).toBe(true);
		expect(fourth.gestureStableMs).toBe(200);
	});

	it('stays valid after one failure and becomes invalid after two consecutive failures', () => {
		const s = new OpenPalmStabilizer();
		s.update(true, 1000);
		s.update(true, 1050);
		s.update(true, 1100);
		const oneFail = s.update(false, 1150);
		expect(oneFail.openPalm).toBe(true);
		const twoFails = s.update(false, 1200);
		expect(twoFails.openPalm).toBe(false);
		expect(twoFails.gestureStableMs).toBe(0);
	});

	it('resets stability when the interval between results exceeds 150 ms', () => {
		const s = new OpenPalmStabilizer();
		s.update(true, 1000);
		s.update(true, 1050);
		s.update(true, 1100);
		const afterGap = s.update(true, 1300);
		expect(afterGap.openPalm).toBe(false);
		expect(afterGap.gestureStableMs).toBe(0);
		s.update(true, 1350);
		expect(s.update(true, 1400).openPalm).toBe(true);
	});

	it('reset clears all state', () => {
		const s = new OpenPalmStabilizer();
		s.update(true, 1000);
		s.update(true, 1050);
		s.update(true, 1100);
		s.reset();
		expect(s.update(true, 1150).openPalm).toBe(false);
	});
});
