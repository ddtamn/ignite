import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { createDefaultEvent } from '../domain/defaults';
import ThemeStage from './ThemeStage.svelte';

const event = createDefaultEvent(new Date('2026-12-18T00:00:00Z'), 'evt_stage_test');

function stageRoot(container: Element): HTMLElement {
	return container.querySelector('.stage') as HTMLElement;
}

test('standby shows local brand wordmark and event name', async () => {
	const screen = await render(ThemeStage, { event, state: 'READY', quality: 'low' });
	await expect.element(screen.getByText('ignite.', { exact: true })).toBeInTheDocument();
	await expect.element(screen.getByText(event.name)).toBeInTheDocument();
	expect(stageRoot(screen.container).dataset.scene).toBe('standby');
});

test.each(['signature', 'corporate', 'energy'] as const)(
	'applies the %s theme to the shared ceremony stage',
	async (themeId) => {
		const themedEvent = structuredClone(event);
		themedEvent.theme.themeId = themeId;
		const screen = await render(ThemeStage, {
			event: themedEvent,
			state: 'READY',
			quality: 'low',
			preview: true
		});
		expect(stageRoot(screen.container).dataset.theme).toBe(themeId);
		expect(screen.container.querySelector('[data-testid="stage-countdown"]')).toBeNull();
	}
);

test('safe standby has an explicit safe layer and SAFE state', async () => {
	const screen = await render(ThemeStage, {
		event,
		state: 'ARMED',
		quality: 'low',
		safeStandby: true
	});
	await expect.element(screen.getByTestId('stage-safe')).toBeInTheDocument();
	await expect.element(screen.getByText('Standby aman')).toBeInTheDocument();
	await expect.element(screen.getByText('Menunggu koneksi operator')).toBeInTheDocument();
	const root = stageRoot(screen.container);
	expect(root.dataset.state).toBe('SAFE');
	expect(root.dataset.scene).toBe('safe');
});

test('countdown removes tracking visuals and becomes the focal point', async () => {
	const screen = await render(ThemeStage, {
		event,
		state: 'COUNTDOWN',
		quality: 'low',
		countdownRemainingMs: 2100,
		holdProgress: 0.6,
		zones: [
			{ id: 'zone-1', x: 0.36, y: 0.56, radius: 0.1, occupied: true },
			{ id: 'zone-2', x: 0.64, y: 0.56, radius: 0.1, occupied: true, handPos: { x: 0.64, y: 0.56 } }
		]
	});
	await expect.element(screen.getByTestId('stage-countdown')).toHaveTextContent('3');
	await expect.element(screen.getByTestId('countdown-only')).toBeInTheDocument();
	expect(screen.container.querySelector('[data-testid="stage-hint"]')).toBeNull();
	expect(screen.container.querySelector('[role="progressbar"]')).toBeNull();
	expect(stageRoot(screen.container).classList.contains('countdown-active')).toBe(true);
	expect(
		getComputedStyle(screen.container.querySelector('canvas') as HTMLCanvasElement).opacity
	).toBe('0');
	expect(stageRoot(screen.container).dataset.scene).toBe('zones');
});

test.each(['signature', 'corporate', 'energy'] as const)(
	'%s keeps Native Reveal content inside the shared ceremony stage',
	async (themeId) => {
		const themedEvent = structuredClone(event);
		themedEvent.theme.themeId = themeId;
		const screen = await render(ThemeStage, {
			event: themedEvent,
			state: 'REVEALED',
			quality: 'low',
			launchId: 'launch-1',
			logoUrl: 'data:image/png;base64,iVBORw0KGgo=',
			organizerLogoUrl: 'data:image/png;base64,iVBORw0KGgo=',
			mediaUrl: 'data:image/png;base64,iVBORw0KGgo=',
			mediaKind: 'image'
		});
		await expect.element(screen.getByTestId('stage-reveal')).toBeInTheDocument();
		await expect.element(screen.getByText(themedEvent.launch.headline)).toBeInTheDocument();
		await expect.element(screen.getByAltText('Media reveal')).toBeInTheDocument();
		await expect.element(screen.getByAltText(themedEvent.name)).toBeInTheDocument();
		await expect.element(screen.getByAltText(themedEvent.organizer)).toBeInTheDocument();
		expect(stageRoot(screen.container).dataset.theme).toBe(themeId);
		expect(stageRoot(screen.container).dataset.scene).toBe('reveal');
	}
);

test.each(['signature', 'corporate', 'energy'] as const)(
	'%s keeps Video Reveal as the only full-stage content',
	async (themeId) => {
		const videoEvent = structuredClone(event);
		videoEvent.theme.themeId = themeId;
		videoEvent.launch.mediaFit = 'contain';
		const screen = await render(ThemeStage, {
			event: videoEvent,
			state: 'REVEALED',
			launchId: 'launch-video-1',
			quality: 'low',
			preview: true,
			logoUrl: 'data:image/png;base64,iVBORw0KGgo=',
			organizerLogoUrl: 'data:image/png;base64,iVBORw0KGgo=',
			backgroundUrl: 'data:image/png;base64,iVBORw0KGgo=',
			mediaUrl: 'data:video/webm;base64,AAAA',
			mediaKind: 'video'
		});
		const root = stageRoot(screen.container);
		const video = screen.container.querySelector('video') as HTMLVideoElement;
		expect(root.dataset.theme).toBe(themeId);
		expect(root.dataset.videoReveal).toBe('true');
		expect(screen.container.querySelector('[data-testid="stage-reveal"]')).toBeNull();
		expect(screen.container.querySelector('.stage-bg-image')).toBeNull();
		expect(screen.container.querySelector('.organizer-logo')).toBeNull();
		expect(video).not.toBeNull();
		expect(video.controls).toBe(false);
		expect(video.loop).toBe(false);
		expect(video.classList.contains('video-contain')).toBe(true);
	}
);
