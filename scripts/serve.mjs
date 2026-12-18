// Local production server for the offline event laptop.
// Serves ./build on 127.0.0.1 only and falls back to index.html for SPA routes.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../build', import.meta.url)));
const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 4173);

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.wasm': 'application/wasm',
	'.task': 'application/octet-stream',
	'.woff2': 'font/woff2',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon',
	'.wav': 'audio/wav',
	'.mp3': 'audio/mpeg',
	'.ogg': 'audio/ogg',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.txt': 'text/plain; charset=utf-8',
	'.map': 'application/json; charset=utf-8'
};

if (!existsSync(join(root, 'index.html'))) {
	console.error(`Build not found at ${root}. Run "pnpm build" first.`);
	process.exit(1);
}

const server = createServer((req, res) => {
	if (req.method !== 'GET' && req.method !== 'HEAD') {
		res.writeHead(405, { Allow: 'GET, HEAD' });
		res.end('Method Not Allowed');
		return;
	}

	let pathname;
	try {
		pathname = decodeURIComponent(new URL(req.url ?? '/', `http://${host}`).pathname);
	} catch {
		res.writeHead(400);
		res.end('Bad Request');
		return;
	}

	const relative = normalize(pathname).replace(/^([/\\])+/, '');
	const candidate = resolve(root, relative);
	if (candidate !== root && !candidate.startsWith(root + sep)) {
		res.writeHead(403);
		res.end('Forbidden');
		return;
	}

	const isFile = existsSync(candidate) && statSync(candidate).isFile();
	const looksLikeAsset = extname(relative) !== '';
	let filePath = candidate;

	if (!isFile) {
		if (looksLikeAsset) {
			res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
			res.end('Not Found');
			return;
		}
		// SPA fallback: /operator, /display and any nested route reload.
		filePath = join(root, 'index.html');
	}

	const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
	const headers = {
		'Content-Type': type,
		'Cache-Control': 'no-cache',
		'X-Content-Type-Options': 'nosniff'
	};
	const stat = statSync(filePath);
	headers['Content-Length'] = String(stat.size);
	res.writeHead(200, headers);
	if (req.method === 'HEAD') {
		res.end();
		return;
	}
	createReadStream(filePath).pipe(res);
});

server.listen(port, host, () => {
	console.log(`Ignite Operator: http://${host}:${port}/operator`);
	console.log(`Ceremony Display: http://${host}:${port}/display`);
	console.log('Press Ctrl+C to stop.');
});
