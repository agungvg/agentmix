// Minimal HTTP(S) client over a SOCKS5 proxy, dependency-free.
//
// Why hand-rolled: Node's global fetch has no proxy support, and AgentMix
// must never fall back to a direct connection. Every byte goes through the
// SOCKS5 tunnel or the call throws — there is no clearnet path in this file.

import net from 'node:net';
import tls from 'node:tls';
import { VERSION } from './version.js';

export interface SocksResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  /** ms from request write to first response byte. */
  ttfbMs: number;
  totalMs: number;
}

export interface SocksRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs?: number;
  /** Hard cap on buffered response bytes. Default 10 MiB. */
  maxResponseBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/**
 * One persistent 'data' listener per socket, with a leftover buffer.
 * (socket.unshift() across attach/detach cycles silently drops data on
 * some Node versions — keep leftovers here instead.)
 */
/** Handshake replies are a few bytes; anything beyond this is a flood. */
export const MAX_HANDSHAKE_BYTES = 64 * 1024;

class BufferedReader {
  private buf = Buffer.alloc(0);
  private waiters: Array<() => void> = [];
  private error: Error | null = null;

  constructor(private readonly socket: net.Socket) {
    socket.on('data', (d: Buffer) => {
      // Finding 6 (Sun audit): cap buffered handshake bytes too, not just
      // the HTTP body — a hostile/broken SOCKS endpoint must not be able
      // to exhaust memory before the handshake even completes.
      if (this.buf.length + d.length > MAX_HANDSHAKE_BYTES) {
        this.error = new Error(
          `SOCKS5 handshake exceeded ${MAX_HANDSHAKE_BYTES} bytes — refusing unbounded response`,
        );
        this.socket.destroy();
      } else {
        this.buf = Buffer.concat([this.buf, d]);
      }
      const w = this.waiters;
      this.waiters = [];
      w.forEach((fn) => fn());
    });
    socket.on('error', (e: Error) => {
      this.error = e;
      const w = this.waiters;
      this.waiters = [];
      w.forEach((fn) => fn());
    });
    socket.on('close', () => {
      const w = this.waiters;
      this.waiters = [];
      w.forEach((fn) => fn());
    });
  }

