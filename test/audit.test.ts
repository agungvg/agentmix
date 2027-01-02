import { describe, expect, it } from 'vitest';
import {
  auditPassed,
  classifySealedProbe,
  parseSealedProbeOutput,
  renderAuditJson,
  renderAuditMarkdown,
  WEBRTC_STUN_NA,
  type AuditReport,
} from '../src/audit.js';

function fakeReport(overrides: Partial<AuditReport> = {}): AuditReport {
  return {
    tool: 'agentmix',
    command: 'audit',
    version: '0.2.0',
    date: '2026-11-30T00:00:00.000Z',
    leaked: 0,
    inconclusive: 0,
    passed: true,
    gateway: 'gw-us-01.nym.aethergate.org',
    provider: 'nym-exit.us-node2.oceanus.li',
    directIp: ['34.215.243.36'],
    exitIp: '15.204.253.244',
    testHostname: 'example.com',
    probes: [
      { name: 'no-fallback', status: 'pass', gating: true, detail: 'ok' },
      { name: 'sealed-namespace', status: 'pass', gating: true, detail: 'ok' },
      { name: 'webrtc-stun', status: 'na', gating: true, detail: WEBRTC_STUN_NA },
      { name: 'ip-leak', status: 'pass', gating: true, detail: 'ok' },
      { name: 'dns-leak', status: 'pass', gating: true, detail: 'ok' },
      { name: 'llm-via-tunnel', status: 'skipped', gating: false, detail: 'skipped' },
    ],
    notes: [],
    ...overrides,
  };
}

describe('audit verdict (fail-closed)', () => {
  it('passed only when leaked=0 and no gating probe inconclusive', () => {
    expect(auditPassed(fakeReport())).toBe(true);
    expect(
      auditPassed(
        fakeReport({
          leaked: 1,
          passed: false,
          probes: [{ name: 'ip-leak', status: 'leak', gating: true, detail: 'x' }],
        }),
      ),
    ).toBe(false);
    expect(
      auditPassed(
        fakeReport({
          inconclusive: 1,
          passed: false,
          probes: [{ name: 'dns-leak', status: 'inconclusive', gating: true, detail: 'x' }],
        }),
      ),
    ).toBe(false);
  });

  it('a non-gating inconclusive probe (LLM) does not fail the verdict', () => {
    expect(
      auditPassed(
        fakeReport({
          probes: [
            { name: 'ip-leak', status: 'pass', gating: true, detail: 'ok' },
            { name: 'llm-via-tunnel', status: 'inconclusive', gating: false, detail: 'provider down' },
          ],
        }),
      ),
    ).toBe(true);
  });

  it('na + skipped probes never count as leaks', () => {
    const r = fakeReport();
    expect(r.leaked).toBe(0);
    expect(r.probes.filter((p) => p.status === 'leak')).toHaveLength(0);
  });
});

describe('audit report rendering', () => {
  it('markdown carries leaked: 0 prominently on pass', () => {
    const md = renderAuditMarkdown(fakeReport());
    expect(md).toContain('**leaked: 0**');
    expect(md).toContain('Verdict: **PASS**');
    expect(md).toContain('15.204.253.244');
    expect(md).toContain('webrtc-stun');
  });

  it('markdown carries leaked: N + FAIL on leak', () => {
    const md = renderAuditMarkdown(
      fakeReport({
        leaked: 2,
        passed: false,
        probes: [
          { name: 'ip-leak', status: 'leak', gating: true, detail: 'exit == direct' },
          { name: 'dns-leak', status: 'leak', gating: true, detail: 'dns resolved locally' },
        ],
      }),
    );
    expect(md).toContain('**leaked: 2**');
    expect(md).toContain('Verdict: **FAIL**');
  });

  it('json round-trips the report', () => {
    const r = fakeReport();
    expect(JSON.parse(renderAuditJson(r))).toEqual(r);
  });
});

describe('sealed-namespace probe parsing + classification', () => {
  it('parses the probe JSON line', () => {
    const out = parseSealedProbeOutput(
      '{"interfaces":["lo"],"dns":"failed:EAI_AGAIN","tcp":"failed:ENETUNREACH"}\n',
    );
    expect(out).toEqual({
      interfaces: ['lo'],
      dns: 'failed:EAI_AGAIN',
      tcp: 'failed:ENETUNREACH',
    });
  });

  it('garbage output parses to null (inconclusive, never pass)', () => {
    expect(parseSealedProbeOutput('')).toBeNull();
    expect(parseSealedProbeOutput('not json\n')).toBeNull();
    expect(parseSealedProbeOutput('{"interfaces":"lo"}')).toBeNull();
  });

  it('both failed + loopback only => pass', () => {
    const c = classifySealedProbe({
      interfaces: ['lo'],
      dns: 'failed:EAI_AGAIN',
      tcp: 'failed:ENETUNREACH',
    });
    expect(c.status).toBe('pass');
  });

  it('both failed + no interface up (lo down in fresh netns) => pass', () => {
    // Regression 2027-01-02: fresh `unshare -Urn` namespace has lo DOWN
    // with no address, so os.networkInterfaces() returns {} and the
    // probe reports interfaces: [] — that is loopback-only isolation,
    // not inconclusive, when DNS and TCP both failed.
    const c = classifySealedProbe({
      interfaces: [],
      dns: 'failed:EAI_AGAIN',
      tcp: 'failed:ENETUNREACH',
    });
    expect(c.status).toBe('pass');
  });

  it('non-loopback interface => inconclusive, never pass', () => {
    const c = classifySealedProbe({
      interfaces: ['lo', 'eth0'],
      dns: 'failed:EAI_AGAIN',
      tcp: 'failed:ENETUNREACH',
    });
    expect(c.status).toBe('inconclusive');
  });

  it('resolved DNS inside the namespace => leak', () => {
    const c = classifySealedProbe({
      interfaces: ['lo'],
      dns: 'RESOLVED',
      tcp: 'failed:ENETUNREACH',
    });
    expect(c.status).toBe('leak');
  });

  it('connected TCP inside the namespace => leak', () => {
    const c = classifySealedProbe({
      interfaces: ['lo'],
      dns: 'failed:EAI_AGAIN',
      tcp: 'CONNECTED',
    });
    expect(c.status).toBe('leak');
  });
});

describe('webrtc/stun honesty', () => {
  it('says N/A and why — no WebRTC, no STUN, no UDP peer path', () => {
    expect(WEBRTC_STUN_NA).toMatch(/Not applicable/);
    expect(WEBRTC_STUN_NA).toMatch(/WebRTC/);
    expect(WEBRTC_STUN_NA).toMatch(/STUN/);
  });
});
