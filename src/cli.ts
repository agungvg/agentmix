#!/usr/bin/env node
// mixagent — route an agent's HTTP API traffic through the Nym mixnet.
// Fail-closed: if the tunnel is down, the command fails. No clearnet fallback.

import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  DEFAULT_GATEWAY,
  DEFAULT_PROVIDER,
  getLlmPreset,
  parseRotateMode,
  type LlmPreset,
  type RotateMode,
} from './presets.js';
import { renderAuditJson, renderAuditMarkdown, runAudit } from './audit.js';
import { socksFetch } from './socks.js';
import {
  fetchDescribedNodes,
  findNodeByHostname,
  initIdentity,
  isPortOpen,
  newIdentityId,
  probeSocks5,
  resolveBinary,
  startClient,
  stopClient,
  type RunningTunnel,
} from './tunnel.js';
import { chatCompletion } from './llm.js';
import { createGatewayServer, listenGateway } from './gateway.js';
import { VERSION } from './version.js';

const DIRECT_IP_URL = 'https://checkip.amazonaws.com';

const USAGE = `mixagent ${VERSION} — route agent traffic through the Nym mixnet (no clearnet fallback)

Usage:
  mixagent fetch <url> [--rotate per-call|per-task|off] [--json]
  mixagent llm --preset groq|openrouter|gemini --prompt "..." [--model M] [--rotate ...] [--json]
  mixagent run -- <command...> [--rotate per-task|off]
  mixagent check [--json]
  mixagent audit [--out <prefix>] [--llm-preset groq|openrouter|gemini] [--json]
  mixagent serve --upstream <https://host> [--listen-port <n>] [--upstream-key-env <ENV>]

Tunnel options (all commands):
  --gateway <ed25519>     entry gateway identity key (default: proven aethergate gw-us-01)
  --provider <NR address> exit provider (default: proven Oceanus us-node2)
  --gateway-hostname <h>  resolve gateway+provider from the nym-api feed by hostname
  --provider-hostname <h> resolve exit provider from the nym-api feed by hostname
  --id <id>               client identity (default: fresh per task/call)
  --socks-port <n>        local SOCKS5 port (default 1080)
  --reuse-tunnel          reuse a listener you started yourself (default: refuse unknown listeners)
  --direct-probe          allow direct (clearnet) probes: direct-IP samples and
                          nym-api feed lookups reveal your direct IP to those
                          endpoints. Off by default; check/audit need it to
                          compare exit vs direct.
  --pass-env <NAME>       run only: pass one named env var to the child
                          (secret-looking vars are stripped by default)
  --timeout <ms>          per-request timeout (default 120000)

Serve options:
  --upstream <url>        upstream API origin to forward through the mixnet
  --listen-port <n>       loopback port for the local gateway (default 8791)
  --upstream-key-env <E>  env var holding the upstream API key (injected by
                          the gateway)
  --local-token-env <E>   env var holding the local gateway token the agent
                          must present as its api-key (default:
                          MIXAGENT_GATEWAY_TOKEN, else generated + printed)

Audit options:
  --out <prefix>          audit report prefix (default "audit" → audit.json + audit.md)
  --llm-preset <name>     optional LLM probe inside the audit (key from env)

Env:
  MIXAGENT_NYM_BIN   path to nym-socks5-client (default: on PATH)
  MIXAGENT_NYM_BIN_SHA256  optional sha256 pin; binary must match or refuse
  GROQ_API_KEY / OPENROUTER_API_KEY / GEMINI_API_KEY   provider keys for 'llm' (never stored by mixagent)
`;

interface CliOptions {
  command: string;
  positional: string[];
  rotate: RotateMode;
  json: boolean;
  gatewayEd?: string;
  provider?: string;
  gatewayHostname?: string;
  providerHostname?: string;
  id?: string;
  socksPort: number;
  timeoutMs: number;
  preset?: string;
  prompt?: string;
  model?: string;
  out?: string;
  llmPreset?: string;
  reuseTunnel: boolean;
  directProbe: boolean;
  passEnv: string[];
  upstream?: string;
  listenPort: number;
  upstreamKeyEnv?: string;
  localTokenEnv?: string;
}

