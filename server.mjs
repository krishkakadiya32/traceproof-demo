import { configuredLedger } from './demo/ledger.mjs';
import { trial } from './demo/trial.mjs';
import { enquiries } from './demo/enquiry.mjs';
import http from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog, serve } from './assets.mjs';
import { calculator } from './demo/pool.mjs';
import { readSelection, error } from './demo/request.mjs';

function reply(res, status, data) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) return res.destroy();
  const body = JSON.stringify(data);
  if ([429, 503].includes(status)) res.setHeader('Retry-After', '2');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

// A shared budget avoids keeping visitor identifiers or trusting proxy addresses.
export function budget(clock = () => performance.now()) {
  let balance = 16,
    last = clock();
  return () => {
    const now = clock();
    balance = Math.min(16, balance + (now - last) * 0.005);
    last = now;
    if (balance < 1) return false;
    balance--;
    return true;
  };
}

export function createService({
  env = process.env,
  ledger = configuredLedger(env),
  contact = enquiries(env),
} = {}) {
  const limits = new Map();
  function admit(key, max, windowMs) {
    const now = Date.now();
    for (const [id, row] of limits) if (row.until <= now) limits.delete(id);
    if (!limits.has(key)) {
      if (limits.size >= 512) return false;
      limits.set(key, { count: 0, until: now + windowMs });
    }
    return ++limits.get(key).count <= max;
  }
  const assets = catalog(),
    pool = calculator(),
    allow = budget();
  const server = http.createServer(
    {
      maxHeaderSize: 8192,
      headersTimeout: 10000,
      requestTimeout: 15000,
      keepAliveTimeout: 5000,
      connectionsCheckingInterval: 1000,
    },
    async (req, res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      );
      try {
        const path = req.url.split('?')[0];
        if (req.method === 'GET' || req.method === 'HEAD') {
          if (path === '/availability')
            return reply(res, 200, {
              trial: ledger?.ready ? await ledger.ready() : Boolean(ledger),
              contact: contact.publicInfo,
            });
          if (path === '/health') return reply(res, 200, { status: 'ok' });
          const asset = assets.get(path);
          if (asset) return await serve(req, res, asset);
        }
        const custom = ['/trial/status', '/trial/solve', '/trial/check'].includes(req.url);
        const enquiry = ['/enquiry', '/enquiry/start'].includes(req.url);
        if (req.method !== 'POST' || !(custom || enquiry || req.url === '/plan' || req.url === '/replay'))
          throw error(404, 'Page unavailable.');
        if (!allow()) throw error(429, 'Please pause for a moment, then try again.');
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        if (custom || enquiry) {
          if (
            req.headers['sec-fetch-site'] &&
            !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])
          )
            throw error(403, 'Open this form on TRACEPROOF.');
          const ip = req.socket.remoteAddress;
          if (
            !admit(
              (enquiry ? req.url : 'trial') + ip,
              enquiry ? (req.url === '/enquiry' ? 5 : 15) : 60,
              60000
            )
          )
            throw error(429, 'Too many requests. Wait a minute before trying again.');
          return reply(
            res,
            200,
            custom ? await trial(req, ledger, pool, controller.signal) : await contact.handle(req)
          );
        }
        const input = await readSelection(req, req.url.slice(1));
        const result = await pool.run(input, controller.signal);
        reply(res, 200, result);
      } catch (e) {
        if (!req.complete && !res.headersSent) res.setHeader('Connection', 'close');
        reply(res, e.status || 500, {
          error: e.status ? e.message : 'The demonstration is unavailable. Please retry.',
        });
      }
    }
  );
  server.maxConnections = 96;
  server.maxRequestsPerSocket = 100;
  server.setTimeout(30000);
  server.once('close', () => {
    ledger?.close?.();
    void pool.close();
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3093);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid PORT');
  const host = process.env.DEMO_BIND === '0.0.0.0' ? '0.0.0.0' : '127.0.0.1';
  const server = createService();
  server.listen(port, host, () =>
    console.log('TRACEPROOF demo listening on http://' + host + ':' + server.address().port)
  );
  function shutdown() {
    server.close();
    setTimeout(() => server.closeAllConnections(), 6000).unref();
  }
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
