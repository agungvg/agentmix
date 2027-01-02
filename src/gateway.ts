// Local LLM gateway: an agent that ignores proxy env vars (Hermes does —
// proven 2027-01-02: dead ALL_PROXY/HTTPS_PROXY still answered direct)
// can still be routed through the mixnet by pointing its provider
// base_url at this loopback server. Every forwarded request goes through
// the SOCKS5 tunnel via socksFetch; there is no direct path. If the
// tunnel is down, requests fail — they never fall back to clearnet.
//
// The upstream API key can be injected from an env var so the agent only
// ever holds a dummy local key. Keys are never logged.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { socksFetch, type SocksResponse } from './socks.js';

export const EXIT_IP_URL = 'https://checkip.amazonaws.com';
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const STRIP_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'accept-encoding',
]);
const STRIP_RESPONSE_HEADERS = new Set([
  'connection',
  'content-length',
  'transfer-encoding',
  'content-encoding',
]);

export type GatewayFetch = (
  url: string,
  socksHost: string,
  socksPort: number,
  opts: { method?: string; headers?: Record<string, string>; body?: Buffer; timeoutMs?: number },
) => Promise<SocksResponse>;

export interface GatewayOptions {
  /** Upstream origin, e.g. https://integrate.api.nvidia.com */
  upstream: string;
  socksHost: string;
  socksPort: number;
  timeoutMs?: number;
  /** When set, Authorization: Bearer <value> replaces the incoming one. */
  upstreamApiKey?: string;
  /** Local bearer token the agent must present. Required in practice:
   *  createGatewayServer refuses to run without one (Sun audit High —
   *  an unauthenticated loopback gateway lets any local process/browser
   *  page spend the injected upstream key). */
  localToken: string;
  /** Injectable for tests; defaults to the real SOCKS5 fetch. */
  fetchFn?: GatewayFetch;
  log?: (line: string) => void;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (d: Buffer) => {
      total += d.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error(`request body exceeded ${MAX_BODY_BYTES} bytes`));
        return;
      }
      chunks.push(d);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * Finding 5 (Sun audit): the local web/gateway surface must not be usable
 * for path traversal or open-proxy tricks. Only origin-form paths are
 * accepted: no absolute-form URLs, no protocol-relative //host, no
 * backslashes, no encoded traversal (%2e, %2f, %5c) or .. segments.
 */
export function isSafeGatewayPath(path: string): boolean {
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  if (path.includes('\\') || /[\r\n]/.test(path)) return false;
  const lower = path.toLowerCase();
  if (lower.includes('%2e') || lower.includes('%2f') || lower.includes('%5c')) return false;
  const pathname = path.split('?')[0];
  const segs = pathname.split('/');
  // '@evil' as first segment is a userinfo/host-confusion trick in some
  // URL parsers — never a legitimate LLM API path.
  if (segs[1]?.startsWith('@')) return false;
  return !segs.some((seg) => seg === '..' || seg === '.');
}

/** Listen on loopback only — never a non-localhost interface. */
export function listenGateway(server: Server, port: number): Promise<void> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.reject(new Error(`invalid gateway listen port: ${port}`));
  }
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
}

function sendJson(res: ServerResponse, status: number, obj: unknown): void {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': body.length });
  res.end(body);
}

function tokenOk(req: IncomingMessage, want: string): boolean {
  const auth = req.headers['authorization'] ?? '';
  const got = auth.startsWith('Bearer ') ? auth.slice(7) : (req.headers['x-api-key'] as string | undefined) ?? '';
  const a = Buffer.from(got); const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createGatewayServer(opts: GatewayOptions): Server {
  if (!opts.localToken || opts.localToken.length < 8) {
    throw new Error('gateway requires a localToken (>=8 chars) — refusing an unauthenticated local gateway');
  }
  const upstream = new URL(opts.upstream);
  if (upstream.protocol !== 'https:' && upstream.hostname !== '127.0.0.1' && upstream.hostname !== 'localhost') {
    throw new Error(`gateway upstream must be https (got ${opts.upstream})`);
  }
  if (upstream.username || upstream.password) {
    throw new Error('gateway upstream must not contain userinfo (@host confusion)');
  }
  const fetchFn = opts.fetchFn ?? socksFetch;
  const log = opts.log ?? ((line: string) => process.stderr.write(line + '\n'));

  return createServer(async (req, res) => {
    const started = Date.now();
    const path = req.url ?? '/';
    try {
      if (!isSafeGatewayPath(path)) {
        sendJson(res, 400, { error: { message: 'agentmix gateway: unsafe path', type: 'gateway_error' } });
        log(`${req.method} ${path} -> 400 unsafe-path`);
        return;
      }
      const host = (req.headers['host'] ?? '').toLowerCase();
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
        sendJson(res, 403, { error: { message: 'agentmix gateway: bad Host', type: 'gateway_error' } });
        log(`${req.method} ${path} -> 403 bad-host`);
        return;
      }
      if (req.method === 'GET' && path === '/healthz') {
        sendJson(res, 200, { ok: true, via: 'nym-mixnet' });
        return;
      }
      if (!tokenOk(req, opts.localToken)) {
        sendJson(res, 401, { error: { message: 'agentmix gateway: local token required', type: 'gateway_error' } });
        log(`${req.method} ${path} -> 401 no-local-token`);
        return;
      }
      if (req.method === 'GET' && path === '/exit-ip') {
        const ipRes = await fetchFn(EXIT_IP_URL, opts.socksHost, opts.socksPort, {
          timeoutMs: opts.timeoutMs,
        });
        sendJson(res, 200, { exitIp: ipRes.body.toString('utf8').trim(), ttfbMs: ipRes.ttfbMs });
        log(`GET /exit-ip -> ${ipRes.status} ${Date.now() - started}ms`);
        return;
      }
      const body = await readBody(req);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined || STRIP_REQUEST_HEADERS.has(k.toLowerCase())) continue;
        headers[k] = Array.isArray(v) ? v.join(', ') : v;
      }
      if (opts.upstreamApiKey) headers['authorization'] = `Bearer ${opts.upstreamApiKey}`;
      const targetUrl = new URL(path, upstream.origin);
      if (targetUrl.origin !== upstream.origin || targetUrl.username || targetUrl.password) {
        sendJson(res, 400, { error: { message: 'agentmix gateway: target host mismatch', type: 'gateway_error' } });
        log(`${req.method} ${path} -> 400 target-host-mismatch`);
        return;
      }
      const target = targetUrl.toString();
      const upstreamRes = await fetchFn(target, opts.socksHost, opts.socksPort, {
        method: req.method ?? 'GET',
        headers,
        body: body.length > 0 ? body : undefined,
        timeoutMs: opts.timeoutMs,
      });
      const outHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        if (!STRIP_RESPONSE_HEADERS.has(k.toLowerCase())) outHeaders[k] = v;
      }
      outHeaders['content-length'] = String(upstreamRes.body.length);
      outHeaders['x-agentmix-via'] = 'nym-mixnet';
      res.writeHead(upstreamRes.status, outHeaders);
      res.end(upstreamRes.body);
      log(`${req.method} ${path} -> ${upstreamRes.status} ${Date.now() - started}ms`);
    } catch (e) {
      const message = (e as Error).message;
      log(`${req.method} ${path} -> 502 ${Date.now() - started}ms (${message})`);
      if (!res.headersSent) {
        sendJson(res, 502, { error: { message: `agentmix gateway: ${message}`, type: 'gateway_error' } });
      } else {
        res.destroy();
      }
    }
  });
}