  readExact(n: number, timeoutMs: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== check);
        this.socket.destroy();
        reject(new Error(`SOCKS5 read timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      const check = () => {
        if (this.buf.length >= n) {
          clearTimeout(timer);
          const out = this.buf.subarray(0, n);
          this.buf = this.buf.subarray(n);
          resolve(out);
          return;
        }
        if (this.error) {
          clearTimeout(timer);
          reject(this.error);
          return;
        }
        if (this.socket.destroyed) {
          clearTimeout(timer);
          reject(new Error('SOCKS5 socket closed before reply completed'));
          return;
        }
        this.waiters.push(check);
      };
      check();
    });
  }

  /** Remaining buffered bytes (e.g. a response that arrived in one chunk). */
  takeBuffered(): Buffer {
    const out = this.buf;
    this.buf = Buffer.alloc(0);
    return out;
  }

  /**
   * Stop consuming the socket. Call once the handshake is done — the caller
   * takes over reading (and for HTTPS the TLS layer must own the socket;
   * a lingering 'data' listener would steal its records).
   */
  detach(): void {
    this.socket.removeAllListeners('data');
    this.socket.removeAllListeners('error');
    this.socket.removeAllListeners('close');
  }
}

async function socksConnect(
  socksHost: string,
  socksPort: number,
  targetHost: string,
  targetPort: number,
  timeoutMs: number,
): Promise<{ socket: net.Socket; reader: BufferedReader }> {
  const socket = net.connect({ host: socksHost, port: socksPort });
  socket.setTimeout(timeoutMs, () => {
    socket.destroy(new Error(`SOCKS5 connect timed out after ${timeoutMs} ms`));
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
  socket.setTimeout(0);
  const reader = new BufferedReader(socket);

  // Greeting: no authentication.
  socket.write(Buffer.from([0x05, 0x01, 0x00]));
  const greeting = await reader.readExact(2, timeoutMs);
  if (greeting[0] !== 0x05 || greeting[1] !== 0x00) {
    socket.destroy();
    throw new Error(`SOCKS5 greeting rejected: ${greeting.toString('hex')}`);
  }

  // CONNECT, domain-name address type.
  const hostBuf = Buffer.from(targetHost, 'utf8');
  if (hostBuf.length === 0 || hostBuf.length > 255) {
    socket.destroy();
    throw new Error('SOCKS5 target hostname must be 1-255 bytes');
  }
  const req = Buffer.concat([
    Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]),
    hostBuf,
    Buffer.from([(targetPort >> 8) & 0xff, targetPort & 0xff]),
  ]);
  socket.write(req);
  const head = await reader.readExact(4, timeoutMs);
  if (head[0] !== 0x05) {
    socket.destroy();
    throw new Error(`SOCKS5 bad reply version ${head[0]}`);
  }
  if (head[1] !== 0x00) {
    socket.destroy();
    throw new Error(`SOCKS5 CONNECT failed, reply code 0x${head[1].toString(16)}`);
  }
  const atyp = head[3];
  if (atyp === 0x01) await reader.readExact(4 + 2, timeoutMs);
  else if (atyp === 0x03) {
    const len = (await reader.readExact(1, timeoutMs))[0];
    await reader.readExact(len + 2, timeoutMs);
  } else if (atyp === 0x04) await reader.readExact(16 + 2, timeoutMs);
  else {
    socket.destroy();
    throw new Error(`SOCKS5 unknown address type 0x${atyp.toString(16)}`);
  }
  return { socket, reader };
}

interface ParsedResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

function parseHttpResponse(buf: Buffer): ParsedResponse | null {
  const headerEnd = buf.indexOf('\r\n\r\n');
  if (headerEnd < 0) return null;
  const head = buf.subarray(0, headerEnd).toString('latin1');
  const lines = head.split('\r\n');
  const status = parseInt(lines[0].split(' ')[1], 10);
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  let body = buf.subarray(headerEnd + 4);
  const transferEncoding = headers['transfer-encoding'] ?? '';
  if (transferEncoding.includes('chunked')) {
    // De-chunk.
    const out: Buffer[] = [];
    let off = 0;
    for (;;) {
      const eol = body.indexOf('\r\n', off);
      if (eol < 0) return null;
      const size = parseInt(body.subarray(off, eol).toString('latin1').trim(), 16);
      if (Number.isNaN(size)) throw new Error('bad chunk size in response');
      if (size === 0) break;
      const start = eol + 2;
      if (body.length < start + size + 2) return null;
      out.push(body.subarray(start, start + size));
      off = start + size + 2;
    }
    body = Buffer.concat(out);
  } else if (headers['content-length']) {
    if (!/^\d+$/.test(headers['content-length'].trim())) {
      throw new Error('bad content-length in response');
    }
    const len = parseInt(headers['content-length'], 10);
    if (body.length < len) return null;
    body = body.subarray(0, len);
  }
  // Without chunked/content-length, the body is complete only at socket close;
  // the caller handles that case (Connection: close is requested).
  return { status, headers, body };
}

/**
 * One HTTP(S) request through a SOCKS5 proxy. Throws on any transport
 * failure, timeout, or malformed response. Never connects directly.
 */
export async function socksFetch(
  url: string,
  socksHost: string,
  socksPort: number,
  opts: SocksRequestOptions = {},
): Promise<SocksResponse> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxResponseBytes = opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  if (!Number.isInteger(maxResponseBytes) || maxResponseBytes < 1) {
    throw new Error('maxResponseBytes must be a positive integer');
  }
  const method = opts.method ?? 'GET';
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(method)) throw new Error(`invalid HTTP method: ${method}`);
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(k) || /[\r\n]/.test(v)) {
      throw new Error(`invalid HTTP header: ${k}`);
    }
  }
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`socksFetch only supports http(s) (got ${u.protocol})`);
  }
  const targetPort = u.port ? parseInt(u.port, 10) : u.protocol === 'https:' ? 443 : 80;
  const started = Date.now();
  const { socket: raw, reader } = await socksConnect(
    socksHost,
    socksPort,
    u.hostname,
    targetPort,
    timeoutMs,
  );
  // Handshake leftovers belong to the HTTP reply; then the reader must let
  // go of the socket (the TLS layer owns it for HTTPS from here on).
  const handshakeLeftover = reader.takeBuffered();
  reader.detach();

  let stream: net.Socket = raw;
  if (u.protocol === 'https:') {
    stream = tls.connect({ socket: raw, servername: u.hostname });
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => { stream.destroy(); reject(new Error(`TLS handshake to ${u.host} timed out after ${timeoutMs} ms`)); }, timeoutMs);
      stream.once('secureConnect', () => { clearTimeout(t); resolve(); });
      stream.once('error', (e) => { clearTimeout(t); reject(e); });
    });
  }

  const bodyBuf = opts.body
    ? Buffer.isBuffer(opts.body)
      ? opts.body
      : Buffer.from(opts.body)
    : null;
  const path = (u.pathname || '/') + (u.search || '');
  const lines = [
    `${method} ${path} HTTP/1.1`,
    `Host: ${u.host}`,
    `User-Agent: agentmix/${VERSION}`,
    'Accept: */*',
    'Connection: close',
  ];
  for (const [k, v] of Object.entries(opts.headers ?? {})) lines.push(`${k}: ${v}`);
  if (bodyBuf) lines.push(`Content-Length: ${bodyBuf.length}`);
  const request = Buffer.concat([Buffer.from(lines.join('\r\n') + '\r\n\r\n'), bodyBuf ?? Buffer.alloc(0)]);

  const chunks: Buffer[] = [];
  let receivedBytes = 0;
  // Any bytes the SOCKS5 handshake left buffered belong to the HTTP reply.
  if (handshakeLeftover.length > 0) { chunks.push(handshakeLeftover); receivedBytes += handshakeLeftover.length; }
  if (receivedBytes > maxResponseBytes) {
    stream.destroy();
    throw new Error(`response from ${u.host} exceeded ${maxResponseBytes} bytes`);
  }
  let ttfbMs = -1;
  const result = await new Promise<Buffer>((resolve, reject) => {
    const timer = setTimeout(() => {
      stream.destroy();
      reject(new Error(`request to ${u.host} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    stream.on('data', (d: Buffer) => {
      if (ttfbMs < 0) ttfbMs = Date.now() - started;
      receivedBytes += d.length;
      if (receivedBytes > maxResponseBytes) {
        clearTimeout(timer);
        stream.destroy();
        reject(new Error(`response from ${u.host} exceeded ${maxResponseBytes} bytes`));
        return;
      }
      chunks.push(d);
    });
    stream.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks));
    });
    stream.on('error', (e: Error) => {
      clearTimeout(timer);
      reject(e);
    });
    stream.write(request);
  });
  const totalMs = Date.now() - started;

  // Headers carry a length or the socket closed, so the buffered bytes are
  // the whole response.
  const parsed = parseHttpResponse(result);
  if (!parsed) throw new Error(`could not parse HTTP response from ${u.host}`);
  return {
    status: parsed.status,
    headers: parsed.headers,
    body: parsed.body,
    ttfbMs: ttfbMs < 0 ? totalMs : ttfbMs,
    totalMs,
  };
}
