// Lifecycle for the official nym-socks5-client binary (v1.1.90, proven in M0).
//
// The binary is the ONLY transport. mix-fetch is browser-only and is not
// used anywhere in this codebase. If the tunnel is down, calls fail —
// AgentMix never falls back to a direct connection.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';
import { DEFAULT_GATEWAY, DEFAULT_PROVIDER, NYM_NODES_FEED } from './presets.js';

export interface TunnelOptions {
  /** Client identity id. Fresh ids rotate the exit (IPR-stall recovery). */
  id: string;
  /** ed25519 identity key of the entry gateway. */
  gatewayEd?: string;
  /** Network Requester address of the exit provider. */
  provider?: string;
  /** Local SOCKS5 port. Default 1080. */
  port?: number;
  /** Path to the nym-socks5-client binary. Env MIXAGENT_NYM_BIN wins. */
  binary?: string;
}

export function resolveBinary(explicit?: string): string {
  return explicit ?? process.env.MIXAGENT_NYM_BIN ?? 'nym-socks5-client';
}

export function validateIdentityId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id)) {
    throw new Error('identity id must be 1-64 chars: letters, digits, hyphen or underscore');
  }
  return id;
}

export function clientConfigDir(id: string): string {
  return join(homedir(), '.nym', 'socks5-clients', validateIdentityId(id));
}

export function newIdentityId(prefix = 'mixagent'): string {
  const rand = randomBytes(4).toString('hex');
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function buildInitArgs(o: Required<Pick<TunnelOptions, 'id'>> & TunnelOptions): string[] {
  const args = [
    'init',
    '--id', o.id,
    '--use-reply-surbs', 'true',
    '--provider', o.provider ?? DEFAULT_PROVIDER.networkRequester,
  ];
  if (o.gatewayEd ?? DEFAULT_GATEWAY.ed25519) {
    args.push('--gateway', o.gatewayEd ?? DEFAULT_GATEWAY.ed25519);
  }
  return args;
}

export function buildRunArgs(id: string, port = 1080): string[] {
  validateIdentityId(id);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`invalid SOCKS5 port: ${port}`);
  }
  // Official nym-socks5-client: --host/--port override stored values for
  // this run. Passing them makes --socks-port real instead of silently
  // waiting on a port the client never opened.
  return ['run', '--id', id, '--host', '127.0.0.1', '--port', String(port)];
}

/**
 * An existing identity is bound to the gateway/provider chosen at init.
 * Silently reusing it after the caller asked for another gateway/provider
 * would make reports lie, so verify the stored config text when present.
 * If the config cannot be found/read, fail closed and ask for a fresh id.
 */
export function verifyExistingIdentity(configDir: string, o: TunnelOptions): void {
  const wanted = [o.provider ?? DEFAULT_PROVIDER.networkRequester, o.gatewayEd ?? DEFAULT_GATEWAY.ed25519]
    .filter((v): v is string => Boolean(v));
  let haystack = '';
  const walk = (dir: string, depth: number): void => {
    if (depth > 3 || haystack.length > 1_000_000) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (/\.(toml|json|txt)$/i.test(e.name)) {
        try { haystack += readFileSync(full, 'utf8') + '\n'; } catch { /* unreadable config handled below */ }
      }
    }
  };
  walk(configDir, 0);
  if (!haystack) {
    throw new Error(
      `identity "${o.id}" already exists but its config could not be verified — use a fresh --id`,
    );
  }
  const missing = wanted.filter((v) => !haystack.includes(v));
  if (missing.length > 0) {
    throw new Error(
      `identity "${o.id}" was initialised with a different gateway/provider — use a fresh --id for the requested route`,
    );
  }
}

