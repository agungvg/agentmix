// HTTP proxy bridge -> SOCKS5 (Nym). For agents that only speak HTTP proxy.
// CONNECT (https) and absolute-form http. Fail-closed: upstream only via SOCKS.
//
// Sun re-audit fix: this is NOT an open local proxy. A strong local token is
// required (Proxy-Authorization: Bearer <token> or Basic agentmix:<token>),
// listen is loopback-only, targets are locked (no private/loopback/metadata
// hosts, ports 80/443 only, optional host allowlist), credential headers are
// stripped unless the exact host is credential-allowlisted, and requests +
// auth failures are rate-limited per source address.
import http from 'node:http';
import net from 'node:net';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { socksConnect } from './socks.js';

export const MIN_BRIDGE_TOKEN_LENGTH = 32;
const CREDENTIAL_HEADERS = new Set([
  'proxy-authorization', 'proxy-connection', 'x-api-key', 'api-key',
  'x-goog-api-key', 'authorization', 'cookie',
]);
const HOP_HEADERS = new Set(['connection', 'keep-alive', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

export function generateBridgeToken() {
  return randomBytes(32).toString('hex');
}

export function assertStrongToken(token, label = 'bridge token') {
  if (typeof token !== 'string' || token.length < MIN_BRIDGE_TOKEN_LENGTH) {
    throw new Error(`${label} must be >= ${MIN_BRIDGE_TOKEN_LENGTH} chars — refusing an unauthenticated/weak local proxy`);
  }
  if (new Set(token).size < 8) {
    throw new Error(`${label} is too low-entropy (repeated chars) — generate one with generateBridgeToken()`);
  }
  return token;
}

function tokenEqual(got, want) {
  const a = Buffer.from(String(got ?? ''));
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

function proxyAuthOk(req, token) {
  const h = req.headers['proxy-authorization'] ?? '';
  if (h.startsWith('Bearer ')) return tokenEqual(h.slice(7), token);
  if (h.startsWith('Basic ')) {
    let decoded = '';
    try { decoded = Buffer.from(h.slice(6), 'base64').toString('utf8'); } catch { return false; }
    const idx = decoded.indexOf(':');
    return idx >= 0 && tokenEqual(decoded.slice(idx + 1), token);
  }
  return false;
}

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h.startsWith('fe80:') || h.startsWith('fc') || h.startsWith('fd')) return true;
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    if (a === 0 || a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224) return true;
  }
  return false;
}

function hostAllowed(hostname, allowedHosts) {
  if (!allowedHosts?.length) return true;
  const h = hostname.toLowerCase();
  return allowedHosts.some((p) => {
    const pat = String(p).toLowerCase();
    return pat.startsWith('*.') ? h.endsWith(pat.slice(1)) && h !== pat.slice(2) : h === pat;
  });
}

/** Target lock: public host, port 80/443, optional allowlist. Throws on lock violation. */
export function assertBridgeTarget(hostname, port, allowedHosts) {
  if (!hostname || /[\s/@\\]/.test(hostname)) throw new Error(`bridge target lock: bad host ${hostname}`);
  if (port !== 80 && port !== 443) throw new Error(`bridge target lock: port ${port} not allowed (80/443 only)`);
  if (isPrivateHost(hostname)) throw new Error(`bridge target lock: private/loopback/metadata host refused: ${hostname}`);
  if (!hostAllowed(hostname, allowedHosts)) throw new Error(`bridge target lock: host not in allowlist: ${hostname}`);
}

