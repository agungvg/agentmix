import { describe, expect, it, vi, afterEach } from 'vitest';
import { buildInitArgs, buildRunArgs, fetchDescribedNodes, isPortOpen, newIdentityId, validateIdentityId, verifyExistingIdentity } from '../src/tunnel.js';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_GATEWAY, DEFAULT_PROVIDER } from '../src/presets.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('described-nodes feed parsing', () => {
  it('reads network_requester from description (not the top level)', async () => {
    // Regression: M2 live run — the live feed nests network_requester under
    // description; reading rec.network_requester made every lookup fail.
    const feedRecord = {
      node_id: 2645,
      description: {
        host_information: { hostname: 'nym-exit.us-node2.oceanus.li', keys: { ed25519: 'ED-KEY' } },
        declared_role: { entry: false, exit_nr: true, exit_ipr: false },
        network_requester: { address: 'NR-ADDR-123' },
      },
    };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: [feedRecord] }) }) as never));
    const nodes = await fetchDescribedNodes('https://example.invalid/feed');
    expect(nodes).toHaveLength(1);
    expect(nodes[0].hostname).toBe('nym-exit.us-node2.oceanus.li');
    expect(nodes[0].networkRequester).toBe('NR-ADDR-123');
    expect(nodes[0].roles.exit_nr).toBe(true);
  });
});

describe('tunnel arg building', () => {
  it('init pins the proven gateway + provider, reply-SURBs on', () => {
    const args = buildInitArgs({ id: 'mixagent-test-1' });
    expect(args[0]).toBe('init');
    expect(args).toContain('--use-reply-surbs');
    expect(args).toContain(DEFAULT_GATEWAY.ed25519);
    expect(args).toContain(DEFAULT_PROVIDER.networkRequester);
    // No latency-based selection: unusable (M0 §11.4).
    expect(args.join(' ')).not.toContain('latency');
  });

  it('explicit gateway/provider override the defaults', () => {
    const args = buildInitArgs({
      id: 'x',
      gatewayEd: 'GW-ED-123',
      provider: 'PROVIDER-NR-456',
    });
    expect(args).toContain('GW-ED-123');
    expect(args).toContain('PROVIDER-NR-456');
    expect(args).not.toContain(DEFAULT_GATEWAY.ed25519);
  });

  it('run pins loopback host + requested port', () => {
    expect(buildRunArgs('mixagent-abc')).toEqual([
      'run', '--id', 'mixagent-abc', '--host', '127.0.0.1', '--port', '1080',
    ]);
    expect(buildRunArgs('mixagent-abc', 11080)).toContain('11080');
    expect(() => buildRunArgs('mixagent-abc', 70000)).toThrow(/invalid SOCKS5 port/);
  });

  it('identity ids cannot traverse paths', () => {
    expect(validateIdentityId('mixagent-abc_1')).toBe('mixagent-abc_1');
    expect(() => validateIdentityId('../escape')).toThrow(/identity id/);
    expect(() => validateIdentityId('a/b')).toThrow(/identity id/);
  });

  it('existing identity config must match requested gateway/provider', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agentmix-id-'));
    mkdirSync(join(dir, 'config'));
    writeFileSync(join(dir, 'config', 'config.toml'), `${DEFAULT_GATEWAY.ed25519}\n${DEFAULT_PROVIDER.networkRequester}\n`);
    expect(() => verifyExistingIdentity(dir, { id: 'mixagent-test' })).not.toThrow();
    expect(() => verifyExistingIdentity(dir, { id: 'mixagent-test', provider: 'OTHER-NR' })).toThrow(/different gateway\/provider/);
  });
});

describe('identity ids', () => {
  it('fresh ids are unique and prefixed', () => {
    const a = newIdentityId();
    const b = newIdentityId();
    expect(a).not.toBe(b);
    expect(a.startsWith('mixagent-')).toBe(true);
  });
});

describe('fail-closed port probe', () => {
  it('closed port reports not open (no fallback path)', async () => {
    // Port 1 is never a listener; the probe must say so instead of assuming.
    await expect(isPortOpen('127.0.0.1', 1, 500)).resolves.toBe(false);
  });
});
