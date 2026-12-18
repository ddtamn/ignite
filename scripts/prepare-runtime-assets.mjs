// Prepares all runtime assets locally: MediaPipe WASM + model, Inter font, and CC0 SFX.
// Run once after "pnpm install": pnpm assets:prepare
import { createHash } from 'node:crypto';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifestPath = join(root, 'scripts', 'runtime-assets.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

const staticDir = join(root, 'static');
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const wasmDest = join(staticDir, 'mediapipe', 'wasm');
const modelDest = join(staticDir, 'models', manifest.model.file);
const fontsDest = join(staticDir, 'fonts');
const audioDest = join(staticDir, 'audio');

for (const dir of [wasmDest, dirname(modelDest), fontsDest, audioDest]) {
	mkdirSync(dir, { recursive: true });
}

function sha256(buffer) {
	return createHash('sha256').update(buffer).digest('hex');
}

// 1. MediaPipe JS bundle + WASM files
const tasksVisionDest = join(staticDir, 'mediapipe', 'tasks-vision');
mkdirSync(tasksVisionDest, { recursive: true });
const tasksVisionSrc = join(
	root,
	'node_modules',
	'@mediapipe',
	'tasks-vision',
	'vision_bundle.mjs'
);
if (!existsSync(tasksVisionSrc)) {
	throw new Error(`Missing MediaPipe bundle: ${tasksVisionSrc}. Run pnpm install first.`);
}
copyFileSync(tasksVisionSrc, join(tasksVisionDest, 'vision_bundle.mjs'));
console.log('Copied MediaPipe vision_bundle.mjs.');

const wasmFiles = [
	'vision_wasm_internal.js',
	'vision_wasm_internal.wasm',
	'vision_wasm_module_internal.js',
	'vision_wasm_module_internal.wasm'
];
for (const file of wasmFiles) {
	const src = join(wasmSrc, file);
	if (!existsSync(src)) {
		throw new Error(`Missing MediaPipe WASM file: ${src}. Run pnpm install first.`);
	}
	copyFileSync(src, join(wasmDest, file));
}
console.log(`Copied ${wasmFiles.length} MediaPipe WASM files.`);

// 2. Hand Landmarker model
async function ensureModel() {
	if (existsSync(modelDest)) {
		const data = readFileSync(modelDest);
		const hash = sha256(data);
		if (manifest.model.sha256 !== 'PENDING' && hash !== manifest.model.sha256) {
			throw new Error(
				`Model checksum mismatch. Expected ${manifest.model.sha256}, got ${hash}. Delete ${modelDest} and rerun.`
			);
		}
		console.log(`Model present (${data.length} bytes, sha256 ${hash.slice(0, 16)}…).`);
		return;
	}
	console.log(`Downloading model from ${manifest.model.source} ...`);
	const response = await fetch(manifest.model.source);
	if (!response.ok) {
		throw new Error(`Model download failed: HTTP ${response.status}`);
	}
	const data = Buffer.from(await response.arrayBuffer());
	if (data.length !== manifest.model.size) {
		throw new Error(`Model size mismatch: expected ${manifest.model.size}, got ${data.length}.`);
	}
	const hash = sha256(data);
	if (manifest.model.sha256 !== 'PENDING' && hash !== manifest.model.sha256) {
		throw new Error(`Model checksum mismatch. Expected ${manifest.model.sha256}, got ${hash}.`);
	}
	writeFileSync(modelDest, data);
	console.log(`Model saved (${data.length} bytes, sha256 ${hash}).`);
	if (manifest.model.sha256 === 'PENDING') {
		console.warn('Update scripts/runtime-assets.json with this sha256 and commit it.');
	}
}
await ensureModel();

// 3. Inter variable font (local, SIL OFL)
const fontPkgDir = join(root, 'node_modules', '@fontsource-variable', 'inter');
const fontSrc = join(fontPkgDir, manifest.font.sourceFile);
if (!existsSync(fontSrc)) {
	throw new Error(`Missing Inter font file: ${fontSrc}. Run pnpm install first.`);
}
copyFileSync(fontSrc, join(fontsDest, manifest.font.targetFile));
for (const licenseName of ['LICENSE', 'LICENSE.txt']) {
	const licenseSrc = join(fontPkgDir, licenseName);
	if (existsSync(licenseSrc)) {
		copyFileSync(licenseSrc, join(fontsDest, 'Inter-LICENSE.txt'));
		break;
	}
}
writeFileSync(
	join(fontsDest, 'README.md'),
	`# Inter font\n\n- File: \`${manifest.font.targetFile}\` (Inter Variable, latin subset, weight 100-900)\n- Source: ${manifest.font.source} (package \`${manifest.font.package}\`)\n- License: ${manifest.font.license} (see \`Inter-LICENSE.txt\`)\n- Prepared locally by \`scripts/prepare-runtime-assets.mjs\`. No CDN at runtime.\n`
);
console.log('Copied Inter variable font.');

// 4. Local SFX, synthesized for this project (CC0)
const SAMPLE_RATE = 44100;

function writeWav(file, samples) {
	const dataSize = samples.length * 2;
	const buffer = Buffer.alloc(44 + dataSize);
	buffer.write('RIFF', 0);
	buffer.writeUInt32LE(36 + dataSize, 4);
	buffer.write('WAVE', 8);
	buffer.write('fmt ', 12);
	buffer.writeUInt32LE(16, 16);
	buffer.writeUInt16LE(1, 20);
	buffer.writeUInt16LE(1, 22);
	buffer.writeUInt32LE(SAMPLE_RATE, 24);
	buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
	buffer.writeUInt16LE(2, 32);
	buffer.writeUInt16LE(16, 34);
	buffer.write('data', 36);
	buffer.writeUInt32LE(dataSize, 40);
	for (let i = 0; i < samples.length; i++) {
		const clamped = Math.max(-1, Math.min(1, samples[i]));
		buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
	}
	writeFileSync(join(audioDest, file), buffer);
}

function render(durationSec, fn) {
	const length = Math.floor(durationSec * SAMPLE_RATE);
	const out = new Float32Array(length);
	for (let i = 0; i < length; i++) {
		out[i] = fn(i / SAMPLE_RATE, i / length, i);
	}
	return out;
}

function sine(freq, t) {
	return Math.sin(2 * Math.PI * freq * t);
}

function envAd(t, attack, decay) {
	if (t < 0) return 0;
	if (t < attack) return t / attack;
	return Math.exp(-(t - attack) / decay);
}

function envAsr(t, total, attack, release) {
	if (t < attack) return t / attack;
	if (t > total - release) return Math.max(0, (total - t) / release);
	return 1;
}

// Soft descending/ascending tones with natural decay, no clicks at edges.
writeWav(
	'zone-enter.wav',
	render(
		0.18,
		(t) => 0.35 * envAd(t, 0.008, 0.055) * (0.6 * sine(659.25, t) + 0.4 * sine(987.77, t))
	)
);
writeWav(
	'zone-exit.wav',
	render(0.2, (t) => 0.28 * envAd(t, 0.01, 0.07) * (0.7 * sine(523.25, t) + 0.3 * sine(392.0, t)))
);
writeWav(
	'hold-complete.wav',
	render(0.55, (t, _p, i) => {
		const e = envAsr(t, 0.55, 0.02, 0.35);
		const glide = 1 + 0.02 * Math.min(1, i / (0.55 * SAMPLE_RATE));
		return (
			0.26 *
			e *
			(0.5 * sine(440 * glide, t) + 0.3 * sine(554.37 * glide, t) + 0.2 * sine(659.25 * glide, t))
		);
	})
);
writeWav(
	'countdown-tick.wav',
	render(0.12, (t) => {
		const body = 0.55 * envAd(t, 0.002, 0.028) * sine(196.0, t);
		const click = 0.25 * envAd(t, 0.001, 0.008) * sine(1800, t);
		return 0.7 * (body + click);
	})
);
{
	// Launch impact: sub-bass drop + low-passed noise sweep, no harsh transient.
	let noiseState = 0;
	let seed = 1337;
	const noise = () => {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		return (seed / 0xffffffff) * 2 - 1;
	};
	writeWav(
		'launch-impact.wav',
		render(2.0, (t) => {
			const fall = 78 * Math.exp(-t * 1.4) + 36;
			const phase = 2 * Math.PI * (78 / 1.4) * (1 - Math.exp(-t * 1.4)) + 36 * t;
			const bass = Math.sin(phase) * envAd(t, 0.015, 0.55);
			noiseState += 0.02 * (noise() - noiseState);
			const swell = Math.min(1, t / 0.25) * Math.exp(-Math.max(0, t - 0.25) / 0.6);
			return 0.55 * bass + 0.35 * noiseState * swell + (fall > 0 ? 0 : 0);
		})
	);
}
writeWav(
	'reveal.wav',
	render(3.0, (t, _p, i) => {
		const e = envAsr(t, 3.0, 0.35, 0.9);
		const slow = 1 + 0.003 * Math.sin(2 * Math.PI * 0.3 * t);
		return (
			0.22 *
			e *
			(0.36 * sine(220 * slow, t) +
				0.3 * sine(329.63 * slow, t) +
				0.22 * sine(440 * slow, t) +
				0.12 * sine(554.37 * slow, t)) *
			(1 + 0.04 * Math.sin((2 * Math.PI * 0.5 * i) / SAMPLE_RATE))
		);
	})
);

writeFileSync(
	join(audioDest, 'LICENSES.md'),
	`# Audio asset sources and licenses\n\nAll built-in sound effects are original waveforms synthesized for Ignite by \`scripts/prepare-runtime-assets.mjs\` (deterministic WAV generation, no third-party samples). They are released as CC0 1.0 Universal (public domain dedication): https://creativecommons.org/publicdomain/zero/1.0/\n\n| File | Cue | Duration | Source | License |\n|------|-----|----------|--------|---------|\n| zone-enter.wav | Hand enters a valid zone | 0.18 s | Synthesized in this repository | CC0 1.0 |\n| zone-exit.wav | Hand leaves a zone | 0.20 s | Synthesized in this repository | CC0 1.0 |\n| hold-complete.wav | Hold duration complete | 0.55 s | Synthesized in this repository | CC0 1.0 |\n| countdown-tick.wav | One countdown step | 0.12 s | Synthesized in this repository | CC0 1.0 |\n| launch-impact.wav | Launch sequence impact | 2.00 s | Synthesized in this repository | CC0 1.0 |\n| reveal.wav | Reveal scene pad | 3.00 s | Synthesized in this repository | CC0 1.0 |\n\nFont: Inter Variable, SIL Open Font License 1.1 (see \`static/fonts/Inter-LICENSE.txt\`).\nModel: MediaPipe Hand Landmarker, see \`THIRD_PARTY_NOTICES.md\`.\n`
);
console.log(
	`Wrote ${statSync(join(audioDest, 'LICENSES.md')).size > 0 ? 6 : 0} local SFX files + LICENSES.md.`
);
