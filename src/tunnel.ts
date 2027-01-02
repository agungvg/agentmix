// Lifecycle for the official nym-socks5-client binary (v1.1.90, proven in M0).
//
// The binary is the ONLY transport. mix-fetch is browser-only and is not
// used anywhere in this codebase. If the tunnel is down, calls fail —
// AgentMix never falls back to a direct connection.

import { spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants, existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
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

/** Resolve a bare command name against PATH (no shell, no execution). */
export function resolveBinaryPath(binary: string, pathEnv = process.env.PATH ?? ''): string | null {
  if (binary.includes('/')) return existsSync(binary) ? binary : null;
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, binary);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch { /* keep looking */ }
  }
  return null;
}

export function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Finding 3 (Sun audit): the tunnel binary was executed with no integrity
 * check. When MIXAGENT_NYM_BIN_SHA256 is set, the binary must match it
 * exactly or AgentMix refuses to run it. Hashes are platform/version
 * specific, so the pin is operator-supplied rather than baked in; unset
 * means "no pin configured" and is reported as such, never as verified.
 */
export function verifyBinaryHash(
  binary: string,
  expected = process.env.MIXAGENT_NYM_BIN_SHA256,
): { pinned: boolean; path: string | null; sha256: string | null } {
  if (!expected) return { pinned: false, path: resolveBinaryPath(binary), sha256: null };
  const want = expected.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) {
    throw new Error('MIXAGENT_NYM_BIN_SHA256 must be 64 hex chars (a sha256 digest)');
  }
  const path = resolveBinaryPath(binary);
  if (!path) throw new Error(`cannot hash nym-socks5-client: ${binary} not found`);
  const got = sha256File(path);
  const ok = timingSafeEqual(Buffer.from(got, 'hex'), Buffer.from(want, 'hex'));
  if (!ok) {
    throw new Error(
      `nym-socks5-client sha256 mismatch for ${path}: got ${got}, pinned ${want} — refusing to run an unverified binary`,
    );
  }
  return { pinned: true, path, sha256: got };
}

/**
 * Finding 1 (Sun audit, High): a listener already on the SOCKS port must
 * never be trusted as the mixnet just because the port is open. Even with
 * explicit --reuse-tunnel, the listener must at least speak SOCKS5
 * no-auth greeting. This proves protocol, not identity — reuse stays an
 * explicit operator opt-in for a client they started themselves.
 */
export function probeSocks5(host: string, port: number, timeoutMs = 3_000): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(timeoutMs, () => finish(false));
    s.once('error', () => finish(false));
    s.once('connect', () => s.write(Buffer.from([0x05, 0x01, 0x00])));
    s.once('data', (d: Buffer) => finish(d.length >= 2 && d[0] === 0x05 && d[1] === 0x00));
  });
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
  try {
    if (lstatSync(configDir).isSymbolicLink()) {
      throw new Error(`identity "${o.id}" config dir is a symlink — refusing to trust it, use a fresh --id`);
    }
  } catch (e) {
    if ((e as Error).message.includes('symlink')) throw e;
  }
  let haystack = '';
  const walk = (dir: string, depth: number): void => {
    if (depth > 3 || haystack.length > 1_000_000) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue; // never follow symlinks out of the config dir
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
  // Exact token match, not substring: a config containing the wanted
  // value as part of a longer string must not verify.
  const missing = wanted.filter((v) => {
    const esc = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return !new RegExp(`(?<![A-Za-z0-9_-])${esc}(?![A-Za-z0-9_-])`).test(haystack);
  });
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
  verifyBinaryHash(binary);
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
  verifyBinaryHash(binary);
  // Anti-race (finding 1): refuse if anything already listens, checked
  // again here at spawn time — a listener appearing between the caller's
  // check and spawn must not be mistaken for our client below.
  if (await isPortOpen('127.0.0.1', port, 1_000)) {
    throw new Error(
      `127.0.0.1:${port} already has a listener — refusing to start/trust an unknown SOCKS5 service`,
    );
  }
  const child = spawn(binary, buildRunArgs(o.id, port), {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  let childExited = false;
  child.on('error', () => { childExited = true; });
  child.on('exit', () => { childExited = true; });
  const up = await waitForPort('127.0.0.1', port, timeoutMs);
  if (up && childExited) {
    throw new Error(
      `nym-socks5-client (id ${o.id}) exited but 127.0.0.1:${port} is listening — that listener is not ours, refusing to trust it`,
    );
  }
  if (up && !(await probeSocks5('127.0.0.1', port))) {
    try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ }
    throw new Error(
      `listener on 127.0.0.1:${port} does not speak SOCKS5 — refusing to trust it as the mixnet`,
    );
  }
  if (up && childExited) {
    throw new Error(
      `nym-socks5-client (id ${o.id}) exited after probe but 127.0.0.1:${port} is listening — race listener, refusing to trust it`,
    );
  }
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
