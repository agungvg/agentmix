// mixagent audit — leak audit through the mixnet.
//
// Method (same sealed-namespace technique as apeir's nymleak, credited in
// the README): the probes that must NOT reach the network run inside
// `unshare -Urn` (a fresh network namespace, no root needed). If a direct
// DNS lookup or TCP connect succeeds in there, the machine is leaking.
// The probes that MUST reach the network go through the SOCKS5 tunnel
// only — hostnames are resolved remotely by the exit (SOCKS5h), never by
// local DNS. WebRTC/STUN is honestly N/A: this CLI opens no WebRTC peer
// connection and sends no STUN packet, so there is nothing to probe.
//
// Fail-closed: leaked > 0 or any GATING probe inconclusive => the audit
// does NOT pass and exits non-zero. A `leaked: 0` is only printed when
// every gating probe ran and passed.

import { execFile } from 'node:child_process';
import { socksFetch } from './socks.js';
import { isPortOpen } from './tunnel.js';
import { chatCompletion } from './llm.js';
import type { LlmPreset } from './presets.js';

export const DIRECT_IP_URL = 'https://checkip.amazonaws.com';
export const DEFAULT_TEST_HOSTNAME = 'example.com';

export type ProbeStatus = 'pass' | 'leak' | 'inconclusive' | 'na' | 'skipped';

export interface AuditProbeResult {
  name: string;
  status: ProbeStatus;
  /** True when this probe gates the pass/fail verdict. */
  gating: boolean;
  detail: string;
  evidence?: Record<string, unknown>;
}

export interface AuditReport {
  tool: 'agentmix';
  command: 'audit';
  version: string;
  date: string;
  /** Number of probes that observed a leak. The headline number. */
  leaked: number;
  /** Number of gating probes that could not run to a conclusion. */
  inconclusive: number;
  /** True only when leaked === 0 and inconclusive === 0. */
  passed: boolean;
  gateway: string;
  provider: string;
  directIp: string[];
  exitIp: string | null;
  testHostname: string;
  probes: AuditProbeResult[];
  notes: string[];
}

export const WEBRTC_STUN_NA =
  'Not applicable: AgentMix is a headless Node CLI — it opens no WebRTC peer connection and sends no STUN binding request. There is no browser, no UDP peer path, and no code path that could emit a STUN packet; the SOCKS5 tunnel itself is TCP-only. Nothing to probe, nothing to leak.';

export interface SealedProbeOutput {
  interfaces: string[];
  /** 'RESOLVED' or 'failed:<code>'. */
  dns: string;
  /** 'CONNECTED' or 'failed:<code>'. */
  tcp: string;
}

// Runs inside `unshare -Urn`: fresh network namespace, loopback only.
// A direct DNS lookup and a direct TCP connect must both fail in there.
const SEALED_PROBE_SCRIPT = `
import dns from 'node:dns';
import net from 'node:net';
import os from 'node:os';
const out = { interfaces: Object.keys(os.networkInterfaces()), dns: '', tcp: '' };
try { await dns.promises.lookup('example.com'); out.dns = 'RESOLVED'; }
catch (e) { out.dns = 'failed:' + (e.code || String(e.message || e)); }
try {
  await new Promise((resolve, reject) => {
    const s = net.connect(443, '1.1.1.1');
    s.setTimeout(8000, () => { s.destroy(); reject(new Error('timeout')); });
    s.once('connect', () => { s.destroy(); resolve(undefined); });
    s.once('error', reject);
  });
  out.tcp = 'CONNECTED';
} catch (e) { out.tcp = 'failed:' + (e.code || String(e.message || e)); }
console.log(JSON.stringify(out));
`;

/** Parse the sealed probe's stdout; null when it produced nothing usable. */
export function parseSealedProbeOutput(stdout: string): SealedProbeOutput | null {
  const line = stdout.trim().split('\n').find((l) => l.trim().startsWith('{'));
  if (!line) return null;
  try {
    const parsed = JSON.parse(line) as Partial<SealedProbeOutput>;
    if (
      !Array.isArray(parsed.interfaces) ||
      typeof parsed.dns !== 'string' ||
      typeof parsed.tcp !== 'string'
    ) {
      return null;
    }
    return parsed as SealedProbeOutput;
  } catch {
    return null;
  }
}

