import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';
import { files, web, cache, hash, compressible } from './assets.mjs';

if (process.versions.node.split('.')[0] !== '24') throw Error('Use Node.js 24.');
mkdirSync(cache, { recursive: true });
let before = 0,
  after = 0;
for (const file of files) {
  const bytes = readFileSync(new URL(file, web));
  if (!bytes.length) throw Error('Missing asset ' + file);
  if (!compressible(file)) continue;
  const key = hash(bytes);
  const br = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 8 } });
  const gzip = gzipSync(bytes, { level: 9 });
  writeFileSync(new URL(key + '.br', cache), br);
  writeFileSync(new URL(key + '.gzip', cache), gzip);
  before += bytes.length;
  after += Math.min(bytes.length, br.length);
}
console.log(
  files.length + ' static assets present. Text assets ' + before + ' bytes, ' + after + ' with Brotli.'
);
