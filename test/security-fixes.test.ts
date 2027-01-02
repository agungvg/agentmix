// Regression tests for Sun's 7-finding AgentMix audit (2027-01-02).
import net from 'node:net';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRunEnv, parseArgs } from '../src/cli.js';
import { probeSocks5, startClient, verifyBinaryHash } from '../src/tunnel.js';
import { socksFetch } from '../src/socks.js';
import { createGatewayServer, isSafeGatewayPath, listenGateway } from '../src/gateway.js';
import type { AddressInfo } from 'node:net';

async function listen(server: net.Server): Promise<number> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return (server.address() as AddressInfo).port;
}

describe('finding 1: unknown listener on SOCKS port is never trusted', () => {
  it('probeSocks5 rejects a non-SOCKS listener, accepts a SOCKS5 greeting', async () => {
    const junk = net.createServer((c) => { c.on('error', () => {}); c.end('hello not socks'); });
    const junkPort = await listen(junk);
    await expect(probeSocks5('127.0.0.1', junkPort, 1_000)).resolves.toBe(false);
    junk.close();

    const socks = net.createServer((c) => {
      c.once('data', () => c.write(Buffer.from([0x05, 0x00])));
    });
    const socksPort = await listen(socks);
    await expect(probeSocks5('127.0.0.1', socksPort, 1_000)).resolves.toBe(true);
    socks.close();
  });

  it('startClient refuses when the port is already occupied (anti-race)', async () => {
    const blocker = net.createServer();
    const port = await listen(blocker);
    await expect(startClient('nym-socks5-client', { id: 'mixagent-test', port }, 2_000))
      .rejects.toThrow(/already has a listener/);
    blocker.close();
  });

  it('reuse stays opt-in: default parse refuses reuse', () => {
    expect(parseArgs(['check']).reuseTunnel).toBe(false);
    expect(parseArgs(['check', '--reuse-tunnel']).reuseTunnel).toBe(true);
  });
});

describe('finding 2: run child env carries no secrets by default', () => {
  it('strips API keys/tokens and parent proxies, sets tunnel ALL_PROXY', () => {
    const env = buildRunEnv(
      {
        PATH: '/usr/bin',
        GROQ_API_KEY: 'k1',
        MY_TOKEN: 't1',
        DB_PASSWORD: 'p1',
        HTTPS_PROXY: 'http://clearnet-proxy:8080',
        PLAIN_SETTING: 'ok',
      },
      1080,
    );
    expect(env.GROQ_API_KEY).toBeUndefined();
    expect(env.MY_TOKEN).toBeUndefined();
    expect(env.DB_PASSWORD).toBeUndefined();
    expect(env.HTTPS_PROXY).toBeUndefined();
    expect(env.PLAIN_SETTING).toBe('ok');
    expect(env.ALL_PROXY).toBe('socks5h://127.0.0.1:1080');
  });

  it('--pass-env opts one named var back in', () => {
    const env = buildRunEnv({ GROQ_API_KEY: 'k1', OTHER_SECRET: 's' }, 1080, ['GROQ_API_KEY']);
    expect(env.GROQ_API_KEY).toBe('k1');
    expect(env.OTHER_SECRET).toBeUndefined();
    expect(parseArgs(['run', '--pass-env', 'GROQ_API_KEY', '--', 'curl']).passEnv)
      .toEqual(['GROQ_API_KEY']);
    expect(() => parseArgs(['run', '--pass-env', 'BAD-NAME', '--', 'curl'])).toThrow(/--pass-env/);
  });
});

describe('finding 3: tunnel binary hash pin', () => {
  it('matching pin passes, mismatch and bad format refuse, unset is unpinned', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agentmix-bin-'));
    const bin = join(dir, 'nym-socks5-client');
    writeFileSync(bin, 'fake-binary-bytes');
    const hash = createHash('sha256').update('fake-binary-bytes').digest('hex');
    expect(verifyBinaryHash(bin, hash)).toEqual({ pinned: true, path: bin, sha256: hash });
    expect(() => verifyBinaryHash(bin, '0'.repeat(64))).toThrow(/sha256 mismatch/);
    expect(() => verifyBinaryHash(bin, 'not-a-hash')).toThrow(/64 hex/);
    expect(verifyBinaryHash(bin, '').pinned).toBe(false);
    expect(() => verifyBinaryHash(join(dir, 'missing'), hash)).toThrow(/not found/);
  });
});

describe('finding 4: direct probes are opt-in', () => {
  it('directProbe defaults off and parses on', () => {
    expect(parseArgs(['check']).directProbe).toBe(false);
    expect(parseArgs(['audit']).directProbe).toBe(false);
    expect(parseArgs(['check', '--direct-probe']).directProbe).toBe(true);
    expect(parseArgs(['audit', '--direct-probe']).directProbe).toBe(true);
  });
});

describe('finding 5: gateway path safety + loopback-only listen', () => {
  it('traversal / absolute-form / protocol-relative paths are unsafe', () => {
    for (const p of ['/../etc/passwd', '/v1/../secret', '//evil.example/x',
      'http://evil.example/x', '/v1/%2e%2e/secret', '/v1/%2fsecret', '/v1\\secret']) {
      expect(isSafeGatewayPath(p), p).toBe(false);
    }
    for (const p of ['/v1/chat/completions', '/healthz', '/v1/models?limit=3']) {
      expect(isSafeGatewayPath(p), p).toBe(true);
    }
  });

  it('gateway answers 400 on traversal and never calls upstream', async () => {
    let called = false;
    const server = createGatewayServer({
      upstream: 'https://integrate.api.nvidia.com',
      socksHost: '127.0.0.1',
      socksPort: 1080, localToken: 'test-local-token-0123456789abcdef',
      fetchFn: async () => { called = true; throw new Error('must not be called'); },
      log: () => {},
    });
    await expect(listenGateway(server, 0)).rejects.toThrow(/invalid gateway listen port/);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      const addr = server.address() as AddressInfo;
      expect(addr.address).toBe('127.0.0.1');
      // Raw request: fetch/URL would normalise %2e%2e away before sending.
      const status = await new Promise<number>((resolve, reject) => {
        const req = net.connect(addr.port, '127.0.0.1', () => {
          req.write('GET /v1/%2e%2e/secret HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
        });
        let data = '';
        req.on('data', (d) => { data += d.toString(); });
        req.on('end', () => resolve(parseInt(data.split(' ')[1], 10)));
        req.on('error', reject);
      });
      expect(status).toBe(400);
      expect(called).toBe(false);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe('finding 6: SOCKS response/handshake bounds', () => {
  it('handshake flood is refused instead of buffered forever', async () => {
    const flood = net.createServer((c) => {
      c.on('error', () => {});
      c.once('data', () => c.write(Buffer.alloc(256 * 1024, 0x05)));
    });
    const port = await listen(flood);
    await expect(
      socksFetch('http://localhost:9/', '127.0.0.1', port, { timeoutMs: 3_000 }),
    ).rejects.toThrow(/handshake exceeded|greeting rejected/);
    flood.close();
  });
});

describe('finding 7: package-lock in sync with package.json', () => {
  it('lock root name/version/devDeps match package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
    expect(lock.name).toBe(pkg.name);
    expect(lock.version).toBe(pkg.version);
    expect(lock.packages[''].version).toBe(pkg.version);
    expect(lock.packages[''].devDependencies).toEqual(pkg.devDependencies);
  });
});
