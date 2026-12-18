// MediaPipe Hand Landmarker module worker.
// Served as a static module so the app build stays small and reliable on 8 GB machines.
// It loads the local MediaPipe bundle and WASM files; no CDN or network origin is used.

const WASM_PATH = '/mediapipe/wasm';
const MODEL_PATH = '/models/hand_landmarker.task';
const TASKS_VISION_URL = '/mediapipe/tasks-vision/vision_bundle.mjs';

let tasksVisionPromise = null;
function loadTasksVision() {
	if (!tasksVisionPromise) {
		tasksVisionPromise = import(/* @vite-ignore */ TASKS_VISION_URL);
	}
	return tasksVisionPromise;
}

let landmarker = null;
let filesetPromise = null;
let delegate = 'CPU';
let activeGeneration = 0;
let lastTimestampMs = -1;
let config = {
	numHands: 2,
	minHandDetectionConfidence: 0.5,
	minHandPresenceConfidence: 0.5,
	minTrackingConfidence: 0.5,
	preferGpu: true
};

function post(message) {
	self.postMessage(message);
}

function disposeLandmarker() {
	if (landmarker) {
		try {
			landmarker.close();
		} catch {
			// ignore close errors during teardown
		}
		landmarker = null;
	}
}

function getFileset() {
	// Module workers cannot use importScripts; the ES module WASM loader sets globalThis.ModuleFactory.
	if (!filesetPromise) {
		filesetPromise = loadTasksVision().then((vision) =>
			vision.FilesetResolver.forVisionTasks(WASM_PATH, true)
		);
	}
	return filesetPromise;
}

async function createLandmarker(wanted) {
	const fileset = await getFileset();
	const vision = await loadTasksVision();
	return vision.HandLandmarker.createFromOptions(fileset, {
		baseOptions: {
			modelAssetPath: MODEL_PATH,
			delegate: wanted
		},
		runningMode: 'VIDEO',
		numHands: config.numHands,
		minHandDetectionConfidence: config.minHandDetectionConfidence,
		minHandPresenceConfidence: config.minHandPresenceConfidence,
		minTrackingConfidence: config.minTrackingConfidence
	});
}

async function handleInit(generation, nextConfig) {
	activeGeneration = generation;
	config = nextConfig;
	lastTimestampMs = -1;
	disposeLandmarker();

	let fallbackReason;
	try {
		if (config.preferGpu) {
			try {
				landmarker = await createLandmarker('GPU');
				delegate = 'GPU';
			} catch (gpuError) {
				fallbackReason = gpuError instanceof Error ? gpuError.message : String(gpuError);
				landmarker = await createLandmarker('CPU');
				delegate = 'CPU';
			}
		} else {
			fallbackReason = 'WebGL2 tidak tersedia; langsung memakai CPU delegate.';
			landmarker = await createLandmarker('CPU');
			delegate = 'CPU';
		}
	} catch (error) {
		landmarker = null;
		post({
			type: 'fault',
			generation,
			message: `Gagal memuat model hand tracking: ${error instanceof Error ? error.message : String(error)}`,
			fatal: true
		});
		return;
	}

	post({ type: 'ready', generation, delegate, fallbackReason });
}

async function handleOptions(next) {
	config = { ...config, ...next };
	if (!landmarker) return;
	try {
		await landmarker.setOptions({
			numHands: config.numHands,
			minHandDetectionConfidence: config.minHandDetectionConfidence,
			minHandPresenceConfidence: config.minHandPresenceConfidence,
			minTrackingConfidence: config.minTrackingConfidence
		});
	} catch (error) {
		post({
			type: 'fault',
			generation: activeGeneration,
			message: `Gagal memperbarui opsi tracking: ${error instanceof Error ? error.message : String(error)}`,
			fatal: false
		});
	}
}

function toRawHands(result) {
	return result.landmarks.map((landmarks, index) => {
		const category = result.handedness?.[index]?.[0] ?? result.handednesses?.[index]?.[0];
		return {
			landmarks: landmarks.map((p) => ({ x: p.x, y: p.y, z: p.z })),
			handednessLabel: category?.categoryName,
			handednessScore: category?.score ?? 0
		};
	});
}

async function handleFrame(generation, captureTimestampMs, bitmap) {
	try {
		if (!landmarker || generation !== activeGeneration) {
			post({
				type: 'result',
				generation,
				captureTimestampMs,
				inferenceMs: 0,
				hands: []
			});
			return;
		}

		const run = (engine) => {
			const timestampForModel = Math.max(captureTimestampMs, lastTimestampMs + 1);
			lastTimestampMs = timestampForModel;
			const startedAt = performance.now();
			const result = engine.detectForVideo(bitmap, timestampForModel);
			const inferenceMs = performance.now() - startedAt;
			return { hands: toRawHands(result), inferenceMs };
		};

		let output;
		try {
			output = run(landmarker);
		} catch (inferenceError) {
			if (delegate === 'GPU') {
				// Inference-time GPU failure: rebuild with CPU once and retry this frame.
				const reason =
					inferenceError instanceof Error ? inferenceError.message : String(inferenceError);
				try {
					disposeLandmarker();
					landmarker = await createLandmarker('CPU');
					delegate = 'CPU';
					lastTimestampMs = -1;
					post({ type: 'delegate', generation, delegate, fallbackReason: reason });
					output = run(landmarker);
				} catch (cpuError) {
					post({
						type: 'fault',
						generation,
						message: `Inference gagal pada GPU dan CPU: ${cpuError instanceof Error ? cpuError.message : String(cpuError)}`,
						fatal: true
					});
					return;
				}
			} else {
				throw inferenceError;
			}
		}

		post({
			type: 'result',
			generation,
			captureTimestampMs,
			inferenceMs: output.inferenceMs,
			hands: output.hands
		});
	} catch (error) {
		post({
			type: 'fault',
			generation,
			message: `Inference gagal: ${error instanceof Error ? error.message : String(error)}`,
			fatal: true
		});
	} finally {
		bitmap.close();
	}
}

self.onmessage = (event) => {
	const message = event.data;
	if (message.type === 'init') {
		void handleInit(message.generation, message.config);
	} else if (message.type === 'options') {
		void handleOptions(message.config);
	} else if (message.type === 'frame') {
		post({
			type: 'frame-received',
			generation: message.generation,
			captureTimestampMs: message.captureTimestampMs
		});
		void handleFrame(message.generation, message.captureTimestampMs, message.bitmap);
	} else if (message.type === 'dispose') {
		disposeLandmarker();
		landmarker = null;
		activeGeneration = 0;
	}
};
