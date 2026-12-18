<script lang="ts">
	import { Badge, Button } from 'kumo-svelte';
	import { onMount } from 'svelte';
	import RangeControl from '#lib/components/RangeControl.svelte';
	import {
		createDefaultCalibration,
		createDefaultCameraSettings,
		zoneDefaults
	} from '#lib/domain/defaults.js';
	import type {
		CalibrationProfile,
		CameraRotation,
		CameraSettings,
		Rect
	} from '#lib/domain/types.js';
	import { closeDatabase, openDatabase } from '#lib/persistence/db.js';
	import { ensureSeed, saveCalibration } from '#lib/persistence/repository.js';
	import type { TrackedHand } from '#lib/tracking/continuity.js';
	import {
		buildDiagnosticReport,
		downloadTextFile,
		summarizeBenchmark,
		toMarkdownReport,
		type BenchmarkResult,
		type BenchmarkSample
	} from '#lib/tracking/diagnostic-report.js';
	import {
		canRunLiveTracking,
		detectBrowserFeatures,
		type FeatureCheck
	} from '#lib/tracking/features.js';
	import { processedDimensions } from '#lib/tracking/geometry.js';
	import { DISPLAY_ASPECT, displayToCameraPoint, mapCameraToDisplay } from '#lib/tracking/mapping.js';
	import {
		describeCameraError,
		MediaPipeTrackingProvider
	} from '#lib/tracking/mediapipe-provider.js';
	import { TrackingPipeline, type PipelineResult } from '#lib/tracking/pipeline.js';
	import {
		applyVideoTransform,
		drawOverlay,
		drawPreviewBackground,
		HAND_COLORS
	} from '#lib/tracking/preview-draw.js';
	import { SimulatedTrackingProvider, type SimulatedHandTarget } from '#lib/tracking/simulated-provider.js';
	import type { ProviderStatus, TrackingFrame, TrackingProvider, TrackingSource } from '#lib/tracking/types.js';
	import type { ZoneState } from '#lib/tracking/zones.js';
	import { getOperatorRuntime } from '#lib/operator/context.js';

	const BENCHMARK_DURATION_MS = 60_000;
	const APP_VERSION = '0.1.0';
	const runtime = getOperatorRuntime();
	let reportStatus = $state<string | null>(null);

	function buildSystemReport(): string {
		const report = {
			appVersion: APP_VERSION,
			bundleSchemaVersion: 1,
			generatedAt: new Date().toISOString(),
			state: runtime.ceremonyState,
			lastActivation: runtime.lastActivation,
			event: runtime.activeEvent
				? {
						id: runtime.activeEvent.id,
						name: runtime.activeEvent.name,
						zoneCount: runtime.activeEvent.ceremony.zoneCount,
						activationMode: runtime.activeEvent.ceremony.activationMode,
						configRevision: runtime.configRevision
					}
				: null,
			cameraSettings: runtime.cameraSettings,
			calibration: runtime.calibration,
			providerMode: runtime.providerMode,
			providerStatus: runtime.providerStatus,
			cameraError: runtime.cameraError,
			errorMessage: runtime.errorMessage,
			displayConnected: runtime.displayConnected,
			displayId: runtime.displayId,
			displayStatus: runtime.displayStatus,
			pipelineContinuity: runtime.pipelineContinuity,
			demoScenarioId: runtime.demoScenarioId,
			readiness: runtime.readiness,
			assetChecks: runtime.assetChecks,
			internalLog: runtime.internalLog,
			lastPipeline: runtime.lastPipeline
				? {
						hands: runtime.lastPipeline.hands.length,
						activation: runtime.lastActivation,
						hold: runtime.lastPipeline.hold,
						zones: runtime.lastPipeline.zones.map((zone) => ({
							id: zone.id,
							occupied: zone.occupied,
							inGrace: zone.inGrace,
							status: zone.status
						}))
					}
				: null,
			browserFeatures: features
		};
		return JSON.stringify(report, null, 2);
	}

	async function copySystemReport(): Promise<void> {
		try {
			await navigator.clipboard.writeText(buildSystemReport());
			reportStatus = 'Laporan sistem disalin ke clipboard.';
		} catch {
			reportStatus = 'Clipboard tidak tersedia. Gunakan Export laporan.';
		}
	}

	function exportSystemReport(): void {
		downloadTextFile(
			`ignite-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
			buildSystemReport(),
			'application/json'
		);
		reportStatus = 'Laporan sistem diunduh.';
	}

	function exportFullscreenContinuity(): void {
		if (!runtime.pipelineContinuity) {
			reportStatus = 'Belum ada sampel kesinambungan untuk diekspor.';
			return;
		}
		const recorder = {
			reportVersion: 'weblwk-ils.fullscreen-continuity.v1',
			generatedAt: new Date().toISOString(),
			providerMode: runtime.providerMode,
			ceremonyState: runtime.ceremonyState.name,
			continuity: runtime.pipelineContinuity,
			cameraFramesIncluded: false,
			handLandmarksIncluded: false,
			handPositionsIncluded: false
		};
		downloadTextFile(
			`ignite-fullscreen-continuity-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
			JSON.stringify(recorder, null, 2),
			'application/json'
		);
		reportStatus = 'Recorder kesinambungan fullscreen diunduh.';
	}

	function formatLogTime(at: number): string {
		return new Date(at).toLocaleTimeString('id-ID', { hour12: false });
	}


	type ActiveMode = 'none' | 'live' | 'demo';
	type ScenarioId = 'one-open' | 'two-open' | 'two-fist' | 'two-pointing' | 'moving' | 'outside';

	const scenarioOptions: { id: ScenarioId; label: string }[] = [
		{ id: 'one-open', label: '1 tangan terbuka (Zone 1)' },
		{ id: 'two-open', label: '2 tangan terbuka (Zone 1 & 2)' },
		{ id: 'two-fist', label: 'Tangan 1 kepalan, tangan 2 terbuka' },
		{ id: 'two-pointing', label: 'Tangan 1 pointing, tangan 2 terbuka' },
		{ id: 'moving', label: '2 tangan bergerak (uji continuity/smoothing)' },
		{ id: 'outside', label: '1 tangan terbuka di luar zone' }
	];

	function idleStatus(kind: TrackingSource = 'mediapipe'): ProviderStatus {
		return {
			kind,
			state: 'idle',
			delegate: kind === 'simulated' ? 'SIMULATED' : 'unknown',
			captureFps: 0,
			inferenceFps: 0,
			dropRatio: 0,
			framesCaptured: 0,
			framesProcessed: 0,
			framesDropped: 0,
			avgInferenceMs: 0,
			p95InferenceMs: 0
		};
	}

	let loaded = $state(false);
	let features = $state<FeatureCheck[]>([]);
	let eventZoneCount = 2;
	let eventName = $state('');
	let holdDurationMs = $state(3000);
	let graceMs = $state(300);
	let calibration = $state<CalibrationProfile>(
		createDefaultCalibration('evt_weblwk_showcase', 2)
	);
	let camera = $state<CameraSettings>(createDefaultCameraSettings());
	let zoneCount = $state(2);
	let devices = $state<MediaDeviceInfo[]>([]);

	let activeMode = $state<ActiveMode>('none');
	let starting = $state(false);
	let errorMessage = $state<string | null>(null);
	let calibrationNote = $state<string | null>(null);
	let providerStatus = $state<ProviderStatus>(idleStatus());
	let output = $state.raw<PipelineResult | null>(null);
	let rejectedFrames = $state<Record<string, number>>({});
	let trackingLossEvents = $state(0);
	let scenarioId = $state<ScenarioId>('two-open');
	let showDemoConfirm = $state(false);
	let simulationConfirmed = $state(false);

	let showSkeleton = $state(true);
	let showPalmCenter = $state(true);
	let showLabels = $state(true);
	let showInteractionRect = $state(true);

	let previewCanvas: HTMLCanvasElement | null = null;

	let benchmark = $state.raw<BenchmarkResult | null>(null);
	let benchmarkRunning = $state(false);
	let benchmarkProgress = $state(0);

	// Non-reactive runtime objects.
	let db: IDBDatabase | null = null;
	let pipeline: TrackingPipeline | null = null;
	let provider: TrackingProvider | null = null;
	let liveProvider: MediaPipeTrackingProvider | null = null;
	let simProvider: SimulatedTrackingProvider | null = null;
	let frameUnsub: (() => void) | null = null;
	let statusUnsub: (() => void) | null = null;
	let rafId: number | null = null;
	let loopActive = false;
	let benchmarkTimer: ReturnType<typeof setInterval> | null = null;
	let benchmarkStartedAt = 0;
	let benchmarkStartedAtWall = '';
	let benchmarkLossStart = 0;
	let benchmarkSamples: BenchmarkSample[] = [];
	let benchmarkMeta: { source: TrackingSource; delegate: string; cameraResolution: string } | null =
		null;

	const running = $derived(providerStatus.state === 'running');
	const liveSupported = $derived(features.length > 0 && canRunLiveTracking(features));
	const modeLabel = $derived(
		activeMode === 'demo' ? 'DEMO SIMULASI' : activeMode === 'live' ? 'LIVE CAMERA' : 'BELUM AKTIF'
	);
	const zoneStates = $derived<ZoneState[]>(
		output?.zones ??
			calibration.zones.map((zone) => ({
				id: zone.id,
				x: zone.x,
				y: zone.y,
				radius: zone.radius,
				status: 'empty' as const,
				occupied: false,
				inGrace: false
			}))
	);
	const hands = $derived(output?.hands ?? []);
	const hold = $derived(output?.hold ?? { status: 'invalid', accumulatedMs: 0, progress: 0, holdComplete: false });
	const rejectedTotal = $derived(Object.values(rejectedFrames).reduce((sum, n) => sum + n, 0));
	const resolutionValue = $derived(`${camera.width}x${camera.height}`);
	const previewAspectLabel = $derived.by(() => {
		const dims = processedDimensions(camera.width, camera.height, camera.rotation);
		return `${dims.width}×${dims.height}`;
	});

	function currentCamera(): CameraSettings {
		return { ...camera };
	}

	function buildCalibrationSnapshot(): CalibrationProfile {
		return {
			schemaVersion: calibration.schemaVersion,
			eventId: calibration.eventId || 'evt_weblwk_showcase',
			camera: {
				...(camera.deviceId ? { deviceId: camera.deviceId } : {}),
				width: camera.width,
				height: camera.height,
				frameRate: camera.frameRate,
				mirrored: camera.mirrored,
				rotation: camera.rotation
			},
			interactionRect: {
				x: calibration.interactionRect.x,
				y: calibration.interactionRect.y,
				w: calibration.interactionRect.w,
				h: calibration.interactionRect.h
			},
			zones: calibration.zones.map((zone) => ({
				id: zone.id,
				x: zone.x,
				y: zone.y,
				radius: zone.radius
			})),
			mapping: { mode: 'rect' },
			smoothing: calibration.smoothing,
			updatedAt: new Date().toISOString()
		};
	}

	function syncPipeline(): void {
		if (!pipeline) return;
		pipeline.setCalibration(buildCalibrationSnapshot());
		pipeline.setCameraSettings(currentCamera());
		pipeline.setGraceMs(graceMs);
		pipeline.setHoldDuration(holdDurationMs);
		if (activeMode === 'demo') {
			simProvider?.updateSettings(currentCamera());
			updateSimulation();
		}
		if (activeMode === 'live') {
			liveProvider?.updateSettings(currentCamera());
		}
	}

	function resetTrackingState(blockGeneration = false): void {
		if (!pipeline) return;
		pipeline.reset(blockGeneration);
		output = pipeline.tick(performance.now());
	}

	function outsideDisplayPoint(): { x: number; y: number } {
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

	function updateSimulation(): void {
		if (!simProvider || activeMode !== 'demo') return;
		const rect = calibration.interactionRect;
		const zoneTargets = calibration.zones.map((zone) =>
			displayToCameraPoint({ x: zone.x, y: zone.y }, rect)
		);
		const outsideDisplay = outsideDisplayPoint();
		const outsideCam = displayToCameraPoint(outsideDisplay, rect);
		const z0 = zoneTargets[0] ?? displayToCameraPoint({ x: 0.5, y: 0.56 }, rect);
		const virtualSecondDisplay = {
			x: Math.min(0.95, outsideDisplay.x + 0.2),
			y: outsideDisplay.y
		};
		const z1 = zoneTargets[1] ?? displayToCameraPoint(virtualSecondDisplay, rect);
		const motion = { ampX: 0.012, ampY: 0.006, frequencyHz: 0.6 };
		const targets: SimulatedHandTarget[] = [];
		switch (scenarioId) {
			case 'one-open':
				targets.push({ x: z0.x, y: z0.y, gesture: 'open' });
				break;
			case 'two-open':
				targets.push(
					{ x: z0.x, y: z0.y, gesture: 'open' },
					{ x: z1.x, y: z1.y, gesture: 'open' }
				);
				break;
			case 'two-fist':
				targets.push(
					{ x: z0.x, y: z0.y, gesture: 'fist' },
					{ x: z1.x, y: z1.y, gesture: 'open' }
				);
				break;
			case 'two-pointing':
				targets.push(
					{ x: z0.x, y: z0.y, gesture: 'pointing' },
					{ x: z1.x, y: z1.y, gesture: 'open' }
				);
				break;
			case 'moving':
				targets.push(
					{ x: z0.x, y: z0.y, gesture: 'open', motion },
					{ x: z1.x, y: z1.y, gesture: 'open', motion }
				);
				break;
			case 'outside':
				targets.push({ x: outsideCam.x, y: outsideCam.y, gesture: 'open' });
				break;
		}
		simProvider.setHands(targets);
	}

	function handleFrame(frame: TrackingFrame): void {
		if (!pipeline) return;
		const now = performance.now();
		const result = pipeline.process(frame, now);
		if (!result.accepted) {
			const reason = result.rejectReason ?? 'unknown';
			rejectedFrames = { ...rejectedFrames, [reason]: (rejectedFrames[reason] ?? 0) + 1 };
			return;
		}
		if (result.lostTrackerIds.length > 0) trackingLossEvents += result.lostTrackerIds.length;
		output = result;
	}

	function handleProviderStatus(status: ProviderStatus): void {
		providerStatus = status;
		if (status.state === 'error' && pipeline) {
			pipeline.reset();
			output = pipeline.tick(performance.now());
		}
	}

	function wireProvider(next: TrackingProvider): void {
		frameUnsub = next.onFrame(handleFrame);
		statusUnsub = next.onStatus(handleProviderStatus);
	}

	function unwireProvider(): void {
		if (frameUnsub) {
			frameUnsub();
			frameUnsub = null;
		}
		if (statusUnsub) {
			statusUnsub();
			statusUnsub = null;
		}
	}

	async function detachAndStopProvider(): Promise<void> {
		unwireProvider();
		const current = provider;
		provider = null;
		liveProvider = null;
		simProvider = null;
		if (current) {
			try {
				await current.stop();
			} catch (error) {
				console.warn('Provider stop failed', error);
			}
		}
	}

	function cancelBenchmark(): void {
		if (benchmarkTimer) {
			clearInterval(benchmarkTimer);
			benchmarkTimer = null;
		}
		benchmarkRunning = false;
		benchmarkProgress = 0;
		benchmarkMeta = null;
	}

	async function stopProvider(): Promise<void> {
		cancelBenchmark();
		await detachAndStopProvider();
		runtime.setDiagnosticsProviderActive(false);
		activeMode = 'none';
		showDemoConfirm = false;
		if (pipeline) {
			pipeline.reset();
			output = pipeline.tick(performance.now());
		}
		providerStatus = idleStatus();
		rejectedFrames = {};
	}

	async function refreshDevices(): Promise<void> {
		if (!navigator.mediaDevices?.enumerateDevices) return;
		try {
			const list = await navigator.mediaDevices.enumerateDevices();
			devices = list.filter((device) => device.kind === 'videoinput');
		} catch {
			devices = [];
		}
	}

	async function startLive(): Promise<void> {
		if (starting) return;
		starting = true;
		errorMessage = null;
		calibrationNote = null;
		await stopProvider();
		if (!(await runtime.releaseDisplayCameraForLocalUse())) {
			errorMessage = runtime.errorMessage ?? 'Display runtime belum melepas kamera untuk Diagnostics.';
			starting = false;
			return;
		}
		rejectedFrames = {};
		trackingLossEvents = 0;
		try {
			const savedCamera = currentCamera();
			if (pipeline) {
				pipeline.setSource('mediapipe');
				pipeline.reset();
				pipeline.setCalibration(buildCalibrationSnapshot());
				pipeline.setCameraSettings(savedCamera);
				pipeline.setGraceMs(graceMs);
				pipeline.setHoldDuration(holdDurationMs);
				output = pipeline.tick(performance.now());
			}
			const p = new MediaPipeTrackingProvider();
			liveProvider = p;
			provider = p;
			runtime.setDiagnosticsProviderActive(true);
			wireProvider(p);
			activeMode = 'live';
			providerStatus = p.getStatus();
			await p.start({ camera: savedCamera });
			providerStatus = p.getStatus();
			await refreshDevices();
		} catch (error) {
			const p = liveProvider;
			const failureStatus = p?.getStatus();
			errorMessage = describeCameraError(error);
			activeMode = 'none';
			await detachAndStopProvider();
			runtime.setDiagnosticsProviderActive(false);
			if (pipeline) {
				pipeline.reset();
				output = pipeline.tick(performance.now());
			}
			providerStatus = failureStatus ?? idleStatus('mediapipe');
		} finally {
			starting = false;
		}
	}

	async function startDemo(): Promise<void> {
		if (starting) return;
		starting = true;
		errorMessage = null;
		calibrationNote = null;
		showDemoConfirm = false;
		await stopProvider();
		if (!(await runtime.releaseDisplayCameraForLocalUse())) {
			errorMessage = runtime.errorMessage ?? 'Display runtime belum melepas kamera untuk Diagnostics.';
			starting = false;
			return;
		}
		rejectedFrames = {};
		trackingLossEvents = 0;
		try {
			const savedCamera = currentCamera();
			if (pipeline) {
				pipeline.setSource('simulated');
				pipeline.reset();
				pipeline.setCalibration(buildCalibrationSnapshot());
				pipeline.setCameraSettings(savedCamera);
				pipeline.setGraceMs(graceMs);
				pipeline.setHoldDuration(holdDurationMs);
				output = pipeline.tick(performance.now());
			}
			const p = new SimulatedTrackingProvider();
			simProvider = p;
			provider = p;
			runtime.setDiagnosticsProviderActive(true);
			wireProvider(p);
			activeMode = 'demo';
			updateSimulation();
			providerStatus = p.getStatus();
			await p.start({ camera: savedCamera });
			providerStatus = p.getStatus();
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Gagal memulai Demo Mode.';
			activeMode = 'none';
			await detachAndStopProvider();
			runtime.setDiagnosticsProviderActive(false);
		} finally {
			starting = false;
		}
	}

	async function restartLiveIfRunning(): Promise<void> {
		if (activeMode === 'live' && liveProvider && providerStatus.state === 'running' && !starting) {
			await startLive();
		}
	}

	async function handleDeviceSelect(value: string): Promise<void> {
		camera.deviceId = value || undefined;
		syncPipeline();
		await restartLiveIfRunning();
	}

	async function handleResolutionSelect(value: string): Promise<void> {
		const [w, h] = value.split('x').map(Number);
		if (w > 0 && h > 0) {
			camera.width = w;
			camera.height = h;
			syncPipeline();
			await restartLiveIfRunning();
		}
	}

	async function handleFrameRateSelect(value: string): Promise<void> {
		const fps = Number(value);
		if (fps > 0) {
			camera.frameRate = fps;
			syncPipeline();
			await restartLiveIfRunning();
		}
	}

	function handleMirrorChange(checked: boolean): void {
		camera.mirrored = checked;
		resetTrackingState(false);
		syncPipeline();
	}

	function handleRotationSelect(value: string): void {
		camera.rotation = Number(value) as CameraRotation;
		resetTrackingState(false);
		syncPipeline();
	}

	function handleNumHandsSelect(value: string): void {
		camera.numHands = Math.min(4, Math.max(1, Number(value)));
		syncPipeline();
	}

	function handleZoneCountSelect(value: string): void {
		zoneCount = Math.min(2, Math.max(1, Number(value)));
		calibration.zones = zoneDefaults(zoneCount).map((zone) => ({ ...zone }));
		resetTrackingState(false);
		syncPipeline();
	}

	function handleScenarioSelect(value: string): void {
		scenarioId = value as ScenarioId;
		updateSimulation();
	}

	function simulateTrackingLoss(): void {
		simProvider?.simulateLoss(800);
	}

	function handleRectInput(field: keyof Rect, value: number): void {
		calibration.interactionRect[field] = value;
		syncPipeline();
	}

	function handleZoneInput(index: number, field: 'x' | 'y' | 'radius', value: number): void {
		const zone = calibration.zones[index];
		if (!zone) return;
		zone[field] = value;
		syncPipeline();
	}

	async function persistCalibration(message: string): Promise<void> {
		if (!db) {
			calibrationNote = 'Kalibrasi diterapkan, tetapi penyimpanan lokal tidak tersedia.';
			return;
		}
		try {
			await saveCalibration(db, buildCalibrationSnapshot());
			calibrationNote = message;
		} catch (error) {
			calibrationNote = `Gagal menyimpan kalibrasi: ${error instanceof Error ? error.message : String(error)}`;
		}
	}

	async function handleSaveCalibration(): Promise<void> {
		await persistCalibration('Kalibrasi disimpan ke event aktif.');
	}

	async function handleResetCalibration(): Promise<void> {
		const defaults = createDefaultCalibration(eventIdOrDefault(), eventZoneCount);
		const camDefaults = createDefaultCameraSettings();
		camera = {
			...camDefaults,
			width: defaults.camera.width,
			height: defaults.camera.height,
			frameRate: defaults.camera.frameRate,
			mirrored: defaults.camera.mirrored,
			rotation: defaults.camera.rotation,
			numHands: Math.min(4, Math.max(2, eventZoneCount))
		};
		calibration = {
			...defaults,
			camera: { ...defaults.camera },
			interactionRect: { ...defaults.interactionRect },
			zones: defaults.zones.map((zone) => ({ ...zone })),
			mapping: { mode: 'rect' }
		};
		zoneCount = eventZoneCount;
		resetTrackingState(false);
		syncPipeline();
		await persistCalibration('Kalibrasi direset ke default dan disimpan.');
		await restartLiveIfRunning();
	}

	function eventIdOrDefault(): string {
		return calibration.eventId || 'evt_weblwk_showcase';
	}

	function sampleBenchmark(elapsedMs: number): BenchmarkSample {
		const status = provider?.getStatus() ?? providerStatus;
		const current = output;
		return {
			tSec: Math.round(elapsedMs / 1000),
			inferenceFps: status.inferenceFps,
			avgInferenceMs: status.avgInferenceMs,
			p95InferenceMs: status.p95InferenceMs,
			dropRatio: status.dropRatio,
			hands: current?.hands.length ?? 0,
			openPalms: current?.hands.filter((hand) => hand.openPalm).length ?? 0,
			validZones: current?.zones.filter((zone) => zone.occupied).length ?? 0,
			anyGrace: current?.anyGrace ?? false
		};
	}

	function finishBenchmark(elapsedMs: number): void {
		if (benchmarkTimer) {
			clearInterval(benchmarkTimer);
			benchmarkTimer = null;
		}
		benchmarkRunning = false;
		benchmarkProgress = 1;
		const status = provider?.getStatus() ?? providerStatus;
		const meta = benchmarkMeta ?? {
			source: activeMode === 'demo' ? ('simulated' as const) : ('mediapipe' as const),
			delegate: status.delegate,
			cameraResolution: `${status.actualWidth ?? 0}×${status.actualHeight ?? 0}`
		};
		benchmark = {
			startedAt: benchmarkStartedAtWall,
			plannedDurationMs: BENCHMARK_DURATION_MS,
			source: meta.source,
			delegate: meta.delegate,
			simulated: meta.source === 'simulated',
			cameraResolution: meta.cameraResolution,
			samples: [...benchmarkSamples],
			summary: summarizeBenchmark({
				durationMs: elapsedMs,
				samples: benchmarkSamples,
				trackingLossEvents: trackingLossEvents - benchmarkLossStart
			})
		};
	}

	function startBenchmark(): void {
		if (benchmarkRunning || activeMode === 'none' || !running) return;
		const status = provider?.getStatus() ?? providerStatus;
		benchmarkMeta = {
			source: activeMode === 'demo' ? 'simulated' : 'mediapipe',
			delegate: status.delegate,
			cameraResolution: `${status.actualWidth ?? 0}×${status.actualHeight ?? 0}`
		};
		benchmarkStartedAt = performance.now();
		benchmarkStartedAtWall = new Date().toISOString();
		benchmarkLossStart = trackingLossEvents;
		benchmarkSamples = [];
		benchmarkRunning = true;
		benchmarkProgress = 0;
		benchmarkTimer = setInterval(() => {
			const elapsed = performance.now() - benchmarkStartedAt;
			benchmarkSamples.push(sampleBenchmark(elapsed));
			benchmarkProgress = Math.min(1, elapsed / BENCHMARK_DURATION_MS);
			if (elapsed >= BENCHMARK_DURATION_MS) finishBenchmark(elapsed);
		}, 1000);
	}

	function buildReport() {
		const status = provider?.getStatus() ?? providerStatus;
		return buildDiagnosticReport({
			generatedAt: new Date().toISOString(),
			appVersion: '0.1.0',
			userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
			platform: typeof navigator !== 'undefined' ? navigator.platform : 'unknown',
			source: activeMode === 'demo' ? 'simulated' : 'mediapipe',
			providerStatus: status,
			calibration: buildCalibrationSnapshot(),
			camera: currentCamera(),
			features,
			pipeline: output,
			rejectedFrames: { ...rejectedFrames },
			trackingLossEvents,
			benchmark,
			continuity: runtime.pipelineContinuity,
			reportNotes:
				activeMode === 'demo'
					? 'Demo Mode active: simulated provider, no camera frames. This is not real camera/hardware validation.'
					: undefined
		});
	}

	function timestampForFile(): string {
		return new Date().toISOString().replace(/[:.]/g, '-');
	}

	function handleExportJson(): void {
		const report = buildReport();
		downloadTextFile(
			`ignite-diagnostics-${timestampForFile()}.json`,
			JSON.stringify(report, null, 2),
			'application/json'
		);
	}

	function handleExportMarkdown(): void {
		const report = buildReport();
		downloadTextFile(
			`ignite-diagnostics-${timestampForFile()}.md`,
			toMarkdownReport(report),
			'text/markdown'
		);
	}

	function mappedHandDisplay(hand: TrackedHand): { x: number; y: number } {
		return mapCameraToDisplay(hand.palmCenter, calibration.interactionRect);
	}

	function isBound(trackerId: string): boolean {
		return Boolean(output?.handAssignments[trackerId]);
	}

	function zoneStatusLabel(status: string): string {
		if (status === 'occupied') return 'Terisi';
		if (status === 'grace') return 'Grace';
		return 'Kosong';
	}

	function previewLoop(): void {
		if (!loopActive) return;
		const now = performance.now();
		if (pipeline && activeMode !== 'none') {
			const ticked = pipeline.tick(now);
			if (ticked.lostTrackerIds.length > 0) trackingLossEvents += ticked.lostTrackerIds.length;
			output = ticked;
		}
		drawPreview();
		rafId = requestAnimationFrame(previewLoop);
	}

	function attachPreviewCanvas(node: HTMLCanvasElement): () => void {
		previewCanvas = node;
		return () => {
			if (previewCanvas === node) previewCanvas = null;
		};
	}

	function drawPreview(): void {
		const canvasEl = previewCanvas;
		if (!canvasEl) return;
		const ctx = canvasEl.getContext('2d');
		if (!ctx) return;
		const simulated = activeMode === 'demo';
		let rawW = camera.width || 1280;
		let rawH = camera.height || 720;
		let video: HTMLVideoElement | null = null;
		if (liveProvider) {
			video = liveProvider.getVideoElement();
			rawW = video?.videoWidth || providerStatus.actualWidth || rawW;
			rawH = video?.videoHeight || providerStatus.actualHeight || rawH;
		}
		const dims = processedDimensions(rawW, rawH, camera.rotation);
		const procW = dims.width || 1280;
		const procH = dims.height || 720;
		if (canvasEl.width !== procW || canvasEl.height !== procH) {
			canvasEl.width = procW;
			canvasEl.height = procH;
		}
		if (video && video.readyState >= 2 && video.videoWidth > 0) {
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.fillStyle = '#0A0A0B';
			ctx.fillRect(0, 0, procW, procH);
			applyVideoTransform(ctx, camera, video.videoWidth, video.videoHeight);
			try {
				ctx.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
			} catch {
				// transient draw failure while the stream is starting/stopping
			}
			ctx.setTransform(1, 0, 0, 1, 0, 0);
		} else {
			drawPreviewBackground(ctx, procW, procH, simulated);
		}
		drawOverlay(ctx, {
			width: procW,
			height: procH,
			interactionRect: calibration.interactionRect,
			pipeline: output,
			showSkeleton,
			showPalmCenter,
			showLabels,
			showInteractionRect
		});
	}

	onMount(() => {
		let disposed = false;
		features = detectBrowserFeatures();
		loopActive = true;
		rafId = requestAnimationFrame(previewLoop);

		(async () => {
			try {
				db = await openDatabase();
				const seed = await ensureSeed(db);
				if (disposed) return;
				eventZoneCount = seed.activeEvent.ceremony.zoneCount;
				eventName = seed.activeEvent.name;
				holdDurationMs = seed.activeEvent.ceremony.holdDurationMs;
				graceMs = seed.activeEvent.ceremony.graceMs;
				const cal = seed.activeCalibration;
				const camDefaults = createDefaultCameraSettings();
				camera = {
					...camDefaults,
					deviceId: cal.camera.deviceId,
					width: cal.camera.width,
					height: cal.camera.height,
					frameRate: cal.camera.frameRate,
					mirrored: cal.camera.mirrored,
					rotation: cal.camera.rotation,
					numHands: Math.min(4, Math.max(2, cal.zones.length))
				};
				calibration = {
					...cal,
					camera: { ...cal.camera },
					interactionRect: { ...cal.interactionRect },
					zones: cal.zones.map((zone) => ({ ...zone })),
					mapping: { mode: 'rect' }
				};
				zoneCount = Math.min(2, Math.max(1, cal.zones.length));
			} catch (error) {
				if (disposed) return;
				errorMessage = `Penyimpanan lokal tidak tersedia: ${error instanceof Error ? error.message : String(error)}`;
				calibration = createDefaultCalibration('evt_weblwk_showcase', 2);
				camera = createDefaultCameraSettings();
				zoneCount = 2;
				eventZoneCount = 2;
			}
			if (disposed) return;
			pipeline = new TrackingPipeline({
				source: 'mediapipe',
				calibration: buildCalibrationSnapshot(),
				camera: currentCamera(),
				holdDurationMs,
				graceMs
			});
			output = pipeline.tick(performance.now());
			loaded = true;
			void refreshDevices();
		})();

		return () => {
			disposed = true;
			loopActive = false;
			if (rafId !== null) cancelAnimationFrame(rafId);
			cancelBenchmark();
			unwireProvider();
			if (provider) {
				const current = provider;
				provider = null;
				void current.stop().finally(() => runtime.setDiagnosticsProviderActive(false));
			} else {
				runtime.setDiagnosticsProviderActive(false);
			}
			if (db) {
				closeDatabase(db);
				db = null;
			}
		};
	});
</script>

<svelte:head>
	<title>Diagnostics | Ignite</title>
</svelte:head>

<div class="space-y-5">
	<section class="border border-neutral-200 bg-white p-5">
		<div class="flex flex-wrap items-start justify-between gap-4">
			<div>
				<h1 class="text-xl font-semibold tracking-tight">Hand Tracking Diagnostics</h1>
				<p class="mt-1 text-sm text-neutral-600">
					Uji kamera, landmark, open palm, activation zone, hold, dan performa. Kamera hanya aktif setelah
					Start Camera. Demo Mode memakai simulated provider tanpa kamera.
				</p>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				<Badge variant={activeMode === 'demo' ? 'warning' : activeMode === 'live' ? 'success' : 'neutral'} data-testid="mode-badge">
					{modeLabel}
				</Badge>
				<Badge variant={providerStatus.state === 'error' ? 'error' : running ? 'success' : 'neutral'} data-testid="provider-state">
					{providerStatus.state}
				</Badge>
				<Button size="sm" variant="outline" data-testid="export-json" onclick={handleExportJson}>Export JSON</Button>
				<Button size="sm" variant="outline" data-testid="export-markdown" onclick={handleExportMarkdown}>Export Markdown</Button>
			</div>
		</div>

		{#if errorMessage}
			<div class="mt-4 border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert" data-testid="error-banner">
				{errorMessage}
			</div>
		{/if}
		{#if calibrationNote}
			<div class="mt-4 border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">
				{calibrationNote}
			</div>
		{/if}

		<div class="mt-4 flex flex-wrap items-center gap-2">
			<Button
				variant="primary"
				size="sm"
				disabled={starting || activeMode !== 'none' || !liveSupported}
				data-testid="start-camera"
				onclick={startLive}
			>
				{starting && activeMode === 'live' ? 'Memulai kamera…' : 'Start Camera'}
			</Button>
			<Button
				variant="secondary"
				size="sm"
				disabled={starting || activeMode === 'demo'}
				data-testid="demo-start"
				onclick={() => (showDemoConfirm = true)}
			>
				Start Demo (Simulasi)
			</Button>
			<Button
				variant="destructive"
				size="sm"
				disabled={activeMode === 'none' && providerStatus.state !== 'error'}
				data-testid="stop-provider"
				onclick={stopProvider}
			>
				Stop
			</Button>
			<span class="text-xs text-neutral-500">
				Event: {eventName || '-'} · Hold {Math.round(holdDurationMs / 100) / 10} dtk · Grace {graceMs} ms
			</span>
		</div>

		{#if !liveSupported && features.length > 0}
			<p class="mt-2 text-xs text-amber-700">
				Browser ini belum memenuhi fitur wajib untuk live camera tracking. Demo Mode tetap dapat dipakai.
			</p>
		{/if}

		{#if showDemoConfirm}
			<div class="mt-4 border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" data-testid="demo-confirm-panel">
				<p class="font-medium">Aktifkan Demo Mode (simulasi)?</p>
				<p class="mt-1 text-xs">
					Demo Mode menghentikan kamera Live dan memakai frame sintetis. Hasilnya bukan validasi kamera
					nyata dan tidak disimpan ke event. Frame simulasi dan kamera tidak pernah bercampur.
				</p>
				<label class="mt-2 flex items-center gap-2 text-xs font-medium">
					<input
						type="checkbox"
						data-testid="demo-confirm-checkbox"
						bind:checked={simulationConfirmed}
					/>
					Saya paham ini bukan kamera nyata.
				</label>
				<div class="mt-2 flex gap-2">
					<Button
						size="sm"
						variant="primary"
						disabled={!simulationConfirmed || starting}
						data-testid="demo-confirm-start"
						onclick={startDemo}
					>
						Ya, aktifkan simulasi
					</Button>
					<Button
						size="sm"
						variant="secondary"
						data-testid="demo-cancel"
						onclick={() => {
							showDemoConfirm = false;
							simulationConfirmed = false;
						}}
					>
						Batal
					</Button>
				</div>
			</div>
		{/if}

		{#if activeMode === 'demo'}
			<div class="mt-4 flex flex-wrap items-end gap-3 border border-amber-200 bg-amber-50/60 p-3" data-testid="demo-panel">
				<label class="text-xs font-medium text-neutral-700">
					Skenario simulasi
					<select
						class="mt-1 block h-8 rounded-md border border-neutral-300 bg-white px-2 text-sm"
						value={scenarioId}
						data-testid="scenario-select"
						onchange={(event) => handleScenarioSelect((event.currentTarget as HTMLSelectElement).value)}
					>
						{#each scenarioOptions as option (option.id)}
							<option value={option.id}>{option.label}</option>
						{/each}
					</select>
				</label>
				<Button size="sm" variant="secondary" data-testid="simulate-loss" onclick={simulateTrackingLoss}>
					Simulasikan Tracking Loss (800 ms)
				</Button>
				<p class="text-xs text-amber-800">
					DEMO MODE ACTIVE: frame sintetis (source: simulated), bukan kamera nyata.
				</p>
			</div>
		{/if}
	</section>

	<div class="grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
		<section class="border border-neutral-200 bg-white p-4">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h2 class="text-base font-semibold">Live Camera Preview & Overlay</h2>
				<div class="flex flex-wrap items-center gap-3 text-xs text-neutral-600">
					<label class="flex items-center gap-1">
						<input type="checkbox" bind:checked={showSkeleton} /> Skeleton
					</label>
					<label class="flex items-center gap-1">
						<input type="checkbox" bind:checked={showPalmCenter} /> Palm center
					</label>
					<label class="flex items-center gap-1">
						<input type="checkbox" bind:checked={showLabels} /> Label
					</label>
					<label class="flex items-center gap-1">
						<input type="checkbox" bind:checked={showInteractionRect} /> Interaction rect
					</label>
				</div>
			</div>

			<div class="relative mt-3 overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950">
				<canvas
					{@attach attachPreviewCanvas}
					class="block h-auto w-full"
					data-testid="preview-canvas"
					aria-label="Preview kamera dengan overlay landmark"
				></canvas>
				{#if activeMode === 'none'}
					<div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-neutral-950/70 px-6 text-center text-sm text-neutral-200">
						{loaded
							? 'Preview belum aktif. Tekan Start Camera untuk kamera nyata, atau Start Demo (Simulasi) untuk data sintetis.'
							: 'Memuat diagnostics…'}
					</div>
				{/if}
				{#if activeMode === 'demo'}
					<div class="pointer-events-none absolute left-3 top-3 rounded bg-amber-400 px-2 py-0.5 text-xs font-semibold text-neutral-900">
						DEMO MODE: data sintetis
					</div>
				{/if}
			</div>

			<dl class="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
				<div>
					<dt class="text-xs text-neutral-500">Delegate</dt>
					<dd class="font-semibold" data-testid="delegate-status">{providerStatus.delegate}</dd>
				</div>
				<div>
					<dt class="text-xs text-neutral-500">Resolusi kamera</dt>
					<dd class="font-semibold tabular" data-testid="camera-resolution">
						{#if providerStatus.actualWidth && providerStatus.actualHeight}
							{providerStatus.actualWidth}×{providerStatus.actualHeight}
						{:else}
							-
						{/if}
					</dd>
				</div>
				<div>
					<dt class="text-xs text-neutral-500">Inference FPS</dt>
					<dd class="font-semibold tabular" data-testid="inference-fps">
						{providerStatus.inferenceFps.toFixed(1)}
					</dd>
				</div>
				<div>
					<dt class="text-xs text-neutral-500">Inference latency avg / p95</dt>
					<dd class="font-semibold tabular" data-testid="inference-latency">
						{providerStatus.avgInferenceMs.toFixed(1)} / {providerStatus.p95InferenceMs.toFixed(1)} ms
					</dd>
				</div>
				<div>
					<dt class="text-xs text-neutral-500">Drop ratio</dt>
					<dd class="font-semibold tabular" data-testid="drop-ratio">
						{(providerStatus.dropRatio * 100).toFixed(1)}%
					</dd>
				</div>
				<div>
					<dt class="text-xs text-neutral-500">Frames captured / processed / dropped</dt>
					<dd class="font-semibold tabular">
						{providerStatus.framesCaptured} / {providerStatus.framesProcessed} / {providerStatus.framesDropped}
					</dd>
				</div>
				<div>
					<dt class="text-xs text-neutral-500">Tracking loss events</dt>
					<dd class="font-semibold tabular" data-testid="tracking-loss-count">{trackingLossEvents}</dd>
				</div>
				<div>
					<dt class="text-xs text-neutral-500">Rejected frames (stale/guard)</dt>
					<dd class="font-semibold tabular" data-testid="rejected-frames">{rejectedTotal}</dd>
				</div>
			</dl>

			{#if providerStatus.delegateFallbackReason}
				<p class="mt-2 text-xs text-neutral-500">
					Delegate fallback: {providerStatus.delegateFallbackReason}
				</p>
			{/if}
			{#if providerStatus.error}
				<p class="mt-2 text-xs text-red-700" role="alert">{providerStatus.error}</p>
			{/if}
			{#if output?.anyGrace}
				<p class="mt-2 text-xs font-medium text-amber-700" data-testid="grace-indicator">
					Tracking loss dalam grace period: hold dijeda sementara.
				</p>
			{/if}
			{#if rejectedFrames && rejectedTotal > 0}
				<p class="mt-1 text-xs text-neutral-500">
					Reject reasons: {Object.entries(rejectedFrames)
						.map(([reason, count]) => `${reason}: ${count}`)
						.join(', ')}
				</p>
			{/if}
			{#if providerStatus.inferenceFps > 0 && providerStatus.inferenceFps < 8 && running}
				<p class="mt-2 text-xs text-amber-700">
					Peringatan performa: inference FPS di bawah 8. Turunkan resolusi atau jumlah tangan.
				</p>
			{/if}
		</section>

		<section class="space-y-5">
			<div class="border border-neutral-200 bg-white p-4">
				<h2 class="text-base font-semibold">Display Space: Activation Zone & Assignment</h2>
				<svg
					viewBox="0 0 160 90"
					class="mt-3 w-full rounded-md border border-neutral-800 bg-neutral-950"
					role="img"
					aria-label="Visualisasi activation zone dan penugasan tangan"
				>
					<rect x="0" y="0" width="160" height="90" fill="#0A0A0B" />
					{#each zoneStates as zone (zone.id)}
						<circle
							cx={zone.x * 160}
							cy={zone.y * 90}
							r={zone.radius * 90 * 1.15}
							fill="none"
							stroke="rgba(255,255,255,0.18)"
							stroke-width="0.5"
							stroke-dasharray="2 2"
						/>
						<circle
							cx={zone.x * 160}
							cy={zone.y * 90}
							r={zone.radius * 90}
							fill={zone.occupied ? 'rgba(34,197,94,0.28)' : zone.inGrace ? 'rgba(245,158,11,0.28)' : 'rgba(255,255,255,0.06)'}
							stroke={zone.occupied ? '#22C55E' : zone.inGrace ? '#F59E0B' : '#71717A'}
							stroke-width="0.8"
						/>
						<text
							x={zone.x * 160}
							y={zone.y * 90 + 1.2}
							text-anchor="middle"
							font-size="4"
							fill="#F4F4F5"
						>
							{zone.id}
						</text>
						{#if zone.handPosition}
							<circle
								cx={zone.handPosition.x * 160}
								cy={zone.handPosition.y * 90}
								r="2.2"
								fill={zone.occupied ? '#F2C230' : '#F59E0B'}
								stroke="#FFFFFF"
								stroke-width="0.5"
							/>
						{/if}
					{/each}
					{#each hands as hand, index (hand.trackerId)}
						{@const pos = mappedHandDisplay(hand)}
						{#if !isBound(hand.trackerId)}
							<circle
								cx={pos.x * 160}
								cy={pos.y * 90}
								r="2"
								fill={HAND_COLORS[index % HAND_COLORS.length]}
								stroke="#FFFFFF"
								stroke-width="0.4"
							/>
						{/if}
						<text
							x={Math.min(152, Math.max(8, pos.x * 160))}
							y={Math.max(6, pos.y * 90 - 3.4)}
							text-anchor="middle"
							font-size="3.2"
							fill="#E4E4E7"
						>
							{hand.trackerId}
						</text>
					{/each}
					<text x="4" y="87" font-size="3.2" fill="#71717A">display space 16:9 · radius = tinggi layar</text>
				</svg>

				<div class="mt-3 grid gap-2 sm:grid-cols-2">
					{#each zoneStates as zone (zone.id)}
						<div
							class="rounded-md border border-neutral-200 px-3 py-2 text-xs"
							data-testid={`zone-status-${zone.id}`}
						>
							<p class="font-semibold">{zone.id}: {zoneStatusLabel(zone.status)}</p>
							<p class="mt-0.5 text-neutral-600">
								Hand: {zone.handId ?? '-'} · pusat ({zone.x.toFixed(2)}, {zone.y.toFixed(2)}) · radius {zone.radius.toFixed(2)}
							</p>
						</div>
					{/each}
				</div>

				<div class="mt-4">
					<div class="flex items-baseline justify-between text-sm">
						<span class="font-medium">Hold progress</span>
						<span class="tabular text-xs text-neutral-600" data-testid="hold-state">
							{hold.holdComplete
								? 'Hold selesai'
								: hold.status === 'grace'
									? 'Grace: dijeda'
									: hold.status === 'valid'
										? 'Mengisi hold'
										: 'Menunggu semua zone valid'}
							· {(hold.progress * 100).toFixed(0)}%
						</span>
					</div>
					<div class="mt-1 h-3 w-full overflow-hidden rounded-full bg-neutral-200" data-testid="hold-progress" data-value={hold.progress}>
						<div
							class="h-full rounded-full transition-[width] duration-100 {hold.holdComplete ? 'bg-emerald-600' : hold.status === 'grace' ? 'bg-amber-500' : 'bg-neutral-900'}"
							style={`width: ${Math.round(hold.progress * 100)}%`}
						></div>
					</div>
					<p class="mt-1 text-xs text-neutral-500">
						{Math.round(hold.accumulatedMs)} ms dari {holdDurationMs} ms · semua zone wajib valid ({output?.validHandCount ?? 0}/{zoneStates.length}).
					</p>
				</div>
			</div>

			<div class="border border-neutral-200 bg-white p-4">
				<h2 class="text-base font-semibold">Hands, Open Palm & Assignment</h2>
				{#if hands.length === 0}
					<p class="mt-2 text-sm text-neutral-500">Tidak ada tangan terdeteksi pada frame terakhir.</p>
				{:else}
					<div class="mt-2 overflow-x-auto">
						<table class="w-full text-left text-xs">
							<thead class="text-neutral-500">
								<tr>
									<th class="py-1 pr-2 font-medium">Tracker</th>
									<th class="py-1 pr-2 font-medium">Open palm</th>
									<th class="py-1 pr-2 font-medium">Quality</th>
									<th class="py-1 pr-2 font-medium">Palm size</th>
									<th class="py-1 pr-2 font-medium">Assignment</th>
									<th class="py-1 pr-2 font-medium">Handedness*</th>
								</tr>
							</thead>
							<tbody>
								{#each hands as hand (hand.trackerId)}
									<tr class="border-t border-neutral-100" data-testid={`hand-row-${hand.trackerId}`}>
										<td class="py-1.5 pr-2 font-semibold">{hand.trackerId}</td>
										<td class="py-1.5 pr-2">
											<span data-testid={`hand-open-palm-${hand.trackerId}`}>
												{hand.openPalm
													? 'OPEN PALM'
													: hand.openPalmGeometry
														? 'MENUNGGU STABIL'
														: 'TIDAK VALID'}
											</span>
											{#if !hand.openPalmGeometry && hand.rejectReasons.length > 0}
												<span class="block text-[10px] text-neutral-500">{hand.rejectReasons.join(', ')}</span>
											{/if}
										</td>
										<td class="py-1.5 pr-2 tabular" data-testid={`hand-quality-${hand.trackerId}`}>
											{hand.trackingQuality.toFixed(2)}
											{#if hand.trackingQuality < 0.5}
												<span class="text-red-600"> low quality</span>
											{/if}
										</td>
										<td class="py-1.5 pr-2 tabular">{hand.palmSize.toFixed(3)}</td>
										<td class="py-1.5 pr-2" data-testid={`hand-assignment-${hand.trackerId}`}>
											{output?.handAssignments[hand.trackerId] ?? 'unassigned'}
										</td>
										<td class="py-1.5 pr-2 tabular">
											{hand.handednessLabel ?? '-'} ({hand.handednessScore.toFixed(2)})
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
					<p class="mt-2 text-[11px] text-neutral-500">
						*Handedness adalah keyakinan label kiri/kanan dari MediaPipe, bukan detection/tracking
						confidence. Quality adalah skor turunan (visibility, gestur, stabilitas, tie-breaker
						handedness).
					</p>
				{/if}
			</div>
		</section>
	</div>

	<section class="border border-neutral-200 bg-white p-5">
		<div class="flex flex-wrap items-center justify-between gap-3">
			<div>
				<h2 class="text-base font-semibold">Kalibrasi & Kontrol Kamera</h2>
				<p class="mt-0.5 text-xs text-neutral-500">
					Perubahan langsung diterapkan ke pipeline. Perubahan device/resolusi/FPS saat Live berjalan
					me-restart kamera. Kalibrasi tidak mengubah mode Demo/Live.
				</p>
			</div>
			<div class="flex flex-wrap gap-2">
				<Button size="sm" variant="secondary" data-testid="save-calibration" onclick={handleSaveCalibration}>
					Simpan kalibrasi
				</Button>
				<Button size="sm" variant="outline" data-testid="reset-calibration" onclick={handleResetCalibration}>
					Reset ke default
				</Button>
			</div>
		</div>

		<div class="mt-4 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
			<div class="space-y-3">
				<h3 class="text-sm font-semibold">Kamera & Input</h3>
				<label class="block text-sm text-neutral-700">
					<span class="font-medium">Perangkat kamera</span>
					<select
						class="mt-1 block h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						value={camera.deviceId ?? ''}
						data-testid="camera-device-select"
						onchange={(event) => handleDeviceSelect((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value="">Kamera default</option>
						{#each devices as device, index (device.deviceId || index)}
							<option value={device.deviceId}>
								{device.label || `Kamera ${index + 1}`}
							</option>
						{/each}
					</select>
				</label>
				<label class="block text-sm text-neutral-700">
					<span class="font-medium">Resolusi capture</span>
					<select
						class="mt-1 block h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						value={resolutionValue}
						data-testid="camera-resolution-select"
						onchange={(event) => handleResolutionSelect((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value="640x480">640×480</option>
						<option value="1280x720">1280×720 (default)</option>
						<option value="1920x1080">1920×1080</option>
					</select>
				</label>
				<label class="block text-sm text-neutral-700">
					<span class="font-medium">Frame rate kamera (ideal)</span>
					<select
						class="mt-1 block h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						value={camera.frameRate}
						data-testid="camera-framerate-select"
						onchange={(event) => handleFrameRateSelect((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value={15}>15 FPS</option>
						<option value={24}>24 FPS</option>
						<option value={30}>30 FPS</option>
					</select>
				</label>
				<label class="flex items-center gap-2 text-sm text-neutral-700">
					<input
						type="checkbox"
						checked={camera.mirrored}
						data-testid="mirror-checkbox"
						onchange={(event) => handleMirrorChange((event.currentTarget as HTMLInputElement).checked)}
					/>
					<span class="font-medium">Mirror kamera</span>
				</label>
				<label class="block text-sm text-neutral-700">
					<span class="font-medium">Rotasi</span>
					<select
						class="mt-1 block h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						value={camera.rotation}
						data-testid="rotation-select"
						onchange={(event) => handleRotationSelect((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value={0}>0°</option>
						<option value={90}>90°</option>
						<option value={180}>180°</option>
						<option value={270}>270°</option>
					</select>
				</label>
				<label class="block text-sm text-neutral-700">
					<span class="font-medium">Jumlah tangan (numHands)</span>
					<select
						class="mt-1 block h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						value={camera.numHands}
						data-testid="numhands-select"
						onchange={(event) => handleNumHandsSelect((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value={1}>1 tangan</option>
						<option value={2}>2 tangan (default)</option>
						<option value={3}>3 tangan</option>
						<option value={4}>4 tangan</option>
					</select>
				</label>
				<RangeControl
					label="Max inference FPS"
					value={camera.maxInferenceFps}
					min={10}
					max={30}
					step={1}
					suffix=" fps"
					testid="max-inference-fps"
					onchange={(value) => {
						camera.maxInferenceFps = value;
						syncPipeline();
					}}
				/>
				<RangeControl
					label="Max result age (stale guard)"
					value={camera.maxResultAgeMs}
					min={100}
					max={1000}
					step={50}
					suffix=" ms"
					testid="max-result-age"
					onchange={(value) => {
						camera.maxResultAgeMs = value;
						syncPipeline();
					}}
				/>
			</div>

			<div class="space-y-3">
				<h3 class="text-sm font-semibold">Deteksi & Gestur</h3>
				<RangeControl
					label="Min hand detection confidence"
					value={camera.minHandDetectionConfidence}
					min={0.3}
					max={0.9}
					step={0.05}
					testid="min-detection-confidence"
					onchange={(value) => {
						camera.minHandDetectionConfidence = value;
						syncPipeline();
					}}
				/>
				<RangeControl
					label="Min hand presence confidence"
					value={camera.minHandPresenceConfidence}
					min={0.3}
					max={0.9}
					step={0.05}
					testid="min-presence-confidence"
					onchange={(value) => {
						camera.minHandPresenceConfidence = value;
						syncPipeline();
					}}
				/>
				<RangeControl
					label="Min tracking confidence"
					value={camera.minTrackingConfidence}
					min={0.3}
					max={0.9}
					step={0.05}
					testid="min-tracking-confidence"
					onchange={(value) => {
						camera.minTrackingConfidence = value;
						syncPipeline();
					}}
				/>
				<RangeControl
					label="Min palm size"
					value={camera.minPalmSize}
					min={0.02}
					max={0.12}
					step={0.005}
					testid="min-palm-size"
					onchange={(value) => {
						camera.minPalmSize = value;
						syncPipeline();
					}}
				/>
				<RangeControl
					label="Smoothing (One Euro)"
					value={calibration.smoothing}
					min={0}
					max={1}
					step={0.05}
					testid="smoothing"
					onchange={(value) => {
						calibration.smoothing = value;
						syncPipeline();
					}}
				/>
				<RangeControl
					label="Tracking loss grace"
					value={graceMs}
					min={100}
					max={1500}
					step={50}
					suffix=" ms"
					testid="grace-ms"
					onchange={(value) => {
						graceMs = value;
						syncPipeline();
					}}
				/>
				<p class="text-[11px] text-neutral-500">
					Ambang final (palm size, sudut jari, radius) menunggu validasi webcam nyata. Nilai di sini
					adalah default awal dari dokumen HAND-TRACKING.
				</p>
			</div>

			<div class="space-y-3">
				<h3 class="text-sm font-semibold">Interaction Rect & Zone</h3>
				<RangeControl
					label="Interaction rect X"
					value={calibration.interactionRect.x}
					min={0}
					max={0.9}
					step={0.01}
					testid="rect-x"
					onchange={(value) => handleRectInput('x', value)}
				/>
				<RangeControl
					label="Interaction rect Y"
					value={calibration.interactionRect.y}
					min={0}
					max={0.9}
					step={0.01}
					testid="rect-y"
					onchange={(value) => handleRectInput('y', value)}
				/>
				<RangeControl
					label="Interaction rect Width"
					value={calibration.interactionRect.w}
					min={0.1}
					max={1}
					step={0.01}
					testid="rect-w"
					onchange={(value) => handleRectInput('w', value)}
				/>
				<RangeControl
					label="Interaction rect Height"
					value={calibration.interactionRect.h}
					min={0.1}
					max={1}
					step={0.01}
					testid="rect-h"
					onchange={(value) => handleRectInput('h', value)}
				/>
				<label class="block text-sm text-neutral-700">
					<span class="font-medium">Jumlah zone (MVP 1–2)</span>
					<select
						class="mt-1 block h-9 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm"
						value={zoneCount}
						data-testid="zone-count-select"
						onchange={(event) => handleZoneCountSelect((event.currentTarget as HTMLSelectElement).value)}
					>
						<option value={1}>1 zone</option>
						<option value={2}>2 zone (default)</option>
					</select>
				</label>
				{#each calibration.zones as zone, index (zone.id)}
					<div class="rounded-md border border-neutral-200 p-3">
						<p class="mb-2 text-xs font-semibold">{zone.id}</p>
						<div class="space-y-2">
							<RangeControl
								label="Posisi X (display)"
								value={zone.x}
								min={0.05}
								max={0.95}
								step={0.01}
								testid={`zone-${index}-x`}
								onchange={(value) => handleZoneInput(index, 'x', value)}
							/>
							<RangeControl
								label="Posisi Y (display)"
								value={zone.y}
								min={0.1}
								max={0.9}
								step={0.01}
								testid={`zone-${index}-y`}
								onchange={(value) => handleZoneInput(index, 'y', value)}
							/>
							<RangeControl
								label="Radius"
								value={zone.radius}
								min={0.05}
								max={0.2}
								step={0.005}
								testid={`zone-${index}-radius`}
								onchange={(value) => handleZoneInput(index, 'radius', value)}
							/>
						</div>
					</div>
				{/each}
				<p class="text-[11px] text-neutral-500">
					Mapping rect: u = (x − rect.x) / rect.w, v = (y − rect.y) / rect.h, clamp [0,1]. Aspect
					display {DISPLAY_ASPECT.toFixed(3)}. Preview kamera memakai resolusi terproses {previewAspectLabel}.
				</p>
			</div>
		</div>
	</section>

	<section class="grid gap-5 xl:grid-cols-2">
		<div class="border border-neutral-200 bg-white p-5">
			<h2 class="text-base font-semibold">Benchmark 60 Detik</h2>
			<p class="mt-1 text-sm text-neutral-600">
				Mencatat metrik per detik selama 60 detik: inference FPS, latency, drop ratio, jumlah tangan,
				open palm, zone valid, tracking loss. Hasil masuk ke laporan diagnostik.
			</p>
			<div class="mt-3 flex flex-wrap items-center gap-2">
				<Button
					size="sm"
					variant="primary"
					disabled={!running || benchmarkRunning || activeMode === 'none'}
					data-testid="benchmark-start"
					onclick={startBenchmark}
				>
					{benchmarkRunning ? 'Benchmark berjalan…' : 'Mulai Benchmark 60 dtk'}
				</Button>
				{#if benchmarkRunning}
					<span class="text-xs text-neutral-600" data-testid="benchmark-status">
						Berjalan… {(benchmarkProgress * 100).toFixed(0)}%
					</span>
				{/if}
				{#if activeMode === 'demo'}
					<span class="text-xs font-medium text-amber-700">Demo: hasil benchmark bukan data kamera nyata.</span>
				{/if}
			</div>
			{#if benchmark}
				<div class="mt-3 text-sm" data-testid="benchmark-result">
					<p class="mb-2 text-xs font-medium {benchmark.simulated ? 'text-amber-700' : 'text-neutral-600'}">
						{benchmark.source.toUpperCase()} · {benchmark.delegate} · {benchmark.cameraResolution}
						{benchmark.simulated ? ': SIMULATED, bukan validasi kamera nyata' : ''}
					</p>
					<dl class="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
						<div>
							<dt class="text-neutral-500">Durasi / sampel</dt>
							<dd class="font-semibold tabular">{(benchmark.summary.durationMs / 1000).toFixed(1)} dtk / {benchmark.summary.sampleCount}</dd>
						</div>
						<div>
							<dt class="text-neutral-500">Inference FPS avg / min</dt>
							<dd class="font-semibold tabular">{benchmark.summary.inferenceFpsAvg.toFixed(1)} / {benchmark.summary.inferenceFpsMin.toFixed(1)}</dd>
						</div>
						<div>
							<dt class="text-neutral-500">Latency avg / p95</dt>
							<dd class="font-semibold tabular">{benchmark.summary.avgInferenceMs.toFixed(1)} / {benchmark.summary.p95InferenceMs.toFixed(1)} ms</dd>
						</div>
						<div>
							<dt class="text-neutral-500">Drop ratio</dt>
							<dd class="font-semibold tabular">{(benchmark.summary.dropRatio * 100).toFixed(1)}%</dd>
						</div>
						<div>
							<dt class="text-neutral-500">Tracking loss</dt>
							<dd class="font-semibold tabular">{benchmark.summary.trackingLossEvents}</dd>
						</div>
						<div>
							<dt class="text-neutral-500">2 tangan / zone valid</dt>
							<dd class="font-semibold tabular">{benchmark.summary.twoHandsPct.toFixed(0)}% / {benchmark.summary.allZonesValidPct.toFixed(0)}%</dd>
						</div>
					</dl>
				</div>
			{/if}
		</div>

		<div class="border border-neutral-200 bg-white p-5">
			<h2 class="text-base font-semibold">Feature Detection Browser</h2>
			<p class="mt-1 text-sm text-neutral-600">
				Kemampuan API diperiksa saat runtime sebelum dipakai. GPU delegate diverifikasi oleh worker saat
				inisialisasi (fallback ke CPU dilaporkan di status delegate).
			</p>
			<ul class="mt-3 divide-y divide-neutral-100 text-sm" data-testid="features-list">
				{#each features as feature (feature.id)}
					<li class="flex items-start justify-between gap-3 py-2" data-testid={`feature-${feature.id}`}>
						<div>
							<p class="font-medium">
								{feature.label}
								{#if feature.required}
									<span class="text-xs text-neutral-500">(wajib)</span>
								{:else}
									<span class="text-xs text-neutral-500">(opsional)</span>
								{/if}
							</p>
							<p class="text-xs text-neutral-500">{feature.note}</p>
						</div>
						<Badge variant={feature.supported ? 'success' : feature.required ? 'error' : 'warning'}>
							{feature.supported ? 'Didukung' : 'Tidak'}
						</Badge>
					</li>
				{/each}
			</ul>
		</div>

		<div class="border border-neutral-200 bg-white p-5" data-testid="diagnostics-system-panel">
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 class="text-base font-semibold">Status Sistem & Log Operator</h2>
					<p class="mt-0.5 text-xs text-neutral-500" data-testid="diagnostics-version">
						Versi aplikasi {APP_VERSION} · schema event {runtime.activeEvent?.schemaVersion ?? '-'} · bundle v1
					</p>
					<p class="mt-1 text-sm text-neutral-600">
						Ringkasan runtime sesi, kesiapan, pemeriksaan asset lokal, dan log internal terbatas. Log tidak pernah dikirim ke display.
					</p>
				</div>
				<div class="flex flex-wrap gap-2">
					<Button size="sm" variant="secondary" data-testid="diagnostics-refresh" onclick={() => runtime.refreshReadiness()}>Refresh pemeriksaan</Button>
					<Button size="sm" variant="secondary" data-testid="diagnostics-copy" onclick={copySystemReport}>Salin laporan</Button>
					<Button size="sm" variant="primary" data-testid="diagnostics-export" onclick={exportSystemReport}>Export laporan (.json)</Button>
				</div>
			</div>
			{#if reportStatus}
				<p class="mt-2 text-xs text-neutral-600" role="status" data-testid="diagnostics-report-status">{reportStatus}</p>
			{/if}

			<div class="mt-4 grid gap-4 lg:grid-cols-2">
				<div>
					<h3 class="text-sm font-semibold">Ringkasan runtime</h3>
					<dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
						<div><dt class="text-neutral-500">State</dt><dd class="font-medium">{runtime.ceremonyState.name}</dd></div>
						<div><dt class="text-neutral-500">Mode aktif</dt><dd class="font-medium">{runtime.ceremonyState.mode}</dd></div>
						<div><dt class="text-neutral-500">Provider</dt><dd class="font-medium">{runtime.providerMode} / {runtime.providerStatus.state}</dd></div>
						<div><dt class="text-neutral-500">Delegate</dt><dd class="font-medium">{runtime.providerStatus.delegate}</dd></div>
						<div><dt class="text-neutral-500">Capture FPS</dt><dd class="tabular font-medium">{runtime.providerStatus.captureFps.toFixed(1)}</dd></div>
						<div><dt class="text-neutral-500">Inference FPS</dt><dd class="tabular font-medium">{runtime.providerStatus.inferenceFps.toFixed(1)}</dd></div>
						<div><dt class="text-neutral-500">Drop ratio</dt><dd class="tabular font-medium">{(runtime.providerStatus.dropRatio * 100).toFixed(1)}%</dd></div>
						<div><dt class="text-neutral-500">Display</dt><dd class="font-medium">{runtime.displayConnected ? 'Terhubung' : 'Tidak terhubung'}</dd></div>
						<div><dt class="text-neutral-500">Event aktif</dt><dd class="font-medium">{runtime.activeEvent?.name ?? '-'}</dd></div>
					</dl>
					{#if runtime.cameraError}
						<p class="mt-2 border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-900">{runtime.cameraError}</p>
					{/if}
					{#if runtime.errorMessage}
						<p class="mt-2 border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-900">{runtime.errorMessage}</p>
					{/if}
				</div>

				<div>
					<h3 class="text-sm font-semibold">Kesiapan</h3>
					<ul class="mt-2 divide-y divide-neutral-100 text-xs" data-testid="diagnostics-readiness">
						{#each runtime.readiness as item (item.id)}
							<li class="flex items-start justify-between gap-2 py-1.5">
								<div>
									<p class="font-medium">{item.label}</p>
									<p class="text-neutral-500">{item.detail}</p>
								</div>
								<Badge variant={item.status === 'ok' ? 'success' : item.status === 'warn' ? 'warning' : 'error'}>
									{item.status === 'ok' ? 'OK' : item.status === 'warn' ? 'Perhatian' : 'Gagal'}
								</Badge>
							</li>
						{/each}
					</ul>
				</div>
			</div>

			{#if runtime.pipelineContinuity}
				<section class="mt-4 border-t border-neutral-200 pt-3" data-testid="pipeline-continuity">
					<div class="flex flex-wrap items-baseline justify-between gap-2">
						<div>
							<h3 class="text-sm font-semibold">Kesinambungan pipeline</h3>
							<p class="text-[11px] text-neutral-500">Hanya timestamp dan metrik; frame kamera tidak direkam.</p>
						</div>
						<p class="text-[11px] tabular text-neutral-600">{runtime.pipelineContinuity.wallAt}</p>
					</div>
					<dl class="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs lg:grid-cols-4">
						<div><dt class="text-neutral-500">Operator</dt><dd class="font-medium">{runtime.pipelineContinuity.visibility} / {runtime.pipelineContinuity.focused ? 'fokus' : 'tanpa fokus'}</dd></div>
						<div><dt class="text-neutral-500">Display</dt><dd class="font-medium">{runtime.pipelineContinuity.displayFullscreen ? 'fullscreen' : 'windowed'} / {runtime.pipelineContinuity.displayVisibility} / {runtime.pipelineContinuity.display?.focused ? 'focused' : 'blurred'}</dd></div>
						<div><dt class="text-neutral-500">Koneksi</dt><dd class="font-medium">{runtime.pipelineContinuity.connected ? 'terhubung' : 'terputus'}</dd></div>
						<div><dt class="text-neutral-500">Snapshot seq</dt><dd class="tabular font-medium">{runtime.pipelineContinuity.snapshotSequence}</dd></div>
					</dl>
					<div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
						<Button size="sm" variant="outline" onclick={exportFullscreenContinuity}>Export recorder fullscreen (.json)</Button>
						{#if runtime.pipelineContinuity.camera}
							<span>Kamera: stream {runtime.pipelineContinuity.camera.streamActive ? 'aktif' : 'mati'} / track {runtime.pipelineContinuity.camera.trackState} / frame time maju {runtime.pipelineContinuity.camera.videoTimeAdvanceCount}</span>
							<span>Worker: {runtime.pipelineContinuity.camera.workerReady ? 'ready' : 'belum siap'} / post {runtime.pipelineContinuity.camera.workerFramesPosted} / diterima {runtime.pipelineContinuity.camera.workerFramesReceived} / hasil {runtime.pipelineContinuity.camera.workerResults} / stale {runtime.pipelineContinuity.camera.staleWorkerFrames + runtime.pipelineContinuity.camera.staleWorkerResults}</span>
						{/if}
						{#if runtime.pipelineContinuity.display}
							<span>Display: focused {runtime.pipelineContinuity.display.focused} / snapshot diterima {runtime.pipelineContinuity.display.acceptedSnapshotCount} / ditolak {runtime.pipelineContinuity.display.rejectedSnapshotCount} / terakhir {runtime.pipelineContinuity.display.lastSnapshotAgeMs?.toFixed(0) ?? '—'} ms / render {runtime.pipelineContinuity.display.rendererFps} FPS</span>
						{/if}
					</div>
					<div class="mt-2 overflow-x-auto">
						<table class="w-full min-w-[520px] text-left text-[11px]">
							<thead class="text-neutral-500"><tr><th class="py-1 font-medium">Tahap</th><th class="py-1 font-medium">Hz</th><th class="py-1 font-medium">Celah terakhir / maks.</th><th class="py-1 font-medium">Sampel / gap ≥250 ms</th></tr></thead>
							<tbody class="divide-y divide-neutral-100">
								{#each Object.entries(runtime.pipelineContinuity.stages) as [stage, metric] (stage)}
									<tr><td class="py-1 font-mono">{stage}</td><td class="py-1 tabular">{metric.rateHz.toFixed(1)}</td><td class="py-1 tabular">{metric.lastGapMs?.toFixed(1) ?? '—'} / {metric.maxGapMs.toFixed(1)} ms</td><td class="py-1 tabular">{metric.eventCount} / {metric.gapCount}</td></tr>
								{/each}
							</tbody>
						</table>
					</div>
				</section>
			{/if}

			<div class="mt-4">
				<h3 class="text-sm font-semibold">Pemeriksaan asset lokal</h3>
				<ul class="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2" data-testid="diagnostics-assets">
					{#each runtime.assetChecks as asset (asset.url)}
						<li class="flex items-center justify-between gap-2 border-b border-neutral-100 py-1">
							<span>{asset.label} <span class="font-mono text-neutral-500">{asset.url}</span></span>
							<Badge variant={asset.ok ? 'success' : 'error'}>{asset.ok ? 'Ada' : 'Hilang'}</Badge>
						</li>
					{/each}
				</ul>
			</div>

			<div class="mt-4">
				<h3 class="text-sm font-semibold">Log internal operator ({runtime.internalLog.length} entri)</h3>
				{#if runtime.internalLog.length === 0}
					<p class="mt-1 text-xs text-neutral-600">Belum ada log internal pada sesi ini.</p>
				{:else}
					<div class="mt-2 max-h-64 overflow-auto border border-neutral-200">
						<table class="w-full text-left text-xs">
							<thead class="sticky top-0 bg-neutral-100 text-neutral-600">
								<tr>
									<th class="px-2 py-1 font-medium">#</th>
									<th class="px-2 py-1 font-medium">Waktu</th>
									<th class="px-2 py-1 font-medium">Level</th>
									<th class="px-2 py-1 font-medium">Kode</th>
									<th class="px-2 py-1 font-medium">State</th>
								</tr>
							</thead>
							<tbody>
								{#each [...runtime.internalLog].reverse() as entry (entry.seq)}
									<tr class="border-t border-neutral-100">
										<td class="px-2 py-1 tabular text-neutral-500">{entry.seq}</td>
										<td class="px-2 py-1 tabular">{formatLogTime(entry.at)}</td>
										<td class="px-2 py-1">{entry.level}</td>
										<td class="px-2 py-1 font-mono">{entry.code}</td>
										<td class="px-2 py-1">{entry.state ?? '-'}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</div>
		</div>
	</section>
</div>