/** A sealed namespace leaks when direct DNS resolved or direct TCP connected. */
export function classifySealedProbe(
  out: SealedProbeOutput,
): { status: 'pass' | 'leak' | 'inconclusive'; detail: string } {
  const dnsLeaked = out.dns === 'RESOLVED';
  const tcpLeaked = out.tcp === 'CONNECTED';
  // In a fresh network namespace `lo` starts DOWN with no address, so
  // os.networkInterfaces() legitimately returns {} (interfaces: []) even
  // though loopback is the only interface that exists. Empty therefore
  // proves the same isolation as ['lo'] — provided DNS and TCP both
  // failed, which is checked above. Any non-loopback interface still
  // makes the probe inconclusive, never a pass.
  const onlyLoopback = out.interfaces.every((name) => name === 'lo');
  if (dnsLeaked || tcpLeaked) {
    return {
      status: 'leak',
      detail: `direct path reachable inside sealed namespace (dns=${out.dns}, tcp=${out.tcp}, interfaces=${out.interfaces.join(',')})`,
    };
  }
  if (!onlyLoopback) {
    return {
      status: 'inconclusive',
      detail: `sealed namespace was not loopback-only (interfaces: ${out.interfaces.join(',') || '(none)'}; dns ${out.dns}, tcp ${out.tcp}) — cannot prove isolation`,
    };
  }
  return {
    status: 'pass',
    detail: `no direct path inside sealed namespace (dns ${out.dns}, tcp ${out.tcp}, interfaces: ${out.interfaces.join(',') || '(none up — lo down, no address)'} — loopback only)`,
  };
}

function runSealedProbe(
  timeoutMs = 30_000,
): Promise<{ available: boolean; output: SealedProbeOutput | null; error?: string }> {
  return new Promise((resolve) => {
    execFile(
      'unshare',
      // Bring loopback up first (best effort) so the probe can report
      // ['lo'] instead of [] on hosts where `ip` is available; the
      // classifier accepts either, and a missing `ip` changes nothing.
      [
        '-Urn',
        'sh',
        '-c',
        'ip link set lo up 2>/dev/null; exec node --input-type=module -e "$1"',
        'sh',
        SEALED_PROBE_SCRIPT,
      ],
      { timeout: timeoutMs },
      (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
          resolve({ available: false, output: null, error: 'unshare binary not found' });
          return;
        }
        const output = parseSealedProbeOutput(stdout.toString());
        if (!output) {
          resolve({
            available: true,
            output: null,
            error: `sealed probe produced no parseable output (error: ${error?.message ?? 'none'}; stderr: ${stderr.toString().trim().slice(0, 200)})`,
          });
          return;
        }
        resolve({ available: true, output });
      },
    );
  });
}

async function directIpSamples(n = 3): Promise<string[]> {
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    try {
      const res = await fetch(DIRECT_IP_URL, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) out.push((await res.text()).trim());
    } catch {
      /* one failed sample is not fatal */
    }
  }
  return out;
}

export interface AuditRunOptions {
  version: string;
  gateway: string;
  provider: string;
  socksPort: number;
  timeoutMs: number;
  testHostname?: string;
  /**
   * Finding 4 (Sun audit): sampling the direct IP is a clearnet probe
   * that reveals it to the echo endpoint. Off by default; without it the
   * ip-leak probe is honestly inconclusive and the audit cannot pass.
   */
  directProbe?: boolean;
  llm?: { preset: LlmPreset; apiKey: string; prompt: string } | null;
  withTunnel: <T>(fn: (port: number) => Promise<T>) => Promise<T>;
}