function parseBoundedInt(raw: string, flag: string, min: number, max: number): number {
  if (!/^\d+$/.test(raw)) throw new Error(`${flag} must be an integer between ${min} and ${max}`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`${flag} must be an integer between ${min} and ${max}`);
  }
  return n;
}

export function parseArgs(argv: string[]): CliOptions {
  const o: CliOptions = {
    command: argv[0] === '--version' || argv[0] === '-V' ? 'version' : argv[0] === '--help' || argv[0] === '-h' ? 'help' : (argv[0] ?? ''),
    positional: [],
    rotate: 'per-task',
    json: false,
    socksPort: 1080,
    timeoutMs: 120_000,
    reuseTunnel: false,
    directProbe: false,
    passEnv: [],
    listenPort: 8791,
  };
  let i = 1;
  let afterDashDash = false;
  while (i < argv.length) {
    const a = argv[i];
    if (afterDashDash) {
      o.positional.push(a);
      i++;
      continue;
    }
    if (a === '--') {
      afterDashDash = true;
      i++;
      continue;
    }
    const flag = (name: string): string | undefined => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) {
        throw new Error(`flag ${name} needs a value`);
      }
      i += 2;
      return v;
    };
    if (a === '--json') { o.json = true; i++; }
    else if (a === '--rotate') o.rotate = parseRotateMode(flag('--rotate'));
    else if (a === '--gateway') o.gatewayEd = flag('--gateway');
    else if (a === '--provider') o.provider = flag('--provider');
    else if (a === '--gateway-hostname') o.gatewayHostname = flag('--gateway-hostname');
    else if (a === '--provider-hostname') o.providerHostname = flag('--provider-hostname');
    else if (a === '--out') o.out = flag('--out');
    else if (a === '--llm-preset') o.llmPreset = flag('--llm-preset');
    else if (a === '--id') o.id = flag('--id');
    else if (a === '--socks-port') o.socksPort = parseBoundedInt(flag('--socks-port')!, '--socks-port', 1, 65535);
    else if (a === '--timeout') o.timeoutMs = parseBoundedInt(flag('--timeout')!, '--timeout', 1, 3_600_000);
    else if (a === '--preset') o.preset = flag('--preset');
    else if (a === '--prompt') o.prompt = flag('--prompt');
    else if (a === '--model') o.model = flag('--model');
    else if (a === '--reuse-tunnel') { o.reuseTunnel = true; i++; }
    else if (a === '--direct-probe') { o.directProbe = true; i++; }
    else if (a === '--pass-env') {
      const name = flag('--pass-env')!;
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`--pass-env needs an env var name, got ${name}`);
      o.passEnv.push(name);
    }
    else if (a === '--upstream') o.upstream = flag('--upstream');
    else if (a === '--listen-port') o.listenPort = parseBoundedInt(flag('--listen-port')!, '--listen-port', 1, 65535);
    else if (a === '--upstream-key-env') o.upstreamKeyEnv = flag('--upstream-key-env');
    else if (a === '--local-token-env') o.localTokenEnv = flag('--local-token-env');
    else if (a === '--version' || a === '-V') { o.command = 'version'; i++; }
    else if (a === '--help' || a === '-h') { o.command = 'help'; i++; }
    else if (a.startsWith('--')) throw new Error(`unknown flag ${a}`);
    else { o.positional.push(a); i++; }
  }
  return o;
}

const SECRET_ENV_RE =
  /(API[_-]?KEY|ACCESS[_-]?KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|CREDENTIAL|AUTH|SESSION|COOKIE|MNEMONIC|SEED)/i;

