import { statSync, createReadStream, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

export const web = new URL('./public/', import.meta.url);
export const cache = new URL('./.cache/', import.meta.url);
export const files = [
  'index.html',
  'demo.html',
  'decision.html',
  'professional.html',
  'business.css',
  'decision.js',
  'professional.js',
  'custom-report.js',
  'ribbon.svg',
  'brand.css',
  'site.css',
  'site.js',
  'terrain.js',
  'terrain.webp',
  'style.css',
  'app.js',
  'markets.js',
  'reports.js',
  'reports.css',
  'snapshot.js',
  'publication.js',
  'workbook.js',
  'vendor/pdf-lib.js',
  'vendor/fflate.js',
  'line.js',
  'favicon.svg',
  'inter.woff2',
  'plex.woff2',
  'us.webp',
  'uk.webp',
  'vendor/three.core.min.js',
  'vendor/three.module.min.js',
  'vendor/RoomEnvironment.js',
  'vendor/RoundedBoxGeometry.js',
  'TRACEPROOF.mp4',
  'film.vtt',
  'brochure-US.pdf',
  'brochure-UK.pdf',
];
const mime = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  woff2: 'font/woff2',
  mp4: 'video/mp4',
  pdf: 'application/pdf',
  vtt: 'text/vtt; charset=utf-8',
};
export const compressible = (file) => /\.(html|css|js|vtt|svg)$/.test(file);
export const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function catalog() {
  const map = new Map();
  for (const file of files) {
    const path = new URL(file, web);
    const ext = file.split('.').pop();
    const { size, mtimeMs } = statSync(path);
    const short = compressible(file);
    const key = short ? hash(readFileSync(path)) : size + '-' + Math.floor(mtimeMs);
    const formats = {};
    if (short)
      for (const coding of ['br', 'gzip']) {
        const variant = new URL(key + '.' + coding, cache);
        const stat = statSync(variant, { throwIfNoEntry: false });
        if (stat && stat.size < size) formats[coding] = { path: variant, size: stat.size };
      }
    const ttl = ext === 'html' ? 'no-cache' : short ? 'public, max-age=300' : 'public, max-age=86400';
    map.set('/' + file, { path, size, formats, short, ttl, type: mime[ext], tag: 'W/"' + key + '"' });
  }
  map.set('/', map.get('/index.html'));
  map.set('/decision', map.get('/decision.html'));
  map.set('/professional', map.get('/professional.html'));
  map.set('/demo', map.get('/demo.html'));
  map.set('/demo/', map.get('/demo.html'));
  return map;
}

function encoding(accept, variants) {
  const q = new Map();
  for (const part of (accept || '').toLowerCase().split(',')) {
    const [name, ...params] = part.split(';');
    const weight = params.find((p) => p.trim().startsWith('q='));
    q.set(name.trim(), weight ? Number(weight.split('=')[1]) : 1);
  }
  let best,
    quality = 0;
  for (const choice of Object.keys(variants)) {
    const score = q.get(choice) ?? q.get('*') ?? 0;
    if (score > quality) {
      best = choice;
      quality = score;
    }
  }
  return best;
}

export function interval(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const first = Number(match[1]),
    last = Number(match[2]);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return;
  const start = match[1] ? first : Math.max(0, size - last);
  const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1;
  if (start > end) return;
  return { start, end };
}

export async function serve(req, res, entry) {
  const headers = { 'Content-Type': entry.type, 'Cache-Control': entry.ttl, ETag: entry.tag };
  if (entry.short) headers.Vary = 'Accept-Encoding';
  else headers['Accept-Ranges'] = 'bytes';
  if (req.headers['if-none-match']?.split(/,\s*/).includes(entry.tag)) {
    res.writeHead(304, headers);
    return res.end();
  }
  const coding = encoding(req.headers['accept-encoding'], entry.formats);
  const { path, size } = entry.formats[coding] || entry;
  if (coding) headers['Content-Encoding'] = coding;
  let region;
  if (!entry.short && req.method === 'GET' && req.headers.range && !req.headers['if-range']) {
    region = interval(req.headers.range, size);
    if (!region) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size });
      return res.end();
    }
    headers['Content-Range'] = 'bytes ' + region.start + '-' + region.end + '/' + size;
  }
  headers['Content-Length'] = region ? region.end - region.start + 1 : size;
  res.writeHead(region ? 206 : 200, headers);
  if (req.method === 'HEAD') return res.end();
  await pipeline(createReadStream(path, region), res);
}
