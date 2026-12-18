// Utility: repairs broken relative imports in kumo-svelte's published dist
// (e.g. "../../../../dist/utils/cn.js" -> correct package-relative path).
// Usage: node scripts/fix-kumo-imports.mjs <path-to-kumo-svelte-package>
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';

const pkgDir = resolve(process.argv[2] ?? 'node_modules/kumo-svelte');
const distDir = join(pkgDir, 'dist');
if (!existsSync(distDir)) {
	console.error(`dist folder not found in ${pkgDir}`);
	process.exit(1);
}

function walk(dir) {
	const out = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...walk(full));
		else if (['.js', '.svelte', '.mjs'].includes(extname(entry))) out.push(full);
	}
	return out;
}

function resolvesToFile(candidate) {
	if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
	for (const ext of ['.js', '.ts', '.svelte', '.json']) {
		if (existsSync(candidate + ext)) return candidate + ext;
	}
	for (const index of ['index.js', 'index.ts', 'index.svelte']) {
		const idx = join(candidate, index);
		if (existsSync(idx)) return idx;
	}
	return null;
}

const importRe = /(from\s+|import\s*\(\s*|import\s+)(['"])(\.{1,2}\/[^'"]+)\2/g;
let filesChanged = 0;
let specsChanged = 0;

for (const file of walk(distDir)) {
	const source = readFileSync(file, 'utf8');
	const dir = dirname(file);
	let changed = false;
	const next = source.replace(importRe, (whole, prefix, quote, spec) => {
		if (resolvesToFile(resolve(dir, spec))) return whole;
		const marker = '/dist/';
		const pos = spec.lastIndexOf(marker);
		if (pos === -1) return whole;
		const rest = spec.slice(pos + marker.length);
		const target = join(distDir, rest);
		if (!resolvesToFile(target)) return whole;
		let relativePath = relative(dir, target).split(sep).join('/');
		if (!relativePath.startsWith('.')) relativePath = `./${relativePath}`;
		if (extname(rest) && !relativePath.endsWith(extname(rest))) {
			// keep target as-is; target file has the exact extension in `rest`
		}
		changed = true;
		specsChanged += 1;
		return `${prefix}${quote}${relativePath}${quote}`;
	});
	if (changed) {
		writeFileSync(file, next);
		filesChanged += 1;
	}
}

console.log(`kumo-svelte import repair: ${specsChanged} specifiers in ${filesChanged} files.`);