class RateLimiter {
  constructor({ windowMs = 60_000, max = 120, authMax = 10 } = {}) {
    this.windowMs = windowMs; this.max = max; this.authMax = authMax;
    this.buckets = new Map();
  }
  #bucket(key) {
    const now = Date.now();
    let b = this.buckets.get(key);
    if (!b || now - b.start >= this.windowMs) { b = { start: now, req: 0, auth: 0 }; this.buckets.set(key, b); }
    if (this.buckets.size > 1024) { // bound memory under source churn
      for (const [k, v] of this.buckets) if (now - v.start >= this.windowMs) this.buckets.delete(k);
    }
    return b;
  }
  /** true = allowed. Counts the request. */
  request(key) { const b = this.#bucket(key); b.req += 1; return b.req <= this.max; }
  /** true = still allowed to try auth. Counts a failure. */
  authFailure(key) { const b = this.#bucket(key); b.auth += 1; return b.auth <= this.authMax; }
}

export function createBridge({
  socksHost = '127.0.0.1', socksPort = 1080, timeoutMs = 120000,
  token, allowedHosts = null, credentialHosts = [], rateLimit,
} = {}) {
  assertStrongToken(token);
  const limiter = new RateLimiter(rateLimit);
  const credHosts = new Set(credentialHosts.map((h) => String(h).toLowerCase()));

  // Returns true when the request may proceed; writes the refusal otherwise.
  function gate(req, res) {
    const key = req.socket.remoteAddress ?? 'unknown';
    if (!limiter.request(key)) {
      res.writeHead(429, { 'content-type': 'text/plain', 'retry-after': '60' });
      res.end('agentmix bridge rate-limited');
      return false;
    }
    if (!proxyAuthOk(req, token)) {
      const mayRetry = limiter.authFailure(key);
      res.writeHead(mayRetry ? 407 : 429, {
        'content-type': 'text/plain',
        'proxy-authenticate': 'Basic realm="agentmix-bridge"',
        ...(mayRetry ? {} : { 'retry-after': '60' }),
      });
      res.end(mayRetry ? 'agentmix bridge: proxy auth required' : 'agentmix bridge rate-limited (auth failures)');
      return false;
    }
    return true;
  }

  const server = http.createServer(async (req, res) => {
    // A client that resets mid-request must never crash the bridge
    // (live rerun 2027-01-02: unhandled ECONNRESET killed the process).
    req.socket.on('error', () => {});
    req.on('error', () => {});
    res.on('error', () => {});
    try {
      if (!gate(req, res)) return;
      const u = new URL(req.url); // absolute-form required
      if (u.protocol !== 'http:') throw new Error('bridge absolute-form must be http: (use CONNECT for https)');
      if (u.username || u.password) throw new Error('bridge target lock: userinfo in proxy URL refused');
      const port = u.port ? +u.port : 80;
      assertBridgeTarget(u.hostname, port, allowedHosts);
      const { socket, rest } = await socksConnect({ socksHost, socksPort, targetHost: u.hostname, targetPort: port, timeoutMs });
      socket.on('error', () => req.socket.destroy());
      const keepCreds = credHosts.has(u.hostname.toLowerCase());
      const headers = {};
      for (const [k, v] of Object.entries(req.headers)) {
        const lk = k.toLowerCase();
        if (HOP_HEADERS.has(lk)) continue;
        if (CREDENTIAL_HEADERS.has(lk) && !keepCreds) continue; // never forward keys to other hosts
        if (lk === 'proxy-authorization') continue; // bridge token never leaves this machine
        headers[k] = v;
      }
      headers.host = u.host;
      headers.connection = 'close';
      const lines = [`${req.method} ${(u.pathname || '/') + u.search} HTTP/1.1`];
      for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
      socket.write(lines.join('\r\n') + '\r\n\r\n');
      if (rest.length) req.socket.write(rest);
      req.pipe(socket, { end: false });
      socket.pipe(req.socket);
      socket.on('error', () => req.socket.destroy());
    } catch (e) {
      if (!res.headersSent) { res.writeHead(502, { 'content-type': 'text/plain' }); res.end(`agentmix bridge fail-closed: ${e.message}`); }
      else req.socket.destroy();
    }
  });
  server.on('clientError', (err, socket) => { socket.destroy(); });
  server.on('connect', async (req, client, head) => {
    client.on('error', () => {}); // reset after a 407/502 refusal is not fatal
    // Adapt the raw socket to the gate's res shape.
    const fakeRes = {
      writeHead(status, headers = {}) {
        const lines = [`HTTP/1.1 ${status} ${status === 407 ? 'Proxy Authentication Required' : 'Too Many Requests'}`];
        for (const [k, v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
        client.end(lines.join('\r\n') + '\r\n\r\n');
      },
      end() {},
    };
    try {
      if (!gate(req, fakeRes)) return;
      const m = String(req.url).match(/^(?:\[([^\]]+)\]|([^:\s/@]+)):(\d{1,5})$/);
      if (!m) throw new Error(`bridge CONNECT target must be host:port, got ${req.url}`);
      const host = m[1] ?? m[2];
      const port = +m[3];
      assertBridgeTarget(host, port, allowedHosts);
      const { socket, rest } = await socksConnect({ socksHost, socksPort, targetHost: host, targetPort: port, timeoutMs });
      client.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: agentmix-universal\r\n\r\n');
      if (rest.length) client.write(rest);
      if (head?.length) socket.write(head);
      socket.pipe(client); client.pipe(socket);
      socket.on('error', () => client.destroy()); client.on('error', () => socket.destroy());
    } catch (e) {
      client.end(`HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\n\r\nagentmix bridge fail-closed: ${e.message}`);
    }
  });
  return server;
}

export function listenBridge(opts = {}) {
  const { bridgeHost = '127.0.0.1', bridgePort = 18080, ...rest } = opts;
  if (!['127.0.0.1', '::1', 'localhost'].includes(bridgeHost)) {
    return Promise.reject(new Error(`bridge listen is loopback-only, refusing ${bridgeHost}`));
  }
  let server;
  try { server = createBridge(rest); } catch (e) { return Promise.reject(e); }
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(bridgePort, bridgeHost, () => resolve(server));
  });
}