function runAndCapture(
  binary: string,
  args: string[],
  timeoutMs: number,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`nym-socks5-client ${args[0]} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`cannot run ${binary}: ${e.message} — is nym-socks5-client installed?`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/**
 * Initialise a client identity. Skipped when the config dir already exists
 * (init is not idempotent — re-running it on an existing id fails).
 * Throws on non-zero exit; the caller must NOT proceed to a direct fetch.
 */
export async function initIdentity(
  binary: string,
  o: TunnelOptions,
  timeoutMs = 120_000,
): Promise<void> {
  validateIdentityId(o.id);
  const configDir = clientConfigDir(o.id);
  if (existsSync(configDir)) {
    verifyExistingIdentity(configDir, o);
    return;
  }
  const args = buildInitArgs(o as Required<Pick<TunnelOptions, 'id'>> & TunnelOptions);
  const { code, stdout, stderr } = await runAndCapture(binary, args, timeoutMs);
  if (code !== 0) {
    const tail = (stdout + stderr).trim().split('\n').slice(-8).join('\n');
    throw new Error(`nym-socks5-client init failed (exit ${code}):\n${tail}`);
  }
}

export function isPortOpen(host: string, port: number, timeoutMs = 2_000): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    s.setTimeout(timeoutMs, () => { s.destroy(); resolve(false); });
    s.once('connect', () => { s.end(); resolve(true); });
    s.once('error', () => resolve(false));
  });
}

async function waitForPort(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isPortOpen(host, port, 2_000)) return true;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return false;
}

export interface RunningTunnel {
  id: string;
  port: number;
  /** Child process when AgentMix started it; null when reusing an existing one. */
  child: ChildProcess | null;
}

/**
 * Start the SOCKS5 client detached (own process group, survives the parent)
 * and wait until it listens. Throws if it never listens — fail closed.
 */
export async function startClient(
  binary: string,
  o: TunnelOptions,
  timeoutMs = 90_000,
): Promise<RunningTunnel> {
  const port = o.port ?? 1080;
  const child = spawn(binary, buildRunArgs(o.id, port), {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  child.on('error', () => { /* start failure surfaces via waitForPort */ });
  const up = await waitForPort('127.0.0.1', port, timeoutMs);
  if (!up) {
    try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ }
    throw new Error(
      `nym-socks5-client (id ${o.id}) did not listen on 127.0.0.1:${port} within ${timeoutMs} ms — tunnel down, refusing to continue`,
    );
  }
  return { id: o.id, port, child };
}

export async function stopClient(t: RunningTunnel): Promise<void> {
  if (!t.child?.pid) return;
  try { process.kill(-t.child.pid, 'SIGTERM'); } catch { return; }
  await new Promise((r) => setTimeout(r, 2_000));
  // Verify the port actually closed. The process-group kill can miss a
  // client that already reparented (M1 left one stray behind, PID 71521)
  // — fall back to killing the pid directly, then SIGKILL the group.
  if (await isPortOpen('127.0.0.1', t.port, 1_000)) {
    try { process.kill(t.child.pid, 'SIGKILL'); } catch { /* gone */ }
    await new Promise((r) => setTimeout(r, 1_000));
    try { process.kill(-t.child.pid, 'SIGKILL'); } catch { /* gone */ }
  }
}

export interface DescribedNode {
  nodeId: number;
  hostname: string | null;
  ed25519: string | null;
  networkRequester: string | null;
  roles: { entry: boolean; exit_nr: boolean; exit_ipr: boolean };
}

/** Fetch the nym-api described-nodes feed (the source M0 §12 used). */
export async function fetchDescribedNodes(
  feedUrl: string = NYM_NODES_FEED,
  timeoutMs = 60_000,
): Promise<DescribedNode[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(feedUrl, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`nym-nodes feed HTTP ${res.status}`);
    const json = (await res.json()) as { data?: unknown[] };
    const data = Array.isArray(json.data) ? json.data : [];
    return data
      .map((n) => {
        const rec = n as Record<string, unknown>;
        const desc = (rec.description ?? {}) as Record<string, unknown>;
        const host = (desc.host_information ?? {}) as Record<string, unknown>;
        const keys = (host.keys ?? {}) as Record<string, unknown>;
        const roles = (desc.declared_role ?? {}) as Record<string, unknown>;
        return {
          nodeId: rec.node_id as number,
          hostname: (host.hostname as string | null) ?? null,
          ed25519: (keys.ed25519 as string | null) ?? null,
          networkRequester:
            ((desc.network_requester as Record<string, unknown> | null)?.address as string | null) ?? null,
          roles: {
            entry: roles.entry === true,
            exit_nr: roles.exit_nr === true,
            exit_ipr: roles.exit_ipr === true,
          },
        } satisfies DescribedNode;
      })
      .filter((n) => n.hostname);
  } finally {
    clearTimeout(timer);
  }
}

export function findNodeByHostname(
  nodes: DescribedNode[],
  hostname: string,
): DescribedNode | null {
  return nodes.find((n) => n.hostname === hostname) ?? null;
}