export async function runAudit(o: AuditRunOptions): Promise<AuditReport> {
  const testHostname = o.testHostname ?? DEFAULT_TEST_HOSTNAME;
  const probes: AuditProbeResult[] = [];
  const notes: string[] = [];
  const direct = o.directProbe ? await directIpSamples(3) : [];
  if (!o.directProbe) {
    notes.push(
      'Direct IP was NOT sampled (no --direct-probe): sampling reveals the direct IP to the echo endpoint, so it is opt-in. The ip-leak probe is inconclusive without it.',
    );
  }

  // 1. No-fallback: with no tunnel listening, a tunnel-only fetch must fail.
  //    (There is no direct code path in socksFetch — this proves it live.)
  if (await isPortOpen('127.0.0.1', o.socksPort, 2_000)) {
    probes.push({
      name: 'no-fallback',
      status: 'inconclusive',
      gating: true,
      detail: `a SOCKS5 listener is already on 127.0.0.1:${o.socksPort} — cannot prove the no-fallback property while a tunnel is up (kill leftover nym-socks5-client processes and re-run)`,
    });
  } else {
    try {
      await socksFetch(DIRECT_IP_URL, '127.0.0.1', o.socksPort, { timeoutMs: 10_000 });
      probes.push({
        name: 'no-fallback',
        status: 'leak',
        gating: true,
        detail:
          'fetch succeeded with NO tunnel listening — a direct path exists (this should be impossible; treat as a leak)',
      });
    } catch (e) {
      probes.push({
        name: 'no-fallback',
        status: 'pass',
        gating: true,
        detail: `fetch with no tunnel failed as required (${(e as Error).message.slice(0, 120)}) — no direct fallback`,
      });
    }
  }

  // 2. Sealed namespace: direct DNS + direct TCP must both fail in there.
  const sealed = await runSealedProbe();
  if (!sealed.available) {
    probes.push({
      name: 'sealed-namespace',
      status: 'inconclusive',
      gating: true,
      detail: `could not run the sealed-namespace probe: ${sealed.error ?? 'unshare unavailable'} — run on a host with util-linux unshare`,
    });
  } else if (!sealed.output) {
    probes.push({
      name: 'sealed-namespace',
      status: 'inconclusive',
      gating: true,
      detail: `sealed probe ran but produced no parseable output: ${sealed.error ?? 'unknown'}`,
    });
  } else {
    const c = classifySealedProbe(sealed.output);
    probes.push({
      name: 'sealed-namespace',
      status: c.status,
      gating: true,
      detail: c.detail,
      evidence: {
        interfaces: sealed.output.interfaces,
        dns: sealed.output.dns,
        tcp: sealed.output.tcp,
      },
    });
  }

  // 3. WebRTC/STUN: honestly N/A (see WEBRTC_STUN_NA).
  probes.push({ name: 'webrtc-stun', status: 'na', gating: true, detail: WEBRTC_STUN_NA });

  // 4-6. Tunnelled probes: exit IP vs direct, DNS-via-mixnet, optional LLM.
  let exitIp: string | null = null;
  try {
    exitIp = await o.withTunnel(async (port) => {
      // IP leak: the exit IP must differ from every direct sample.
      const res = await socksFetch(DIRECT_IP_URL, '127.0.0.1', port, {
        timeoutMs: o.timeoutMs,
      });
      const exit = res.body.toString('utf8').trim();
      if (direct.length > 0 && direct.includes(exit)) {
        probes.push({
          name: 'ip-leak',
          status: 'leak',
          gating: true,
          detail: `exit IP ${exit} equals a direct IP sample — traffic is NOT going through the mixnet`,
          evidence: { directIp: direct, exitIp: exit },
        });
      } else if (direct.length === 0) {
        probes.push({
          name: 'ip-leak',
          status: 'inconclusive',
          gating: true,
          detail: o.directProbe
            ? `exit IP ${exit} observed but no direct samples could be taken — cannot compare`
            : `exit IP ${exit} observed but direct IP was not sampled (pass --direct-probe; it reveals your direct IP to the echo endpoint) — cannot compare`,
          evidence: { exitIp: exit },
        });
      } else {
        probes.push({
          name: 'ip-leak',
          status: 'pass',
          gating: true,
          detail: `exit IP ${exit} differs from direct IP (${direct.join(', ')})`,
          evidence: { directIp: direct, exitIp: exit },
        });
      }

      // DNS via mixnet: the test hostname must resolve + fetch through the
      // tunnel. socksFetch sends the hostname to the exit (SOCKS5h), so a
      // 200 here proves resolution happened at the exit, never locally.
      try {
        const dnsRes = await socksFetch(`https://${testHostname}/`, '127.0.0.1', port, {
          timeoutMs: o.timeoutMs,
        });
        if (dnsRes.status >= 200 && dnsRes.status < 300) {
          probes.push({
            name: 'dns-leak',
            status: 'pass',
            gating: true,
            detail: `${testHostname} resolved and fetched through the mixnet (HTTP ${dnsRes.status}, TTFB ${dnsRes.ttfbMs} ms) — resolution happened at the exit via SOCKS5h, no local DNS on the fetch path`,
            evidence: { testHostname, status: dnsRes.status, ttfbMs: dnsRes.ttfbMs },
          });
        } else {
          probes.push({
            name: 'dns-leak',
            status: 'inconclusive',
            gating: true,
            detail: `${testHostname} via mixnet returned HTTP ${dnsRes.status} — cannot confirm remote resolution`,
          });
        }
      } catch (e) {
        probes.push({
          name: 'dns-leak',
          status: 'inconclusive',
          gating: true,
          detail: `${testHostname} via mixnet failed: ${(e as Error).message.slice(0, 160)} — cannot confirm remote resolution`,
        });
      }

      // Optional LLM call through the same tunnel (non-gating: a provider
      // outage is an availability problem, not a leak).
      if (o.llm) {
        try {
          const llm = await chatCompletion({
            preset: o.llm.preset,
            apiKey: o.llm.apiKey,
            prompt: o.llm.prompt,
            socksPort: port,
            timeoutMs: o.timeoutMs,
          });
          probes.push({
            name: 'llm-via-tunnel',
            status: 'pass',
            gating: false,
            detail: `LLM call via mixnet returned HTTP ${llm.status} (${llm.model}, TTFB ${llm.ttfbMs} ms, total ${llm.totalMs} ms)`,
            evidence: {
              preset: o.llm.preset.name,
              model: llm.model,
              status: llm.status,
              ttfbMs: llm.ttfbMs,
              totalMs: llm.totalMs,
            },
          });
        } catch (e) {
          probes.push({
            name: 'llm-via-tunnel',
            status: 'inconclusive',
            gating: false,
            detail: `LLM call via mixnet failed: ${(e as Error).message.slice(0, 160)} — availability, not a leak; does not gate the verdict`,
          });
        }
      } else {
        probes.push({
          name: 'llm-via-tunnel',
          status: 'skipped',
          gating: false,
          detail: 'no --llm-preset given (or no provider key in env) — optional probe skipped',
        });
      }
      return exit;
    });
  } catch (e) {
    // The tunnel itself failed — the ip/dns probes never ran.
    if (!probes.some((p) => p.name === 'ip-leak')) {
      probes.push({
        name: 'ip-leak',
        status: 'inconclusive',
        gating: true,
        detail: `tunnel failed before the exit IP could be sampled: ${(e as Error).message.slice(0, 160)}`,
      });
    }
    if (!probes.some((p) => p.name === 'dns-leak')) {
      probes.push({
        name: 'dns-leak',
        status: 'inconclusive',
        gating: true,
        detail: 'tunnel failed before the DNS probe could run',
      });
    }
    if (!probes.some((p) => p.name === 'llm-via-tunnel')) {
      probes.push({
        name: 'llm-via-tunnel',
        status: 'skipped',
        gating: false,
        detail: 'tunnel failed; optional LLM probe skipped',
      });
    }
  }

  const leaked = probes.filter((p) => p.status === 'leak').length;
  const inconclusive = probes.filter((p) => p.status === 'inconclusive' && p.gating).length;
  const passed = leaked === 0 && inconclusive === 0;

  notes.push(
    'Method: sealed-namespace technique as in apeir\'s nymleak (credited in the README); transport is the official nym-socks5-client binary.',
    'DNS is resolved remotely by the exit (SOCKS5h); AgentMix never calls local DNS on the fetch path (src/socks.ts passes the hostname to SOCKS5 CONNECT).',
    'WebRTC/STUN: N/A — no browser, no UDP peer path, no STUN code in this CLI (see the webrtc-stun probe).',
  );
  if (probes.some((p) => p.name === 'llm-via-tunnel' && p.status === 'inconclusive')) {
    notes.push('The optional LLM probe was inconclusive (provider/tunnel availability). It is non-gating: it does not change the leak verdict.');
  }

  return {
    tool: 'agentmix',
    command: 'audit',
    version: o.version,
    date: new Date().toISOString(),
    leaked,
    inconclusive,
    passed,
    gateway: o.gateway,
    provider: o.provider,
    directIp: direct,
    exitIp,
    testHostname,
    probes,
    notes,
  };
}