/**
 * Finding 2 (Sun audit): `run` handed the child the full parent env —
 * provider API keys included — plus ALL_PROXY, so a wrapped tool could
 * read keys it never needed and exfiltrate them through the tunnel.
 * Secret-looking vars are stripped by default; --pass-env NAME opts one
 * back in explicitly. Proxy vars from the parent are replaced, never
 * inherited, so a stale clearnet proxy cannot shadow the tunnel.
 */
export function buildRunEnv(
  parentEnv: NodeJS.ProcessEnv,
  socksPort: number,
  passEnv: string[] = [],
): NodeJS.ProcessEnv {
  const pass = new Set(passEnv);
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(parentEnv)) {
    if (v === undefined) continue;
    if (/^(all_proxy|http_proxy|https_proxy|no_proxy)$/i.test(k)) continue;
    if (SECRET_ENV_RE.test(k) && !pass.has(k)) continue;
    env[k] = v;
  }
  env.ALL_PROXY = `socks5h://127.0.0.1:${socksPort}`;
  env.all_proxy = `socks5h://127.0.0.1:${socksPort}`;
  env.NO_PROXY = '127.0.0.1,localhost';
  env.no_proxy = '127.0.0.1,localhost';
  return env;
}

async function directIpSamples(n = 3): Promise<string[]> {
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    try {
      const res = await fetch(DIRECT_IP_URL, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) out.push((await res.text()).trim());
    } catch { /* one failed sample is not fatal */ }
  }
  return out;
}

interface TunnelHandle {
  tunnel: RunningTunnel | null;
  /** True when AgentMix started the client (so it must stop it). */
  owned: boolean;
}

/**
 * Ensure a SOCKS5 tunnel is listening. Reuses an already-listening port;
 * otherwise inits (once per id) + starts a client. Throws on any failure —
 * callers must not fall back to direct.
 */
async function ensureTunnel(o: CliOptions, id: string): Promise<TunnelHandle> {
  if (await isPortOpen('127.0.0.1', o.socksPort)) {
    if (!o.reuseTunnel) {
      throw new Error(
        `127.0.0.1:${o.socksPort} already has a listener — refusing to trust an unknown SOCKS5 service as the Nym mixnet. Stop it, choose --socks-port, or pass --reuse-tunnel if you started nym-socks5-client yourself.`,
      );
    }
    if (!(await probeSocks5('127.0.0.1', o.socksPort))) {
      throw new Error(
        `127.0.0.1:${o.socksPort} listener does not speak SOCKS5 — refusing to reuse it even with --reuse-tunnel`,
      );
    }
    return { tunnel: { id: 'reused', port: o.socksPort, child: null }, owned: false };
  }
  let gatewayEd = o.gatewayEd;
  let provider = o.provider;
  if ((o.providerHostname || o.gatewayHostname) && !o.directProbe) {
    // Finding 4: the nym-api feed lookup is a direct clearnet fetch and
    // reveals the direct IP. It must be an explicit operator opt-in.
    throw new Error(
      'hostname resolution fetches the nym-api feed directly (reveals your direct IP) — pass --direct-probe to allow it, or use --gateway/--provider values',
    );
  }
  if (o.providerHostname) {
    const nodes = await fetchDescribedNodes();
    const node = findNodeByHostname(nodes, o.providerHostname);
    if (!node?.networkRequester) {
      throw new Error(
        `exit provider hostname not found in feed (or it has no network_requester): ${o.providerHostname}`,
      );
    }
    provider = node.networkRequester;
  }
  if (o.gatewayHostname) {
    const nodes = await fetchDescribedNodes();
    const node = findNodeByHostname(nodes, o.gatewayHostname);
    if (!node?.ed25519) throw new Error(`gateway hostname not found in feed: ${o.gatewayHostname}`);
    gatewayEd = node.ed25519;
    if (!provider) {
      if (!node.networkRequester) {
        throw new Error(
          `gateway ${o.gatewayHostname} has no network_requester in the feed — pass --provider explicitly`,
        );
      }
      provider = node.networkRequester;
    }
  }
  const binary = resolveBinary();
  await initIdentity(binary, {
    id,
    gatewayEd: gatewayEd ?? DEFAULT_GATEWAY.ed25519,
    provider: provider ?? DEFAULT_PROVIDER.networkRequester,
  });
  const tunnel = await startClient(binary, { id, port: o.socksPort });
  return { tunnel, owned: true };
}

