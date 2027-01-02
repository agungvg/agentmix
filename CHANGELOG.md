# Changelog

## Unreleased — deliverables-review hardening (local, not published)

- Sun Nym audit round 2: gateway now requires a local token (401
  unauthenticated), Host check, `@evil`/userinfo target rejection with
  origin assertion before Authorization injection; identity config
  exact-token match + symlink refusal; SOCKS race recheck after probe;
  TLS handshake timeout; web builder blocks Bearer over plain http;
  live-check detail escaped. BNB overlap ported: reuse-listener probe,
  env strip, direct-probe gate, health ahead-of-median rejection.

- Sun audit 7 findings fixed locally (2027-01-02, not pushed): unknown
  SOCKS-port listener never trusted (reuse needs explicit flag + SOCKS5
  greeting probe; spawn-time anti-race + child-exit check); `run` strips
  secret-looking env vars from the child (`--pass-env` opts in);
  optional `MIXAGENT_NYM_BIN_SHA256` binary pin; direct-IP/feed probes
  are opt-in via `--direct-probe`; gateway rejects traversal paths and
  listens loopback-only; SOCKS handshake buffering capped at 64 KiB;
  package-lock synced to 0.2.0. Regression tests in
  `test/security-fixes.test.ts`.

- `mixagent serve` — local OpenAI-compatible LLM gateway on loopback.
  Agents that ignore proxy env vars (Hermes proven 2027-01-02: a dead
  `ALL_PROXY`/`HTTPS_PROXY` still answered direct, and its fallback
  providers mask a dead route) point their provider `base_url` at
  AgentMix instead; every request is forwarded through the mixnet or
  fails with 502 — no clearnet fallback. Upstream key injected from
  env (`--upstream-key-env`), agent holds a dummy local key.
  Live proof 2027-01-02: Hermes (fallback disabled) via gateway
  replied PONG, gateway log `POST /v1/chat/completions -> 200`,
  exit IP 15.204.253.244 vs direct 173.201.47.186; gateway killed,
  Hermes failed (timeout, no reply).
- Audit sealed-namespace: a fresh netns has `lo` DOWN with no address,
  so `os.networkInterfaces()` returns `{}`; that empty list is now
  classified as loopback-only isolation (DNS+TCP both failed), and the
  probe brings `lo` up first when `ip` is available. Non-loopback
  interfaces remain inconclusive, DNS/TCP success remains a leak.
  Live rerun 2027-01-02: `leaked: 0`, verdict PASS.

- Custom `--socks-port` is now passed to `nym-socks5-client run`
  (`--host 127.0.0.1 --port <n>`); previously the CLI waited on a port the
  client had never opened.
- Unknown listeners on the SOCKS5 port are refused by default. Reusing a
  tunnel you started yourself requires explicit `--reuse-tunnel`.
- Existing identities are verified against the requested gateway/provider
  before reuse; identity ids are validated and generated with crypto random.
- CLI: `--version`, bounded integer validation for `--socks-port`/`--timeout`,
  clean parse errors, correct gateway/provider labels in `check`/`audit`.
- SOCKS5 fetch: header/method validation, hostname length check, response
  size cap (default 10 MiB), current User-Agent version.
- LLM errors redact bearer/Groq/OpenAI/Anthropic/xAI/Gemini-shaped tokens;
  array-shaped chat content and invalid JSON are handled explicitly.
- Audit: a sealed namespace that is not loopback-only is inconclusive, never
  a pass.
- Docs/package: static website in `docs/`, publishing checklist, security
  model, package metadata/exports/files, hardened CI workflow locally
  (still needs the workflow-scope publish step in `PUBLISHING.md`).

## v0.2.0 — 2026-11-30 (M2: audit + release)

- `mixagent audit` — sealed-namespace leak audit. Six probes
  (no-fallback, sealed-namespace, dns-leak, ip-leak, webrtc-stun,
  optional llm-via-tunnel), writes `<out>.json` + `<out>.md` with
  `leaked: <n>` prominent. Pass = `leaked: 0` and no gating probe
  inconclusive; anything else exits non-zero. Fail-closed: an
  inconclusive probe fails the audit, never silently passes.
- WebRTC/STUN is reported honestly as N/A — this CLI opens no WebRTC peer
  connection and sends no STUN packet, so there is nothing to probe.
- `mixagent llm` now reports the exit IP it used (`exitIp` in `--json`,
  `exit …` in text output) — the rotation proof is in the call's own output.
- `--provider-hostname <host>` — resolve an exit provider from the nym-api
  described feed by hostname (rotation needs a second exit provider; the
  default alone always exits from the same IP).
- `stopClient` now verifies the SOCKS5 port actually closed after SIGTERM
  and falls back to killing the pid directly (M1 left one stray client
  behind, PID 71521).
- `scripts/live-m1.sh`: the end-of-run check now FAILS the run if a
  SOCKS5 client is left running (kill leftovers, re-check, fail if any
  survive). Also added `pipefail` so a failing CLI step can no longer hide
  behind `tee`.
- `scripts/live-m2.sh` — one-command M2 live run (audit → 3-call rotation
  → latency table, direct vs mixnet, 10 runs each).
- Gemini preset (OpenAI-compatible endpoint
  `generativelanguage.googleapis.com/v1beta/openai/`, model
  `gemini-3-flash-preview`) — added in M1 §6, documented here.
- Tests: 13 new deterministic audit tests + audit CLI parsing test +
  gemini preset assertions.

## v0.1.0 — 2026-11-30 (M1: router + rotation)

- `mixagent fetch|llm|run|check` through the official `nym-socks5-client`
  binary (SOCKS5 only; no clearnet fallback exists in the code).
- `--rotate per-call|per-task|off`, one retry on a fresh identity on stall
  (IPR stall, nym#7400).
- Presets: Groq, OpenRouter, Gemini. Proven defaults: gateway
  gw-us-01.nym.aethergate.org + provider nym-exit.us-node2.oceanus.li.
- Live proof (InstaBox hermes-lab): one Gemini call returned 200
  (`PONG`), exit IP `15.204.253.244` ≠ direct `34.215.243.36`.
