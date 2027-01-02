# AgentMix

Route an AI agent's HTTP API traffic through the **Nym mixnet** — fresh
identity per call, no clearnet fallback — and prove it with a receipt.

> The agent's traffic goes through the mixnet, or it does not go at all.

Built for the [Nym Squad League](https://forum.nym.com/c/contributions/proposals/47)
("Build with Nym"). Proposal:
[AgentMix on forum.nym.com](https://forum.nym.com/t/agentmix-a-private-traffic-router-leak-audit-for-ai-agents-build-with-nym/2842).
MIT licensed. No server, no keys held, no wallet.

**Website/demo:** [`docs/index.html`](docs/index.html) — a static, free-hosting-ready
receipt page (GitHub Pages or Vercel). It presents the recorded live evidence;
it does not run a hosted proxy and does not claim a live tunnel in the browser.

## Why

AI agents are the fastest-growing class of network clients, and every agent
call today leaks the metadata Nym exists to hide: the operator's IP, the
timing and size of each request, which provider is called and when. Nym has
tools for wallets and a chat app — it has no router for headless agents.
AgentMix is that router.

## Install

```sh
npm ci
npm run build
npm link   # or: node dist/cli.js ...
```

Requires the official `nym-socks5-client` binary (v1.1.90+, release
`nym-binaries-v2026.23-jakarta`) on `PATH`, or set `MIXAGENT_NYM_BIN`.
Node ≥ 20.

## Usage

```sh
# One fetch through the mixnet (exit IP printed vs direct IP)
mixagent fetch https://checkip.amazonaws.com

# Prove routing: direct IP (3 samples) vs exit IP.
# --direct-probe is explicit opt-in: sampling reveals your direct IP
# to the echo endpoint. Without it only the exit IP is shown.
mixagent check --direct-probe

# One real LLM call through the mixnet (key from your env, never stored)
export GROQ_API_KEY=...
mixagent llm --preset groq --prompt "Reply with exactly the word PONG."

# Prove no leak: sealed-namespace leak audit (JSON + Markdown)
mixagent audit --direct-probe --out examples/audit --llm-preset gemini

# Run any command with its traffic routed (tools must honour ALL_PROXY, e.g. curl).
# Secret-looking env vars are stripped from the child; --pass-env NAME opts one in.
mixagent run -- curl -s https://checkip.amazonaws.com

# Local LLM gateway for agents that ignore proxy env vars: point the
# agent's provider base_url at AgentMix, every request exits via Nym.
# The upstream key is injected from env. The gateway requires a local
# token (MIXAGENT_GATEWAY_TOKEN or generated+printed in the ready line);
# the agent presents it as its api-key. No token = 401.
export NVIDIA_API_KEY=...
mixagent serve --upstream https://integrate.api.nvidia.com \
  --listen-port 8791 --upstream-key-env NVIDIA_API_KEY
# then e.g. Hermes: --provider custom --base-url http://127.0.0.1:8791/v1 \
#   --api-key $MIXAGENT_GATEWAY_TOKEN -m nvidia/nemotron-3-ultra-550b-a55b
# GET /healthz and /exit-ip on the gateway prove liveness + exit IP.

# Version
mixagent --version

# Rotation proof: 3 calls, fresh identity each, exit IP printed per call
mixagent llm --preset gemini --prompt "Reply with exactly the word PONG." --rotate per-call --json
```

### Rotation

- `--rotate per-call` — a fresh mixnet identity (and exit) per call.
- `--rotate per-task` (default) — one fresh identity per command invocation.
- `--rotate off` — reuse the `mixagent` identity.

On any stall/timeout, AgentMix retries **once on a fresh identity** (the
known IPR tunnel stall, [nymtech/nym#7400](https://github.com/nymtech/nym/issues/7400)),
then fails loudly. It never falls back to clearnet.

If something already listens on the SOCKS5 port, AgentMix refuses to trust
that unknown service as the Nym mixnet. Stop it, choose another
`--socks-port`, or pass `--reuse-tunnel` only when you started
`nym-socks5-client` yourself. Custom ports are passed to the official client
with `--host 127.0.0.1 --port <n>`.

Every `llm` call prints the exit IP it used (`--json` carries `exitIp`),
so a rotation run is provable from its own output: 3 calls with
`--rotate per-call` should show ≥2 different exit IPs. A different exit
needs a different exit provider — resolve one from the nym-api feed with
`--provider-hostname <host>` (e.g. another Oceanus node). The default
provider alone always exits from the same IP.

### Audit (`mixagent audit`)

Runs six probes and writes `<out>.json` + `<out>.md` with `leaked: <n>`
prominent. Pass = `leaked: 0` **and** no gating probe inconclusive;
anything else exits non-zero. Fail-closed: a probe that cannot run is
reported as `inconclusive` and fails the audit — never silently passed.

| Probe | What it checks |
|---|---|
| `no-fallback` | With no tunnel listening, a fetch must fail — proving no direct code path exists |
| `sealed-namespace` | Inside `unshare -Urn` (fresh net namespace, no root): direct DNS + direct TCP must both fail |
| `dns-leak` | Test hostname resolves + fetches through the mixnet (SOCKS5h — resolved by the exit, never locally) |
| `ip-leak` | Exit IP differs from the direct IP (3 samples) |
| `webrtc-stun` | **N/A, honestly:** this CLI opens no WebRTC peer connection and sends no STUN packet — no browser, no UDP peer path, nothing to probe |
| `llm-via-tunnel` | Optional (`--llm-preset`, key from env): one real LLM call through the tunnel. **Non-gating** — a provider outage is availability, not a leak |

Method: the sealed-namespace technique is the same one apeir's `nymleak`
uses (credited). DNS is never resolved locally on the fetch path:
`src/socks.ts` passes the hostname to SOCKS5 CONNECT, so the exit
resolves it. The audit proves that live: the same hostname fetches fine
through the tunnel while direct DNS fails inside the sealed namespace.

### Gateway / provider selection

Defaults are the combo proven in M0 (one live fetch, TTFB ~2 s):

| Role | Node | Host |
|---|---|---|
| Entry gateway | 2692 | `gw-us-01.nym.aethergate.org` |
| Exit provider | 2645 (Oceanus) | `nym-exit.us-node2.oceanus.li` |

Override with `--gateway <ed25519>` / `--provider <NR address>`, or resolve
by hostname from the nym-api feed with `--gateway-hostname <host>`. The
gateway/provider are **never picked at random**: random picks landed on a
testnet-named gateway and stalled for 55–300 s (M0 §11). The docs-example
provider is the fallback only. Latency-based gateway selection is unusable
(623/623 gateways failed to measure, M0 §11.4).

### Provider presets (M1 + M2)

| Preset | Endpoint | Default model | Timeout | Key env var |
|---|---|---|---|---|
| `groq` | `api.groq.com/openai/v1` | `llama-3.3-70b-versatile` | 120 s | `GROQ_API_KEY` |
| `openrouter` | `openrouter.ai/api/v1` | `meta-llama/llama-3.3-70b-instruct:free` | 120 s | `OPENROUTER_API_KEY` |
| `gemini` | `generativelanguage.googleapis.com/v1beta/openai/` | `gemini-3-flash-preview` | 120 s | `GEMINI_API_KEY` |

## How it works

- **Transport:** the official `nym-socks5-client` binary only. `mix-fetch`
  is browser-only by construction (Blob-URL worker + DOM Response) and is
  not used anywhere in this codebase.
- **In-process fetch:** a dependency-free SOCKS5 client (`src/socks.ts` —
  SOCKS5 CONNECT, then raw HTTP/1.1 or TLS over the tunnel). Node's global
  `fetch` has no proxy support, so this is hand-rolled and covered by tests
  against a fake in-process SOCKS5 server.
- **Fail-closed:** every call first checks the tunnel is listening; a dead
  tunnel is an error, never a silent direct connection.
- **`run`:** spawns the command with `ALL_PROXY=socks5h://127.0.0.1:1080`.
  Only tools that honour `ALL_PROXY` (curl, most CLIs) are actually routed;
  a tool that ignores it will fail or bypass — that is a known limitation,
  and `audit` (sealed namespace) is the proof for what a command really does.
- **Audit:** `src/audit.ts` — six probes (no-fallback, sealed namespace,
  DNS-via-mixnet, IP leak, WebRTC/STUN N/A, optional LLM), JSON + Markdown
  report, fail-closed verdict. Sealed-namespace technique as in apeir's
  `nymleak` (credited).

## Latency (honest numbers)

Mixnet runs on InstaBox hermes-lab, gateway gw-us-01 + Oceanus us-node2,
direct IP `34.215.243.36`, exit IP `15.204.253.244`. The M2 run completed
the 10-run direct-vs-mixnet table: direct TTFB mean **~0.198 s** (range
0.179–0.214 s), mixnet mean **~2.001 s** (range 1.687–2.381 s), **20/20
succeeded**. Raw log: [`examples/live-m2-latency.txt`](examples/live-m2-latency.txt).
Earlier single-run observations are kept below for context.

| Operation | Mixnet | Direct | Run |
|---|---|---|---|
| `fetch https://checkip.amazonaws.com` | TTFB 1,989 ms (M0 §12) | not measured | 2026-11-30 08:26 |
| `check` | TTFB 1,856 ms / total 1,856 ms | — | M1 §5, 10:53 |
| `fetch checkip` | TTFB 3,559 ms / total 3,560 ms | — | M1 §5, 10:53 |
| `check` | TTFB 3,678 ms / total 3,679 ms | — | M1 §6, 11:04 |
| `fetch checkip` | TTFB 1,879 ms / total 1,880 ms | — | M1 §6, 11:04 |
| `llm` (Gemini, `PONG`) | TTFB 3,889 ms / total 6,865 ms | — | M1 §6, 11:04 |

What the spread says: mixnet TTFB for a trivial fetch varies ~1.9–3.7 s
run to run — the IPR stall risk (nym#7400) is real, which is why every
call retries once on a fresh identity. No failure was hidden: M0 §11
recorded four fetches that took 55–300 s or never returned on the
docs-example provider / random testnet gateway — the §12 combo fixed it,
and the defaults never pick at random.

## Tests

```sh
npm run typecheck   # TypeScript, no emit
npm test            # deterministic unit tests (fake SOCKS5 server, no network)
npm run test:live   # live mixnet test — needs MIXAGENT_LIVE=1 + a running tunnel
```

Live runs write their proof to `examples/live-*.txt` (see `scripts/live-m1.sh`
for the exact box run).

## Status

- **M0** (2026-11-30): mixnet fetch proven on InstaBox — exit IP
  `15.204.253.244` ≠ direct `34.215.243.36`, TTFB 1.989 s.
  Full report: `../m0/M0-REPORT.md` §12.
- **M1** (2026-11-30): `run` + `fetch` + rotation + Groq/OpenRouter/Gemini
  presets. Live LLM call via the mixnet returned 200 (`PONG`,
  gemini-3-flash-preview), exit IP `15.204.253.244` ≠ direct
  `34.215.243.36`. Full report: `M1-REPORT.md`.
- **M2** (2026-11-30, v0.2.0): `audit` (sealed-namespace leak report,
  `leaked: 0` as pass) + latency table + Phase 2 forum report. Live audit
  PASS (`leaked: 0`); rotation MET on rerun — 2nd distinct exit
  `40.160.137.75` via us-node3. Full report: `M2-REPORT.md`; forum report:
  <https://forum.nym.com/t/agentmix-v0-2-0-milestone-2-leak-audit-release-build-with-nym/2848>.
- **Review status** (2026-12-26): Salazar approved the scope at **10,000 NYM
  across the two milestones** and said the team will review the deliverables
  next. Approval is not the same as final payout confirmation.

## Out of scope

A Rust crate (nymdial's lane), a hosted proxy/server, a chat UI (Tokumai's
lane), a CI test harness (NymConform's lane), wallet/chain integrations
(apeir's lane). AgentMix routes agent traffic — nothing else.