async function withTunnel<T>(
  o: CliOptions,
  fn: (port: number, id: string) => Promise<T>,
): Promise<T> {
  // per-call: a fresh identity per invocation; per-task: one fresh identity
  // for the whole command; off: reuse a fixed id (init skipped if it exists).
  const id = o.rotate === 'off' ? (o.id ?? 'mixagent') : (o.id ?? newIdentityId());
  const { tunnel, owned } = await ensureTunnel(o, id);
  try {
    return await fn(tunnel!.port, tunnel!.id);
  } finally {
    if (owned && tunnel) await stopClient(tunnel);
  }
}

async function cmdFetch(o: CliOptions): Promise<number> {
  const url = o.positional[0];
  if (!url) throw new Error('mixagent fetch <url>');
  const attempt = async (): Promise<{ status: number; body: string; ttfbMs: number; totalMs: number }> => {
    return await withTunnel(o, async (port) => {
      const res = await socksFetch(url, '127.0.0.1', port, { timeoutMs: o.timeoutMs });
      return { status: res.status, body: res.body.toString('utf8'), ttfbMs: res.ttfbMs, totalMs: res.totalMs };
    });
  };
  let result;
  try {
    result = await attempt();
  } catch (e) {
    // IPR tunnel stall (nym#7400): one retry on a fresh identity, then fail.
    if (o.rotate === 'off') throw e;
    process.stderr.write(`fetch failed (${(e as Error).message}); retrying once on a fresh identity\n`);
    const retryOpts = { ...o, id: newIdentityId() };
    result = await (async () => {
      return await withTunnel(retryOpts, async (port) => {
        const res = await socksFetch(url, '127.0.0.1', port, { timeoutMs: o.timeoutMs });
        return { status: res.status, body: res.body.toString('utf8'), ttfbMs: res.ttfbMs, totalMs: res.totalMs };
      });
    })();
  }
  if (o.json) {
    console.log(JSON.stringify({ url, ...result }));
  } else {
    console.log(`HTTP ${result.status}  TTFB ${result.ttfbMs} ms  total ${result.totalMs} ms`);
    console.log(result.body);
  }
  return result.status >= 200 && result.status < 300 ? 0 : 1;
}

async function cmdLlm(o: CliOptions): Promise<number> {
  if (!o.preset) throw new Error('mixagent llm needs --preset groq|openrouter|gemini');
  if (!o.prompt) throw new Error('mixagent llm needs --prompt "..."');
  const preset = getLlmPreset(o.preset);
  const apiKey = process.env[preset.envKey];
  if (!apiKey) throw new Error(`no API key: set ${preset.envKey} in the environment`);
  const runOnce = async (id: string) =>
    withTunnel({ ...o, id }, async (port) => {
      const result = await chatCompletion({
        preset,
        apiKey,
        model: o.model,
        prompt: o.prompt!,
        socksPort: port,
        timeoutMs: o.timeoutMs,
      });
      // Exit-IP evidence for the same call, on the same tunnel: the
      // rotation proof needs the exit per call, not just the LLM reply.
      let exitIp: string | null = null;
      try {
        const ipRes = await socksFetch(DIRECT_IP_URL, '127.0.0.1', port, {
          timeoutMs: 15_000,
        });
        exitIp = ipRes.body.toString('utf8').trim();
      } catch {
        /* exit-IP evidence is best-effort; the LLM result stands */
      }
      return { ...result, exitIp };
    });
  let result;
  try {
    result = await runOnce(o.rotate === 'off' ? (o.id ?? 'mixagent') : (o.id ?? newIdentityId()));
  } catch (e) {
    if (o.rotate === 'off') throw e;
    process.stderr.write(`LLM call failed (${(e as Error).message}); retrying once on a fresh identity\n`);
    result = await runOnce(newIdentityId());
  }
  if (o.json) {
    console.log(JSON.stringify({ preset: preset.name, ...result }));
  } else {
    console.log(`[${preset.name}/${result.model}] HTTP ${result.status}  TTFB ${result.ttfbMs} ms  total ${result.totalMs} ms  exit ${result.exitIp ?? '(unavailable)'}`);
    console.log(result.content);
  }
  return 0;
}

