// socksFetch verified against a fake in-process SOCKS5 server that speaks
// CONNECT and then answers HTTP — no real mixnet needed for these tests.
import net from 'node:net';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { socksFetch } from '../src/socks.js';

let httpPort = 0;
let socksPort = 0;
let httpServer: http.Server;
let socksServer: net.Server;

/** Minimal SOCKS5 server: no-auth greeting, CONNECT to 127.0.0.1, then pipe. */
function startFakeSocks5(): Promise<net.Server> {
  const server = net.createServer((client) => {
    let stage = 0;
    const onData = (d: Buffer) => {
      if (stage === 0) {
        // Greeting [ver, nmethods, methods...] -> no auth.
        client.write(Buffer.from([0x05, 0x00]));
        stage = 1;
        return;
      }
      if (stage === 1) {
        // CONNECT request: [ver, cmd, rsv, atyp, ...]. Parse domain target.
        const atyp = d[3];
        let host = '';
        let port = 0;
        if (atyp === 0x03) {
          const len = d[4];
          host = d.subarray(5, 5 + len).toString('utf8');
          port = d.readUInt16BE(5 + len);
        } else if (atyp === 0x01) {
          host = Array.from(d.subarray(4, 8)).join('.');
          port = d.readUInt16BE(8);
        }
        const upstream = net.connect({ host: host === 'localhost' ? '127.0.0.1' : host, port });
        upstream.once('connect', () => {
          client.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
          client.removeListener('data', onData);
          client.pipe(upstream);
          upstream.pipe(client);
        });
        upstream.once('error', () => {
          client.write(Buffer.from([0x05, 0x05, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
          client.end();
        });
        stage = 2;
      }
    };
    client.on('data', onData);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      socksPort = (server.address() as net.AddressInfo).port;
      resolve(server);
    });
  });
}

beforeAll(async () => {
  httpServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString(); });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ method: req.method, path: req.url, echo: body }));
    });
  });
  await new Promise<void>((r) => {
    httpServer.listen(0, '127.0.0.1', () => {
      httpPort = (httpServer.address() as net.AddressInfo).port;
      r();
    });
  });
  socksServer = await startFakeSocks5();
});

afterAll(() => {
  httpServer.close();
  socksServer.close();
});

describe('socksFetch through a fake SOCKS5', () => {
  it('GET returns status + parsed body', async () => {
    const res = await socksFetch(`http://localhost:${httpPort}/ip`, '127.0.0.1', socksPort, {
      timeoutMs: 5_000,
    });
    expect(res.status).toBe(200);
    const json = JSON.parse(res.body.toString('utf8')) as { method: string; path: string };
    expect(json.method).toBe('GET');
    expect(json.path).toBe('/ip');
    expect(res.ttfbMs).toBeGreaterThanOrEqual(0);
    expect(res.totalMs).toBeGreaterThanOrEqual(res.ttfbMs);
  });

  it('POST sends a JSON body through the tunnel', async () => {
    const res = await socksFetch(`http://localhost:${httpPort}/chat`, '127.0.0.1', socksPort, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'test', hello: 1 }),
      timeoutMs: 5_000,
    });
    expect(res.status).toBe(200);
    const json = JSON.parse(res.body.toString('utf8')) as { echo: string };
    expect(JSON.parse(json.echo)).toEqual({ model: 'test', hello: 1 });
  });

  it('refused SOCKS5 port throws (fail-closed, no direct attempt)', async () => {
    await expect(
      socksFetch(`http://localhost:${httpPort}/`, '127.0.0.1', 1, { timeoutMs: 2_000 }),
    ).rejects.toThrow();
  });

  it('header injection is rejected before connecting', async () => {
    await expect(
      socksFetch(`http://localhost:${httpPort}/`, '127.0.0.1', socksPort, {
        headers: { 'X-Test': 'ok\r\nInjected: 1' },
      }),
    ).rejects.toThrow(/invalid HTTP header/);
  });

  it('response size cap fails closed', async () => {
    await expect(
      socksFetch(`http://localhost:${httpPort}/big`, '127.0.0.1', socksPort, {
        timeoutMs: 5_000,
        maxResponseBytes: 16,
      }),
    ).rejects.toThrow(/exceeded 16 bytes/);
  });

  it('non-http(s) URL throws', async () => {
    await expect(
      socksFetch('ftp://example.com/', '127.0.0.1', socksPort),
    ).rejects.toThrow(/only supports http/);
  });
});