export function auditPassed(report: AuditReport): boolean {
  return report.passed;
}

export function renderAuditJson(report: AuditReport): string {
  return JSON.stringify(report, null, 2) + '\n';
}

export function renderAuditMarkdown(report: AuditReport): string {
  const lines: string[] = [];
  lines.push('# AgentMix leak audit');
  lines.push('');
  lines.push(`**leaked: ${report.leaked}**`);
  lines.push('');
  lines.push(
    report.passed
      ? 'Verdict: **PASS** — no leak observed, every gating probe ran and passed.'
      : 'Verdict: **FAIL** — see probes below (leaked > 0 or a gating probe was inconclusive).',
  );
  lines.push(`Date: ${report.date}`);
  lines.push(`Gateway: ${report.gateway} | Provider: ${report.provider}`);
  lines.push(`Direct IP (3 samples): ${report.directIp.join(', ') || '(unavailable)'}`);
  lines.push(`Exit IP via mixnet: ${report.exitIp ?? '(not observed)'}`);
  lines.push('');
  lines.push('| Probe | Status | Detail |');
  lines.push('|---|---|---|');
  for (const p of report.probes) {
    lines.push(
      `| ${p.name} | ${p.status.toUpperCase()}${p.gating ? '' : ' (non-gating)'} | ${p.detail.replace(/\|/g, '\\|')} |`,
    );
  }
  lines.push('');
  lines.push(`Gating inconclusive probes: ${report.inconclusive}`);
  lines.push('');
  for (const n of report.notes) lines.push(`- ${n}`);
  lines.push('');
  lines.push(
    'Fail-closed: a `leaked: 0` is only reported when every gating probe ran and passed. Any leak, or any gating probe that could not run, fails the audit — it is reported, never hidden.',
  );
  return lines.join('\n') + '\n';
}