async function cmdAudit(o: CliOptions): Promise<number> {
  let llm: { preset: LlmPreset; apiKey: string; prompt: string } | null = null;
  if (o.llmPreset) {
    const preset = getLlmPreset(o.llmPreset);
    const apiKey = process.env[preset.envKey];
    if (!apiKey) {
      process.stderr.write(
        `audit: ${preset.envKey} not set — optional LLM probe skipped\n`,
      );
    } else {
      llm = {
        preset,
        apiKey,
        prompt: 'Reply with exactly the word PONG and nothing else.',
      };
    }
  }
  const auditOpts = { ...o, rotate: 'per-task' as RotateMode };
  const report = await runAudit({
    version: VERSION,
    gateway: o.gatewayHostname ?? (o.gatewayEd ? '(explicit --gateway)' : DEFAULT_GATEWAY.hostname),
    provider: o.providerHostname ?? (o.provider ? '(explicit --provider)' : DEFAULT_PROVIDER.hostname),
    socksPort: o.socksPort,
    timeoutMs: o.timeoutMs,
    directProbe: o.directProbe,
    llm,
    withTunnel: <T>(fn: (port: number) => Promise<T>) => withTunnel(auditOpts, fn),
  });
  const prefix = o.out ?? 'audit';
  writeFileSync(`${prefix}.json`, renderAuditJson(report));
  writeFileSync(`${prefix}.md`, renderAuditMarkdown(report));
  if (o.json) {
    console.log(renderAuditJson(report));
  } else {
    console.log(
      `leaked: ${report.leaked}  (gating inconclusive: ${report.inconclusive})  verdict: ${report.passed ? 'PASS' : 'FAIL'}`,
    );
    console.log(`report: ${prefix}.json + ${prefix}.md`);
    for (const p of report.probes) console.log(`  ${p.name}: ${p.status}`);
  }
  return report.passed ? 0 : 1;
}

async function cmdRun(o: CliOptions): Promise<number> {
  const cmd = o.positional;
  if (cmd.length === 0) throw new Error('mixagent run -- <command...>');
  const id = o.rotate === 'off' ? (o.id ?? 'mixagent') : (o.id ?? newIdentityId());
  const { tunnel, owned } = await ensureTunnel(o, id);
  try {
    // SOCKS5 proxy for tools that honour it (curl does). Deliberately NOT
    // setting HTTP_PROXY: the tunnel is SOCKS5, not an HTTP proxy.
    // Secret-looking env vars are stripped (finding 2); --pass-env opts in.
    const env = buildRunEnv(process.env, tunnel!.port, o.passEnv);
    const code = await new Promise<number>((resolve, reject) => {
      const child = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit', env });
      child.on('error', reject);
      child.on('close', (c) => resolve(c ?? 1));
    });
    return code;
  } finally {
    if (owned && tunnel) await stopClient(tunnel);
  }
}

async function cmdCheck(o: CliOptions): Promise<number> {
  // Finding 4: direct-IP sampling is a clearnet probe that reveals the
  // direct IP to the echo endpoint — opt-in only.
  const direct = o.directProbe ? await directIpSamples(3) : [];
  const exit = await withTunnel(o, async (port) => {
    const res = await socksFetch(DIRECT_IP_URL, '127.0.0.1', port, { timeoutMs: o.timeoutMs });
    return { ip: res.body.toString('utf8').trim(), ttfbMs: res.ttfbMs, totalMs: res.totalMs, status: res.status };
  });
  const different = direct.length > 0 && !direct.includes(exit.ip);
  const report = {
    directIp: direct,
    exitIp: exit.ip,
    exitIpDiffersFromDirect: different,
    gateway: o.gatewayHostname ?? (o.gatewayEd ? '(explicit --gateway)' : DEFAULT_GATEWAY.hostname),
    provider: o.providerHostname ?? (o.provider ? '(explicit --provider)' : DEFAULT_PROVIDER.hostname),
    ttfbMs: exit.ttfbMs,
    totalMs: exit.totalMs,
    status: exit.status,
  };
  if (o.json) console.log(JSON.stringify({ ...report, directProbe: o.directProbe }, null, 2));
  else {
    console.log(`direct IP (3 samples): ${o.directProbe ? direct.join(', ') || '(unavailable)' : '(not sampled — pass --direct-probe to compare)'}`);
    console.log(`exit IP via mixnet:     ${exit.ip}  (HTTP ${exit.status}, TTFB ${exit.ttfbMs} ms)`);
    console.log(`exit != direct:         ${different ? 'YES — routed through the mixnet' : 'NO — NOT PROVEN'}`);
  }
  return different ? 0 : 1;
}

async function cmdServe(o: CliOptions): Promise<number> {
  if (!o.upstream) throw new Error('mixagent serve needs --upstream <https://host>');
  const upstreamApiKey = o.upstreamKeyEnv ? process.env[o.upstreamKeyEnv] : undefined;
  if (o.upstreamKeyEnv && !upstreamApiKey) {
    throw new Error(`no API key: set ${o.upstreamKeyEnv} in the environment`);
  }
  const localToken = (o.localTokenEnv ? process.env[o.localTokenEnv] : process.env.MIXAGENT_GATEWAY_TOKEN)
    ?? randomBytes(24).toString('hex');
  if (o.localTokenEnv && !process.env[o.localTokenEnv]) {
    throw new Error(`no local token: set ${o.localTokenEnv} in the environment`);
  }
  return await withTunnel(o, async (port) => {
    const server = createGatewayServer({
      upstream: o.upstream!,
      socksHost: '127.0.0.1',
      socksPort: port,
      timeoutMs: o.timeoutMs,
      upstreamApiKey,
      localToken,
    });
    await listenGateway(server, o.listenPort);
    console.log(JSON.stringify({
      ready: true,
      listen: `http://127.0.0.1:${o.listenPort}`,
      upstream: o.upstream,
      via: 'nym-mixnet',
      socksPort: port,
      localToken,
    }));
    await new Promise<void>((resolve) => {
      const stop = () => server.close(() => resolve());
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    return 0;
  });
}

async function main(): Promise<number> {
  try {
    const o = parseArgs(process.argv.slice(2));
    switch (o.command) {
      case 'fetch': return await cmdFetch(o);
      case 'llm': return await cmdLlm(o);
      case 'run': return await cmdRun(o);
      case 'check': return await cmdCheck(o);
      case 'audit': return await cmdAudit(o);
      case 'serve': return await cmdServe(o);
      case 'version':
        console.log(VERSION);
        return 0;
      case 'help':
      case '--help':
      case '-h':
      case '':
        console.log(USAGE);
        return 0;
      default:
        console.error(`unknown command "${o.command}"\n${USAGE}`);
        return 2;
    }
  } catch (e) {
    console.error(`mixagent: ${(e as Error).message}`);
    return 1;
  }
}

import { pathToFileURL } from 'node:url';

// Only run as a CLI when executed directly (importing parseArgs in tests
// must not launch the command).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exit(code); });
}
