# AgentMix live proof — 2027-01-02 (12:33–12:54 WIB)

Host: InstaBox `hermes-lab` (the host used for the M1/M2 live runs; this
VM blocks direct TCP — local attempt in `01-check-local.txt` failed at
gateway DNS/connect, as documented). Binary: official
`nym-socks5-client` already on the box. No paid API, no publish/post.
Provider: NVIDIA NIM free route already configured in Hermes
(`nvidia/nemotron-3-ultra-550b-a55b`). Keys never printed or stored here.

## CLI proof (clean run, `box-run.log`, 12:37–12:39 WIB)

- Direct IP (3 samples): `173.201.47.186`
- `mixagent check --json`: exit IP `15.204.253.244`,
  `exitIpDiffersFromDirect: true`, HTTP 200, TTFB 1692 ms, exit 0
- `mixagent fetch https://checkip.amazonaws.com`: HTTP 200,
  body `15.204.253.244`, TTFB 1569 ms, exit 0
- `mixagent fetch --json`: status 200, body `15.204.253.244`, exit 0
- `mixagent audit` (no LLM preset): **leaked: 0, gating inconclusive: 0,
  verdict PASS**, exit 0 (`audit.json` / `audit.md`)
  - no-fallback pass, sealed-namespace pass, webrtc-stun na,
    ip-leak pass, dns-leak pass, llm-via-tunnel skipped (non-gating)
- No leftover `nym-socks5-client` process.

First run (`box-run1-fail.log`, `audit-run1-fail.*`) FAILED honestly:
sealed-namespace inconclusive because a fresh netns has `lo` DOWN with
no address, so `os.networkInterfaces()` returns `{}` and the classifier
demanded exactly `['lo']`. Fixed in `src/audit.ts` (empty list =
loopback-only isolation when DNS+TCP both fail; probe brings `lo` up
first) + regression test. Unit tests: **49 passed, 2 skipped**.

## Hermes proof

Hermes Agent v1.0.0 on the box, model
`nvidia/nemotron-3-ultra-550b-a55b` via NVIDIA NIM free route.

1. Direct baseline (`hermes-run.log`): PONG, 21 s, direct IP
   `173.201.47.186`.
2. `mixagent run -- hermes …` (ALL_PROXY=socks5h tunnel, exit IP inside
   tunnel `15.204.253.244`): PONG — **but not proof**: negative tests
   showed Hermes ignores proxy env (`ALL_PROXY=socks5h://127.0.0.1:9`,
   `socks5://…:9`, and dead `HTTPS_PROXY=http://127.0.0.1:9` all still
   replied PONG in ~6 s; logs `hermes-negative*.log`). Its configured
   fallback providers also mask a dead route (first gateway negative
   still replied PONG via fallback).
3. Fix: new `mixagent serve` local LLM gateway. Hermes pointed at
   `http://127.0.0.1:8791/v1` (custom provider, dummy local key;
   gateway injects the real NVIDIA key from env and forwards through
   the tunnel). Test Hermes home had `fallback_providers: []` so no
   provider could rescue a dead route.
   - Gateway ready ~24 s, `/exit-ip` → `15.204.253.244` (TTFB 1323 ms)
   - Hermes via gateway: **PONG, exit 0** (`hermes-gateway.log`;
     46 s including first-run isolated-runtime dependency prep)
   - Gateway server log: `POST /v1/chat/completions -> 200 5735ms`
     (`gateway-server.log`) — the chat call itself crossed the tunnel
   - Negative: gateway killed → Hermes **failed** (timeout exit 124
     after 182 s, no reply). Route is forced, no clearnet fallback.
   - Dead-ALL_PROXY negative rerun without fallback still replied
     PONG in 6 s — Hermes ignores proxy env; the gateway is the route.
- No leftover `nym-socks5-client` process.

## Files

Raw logs in this folder: `00-direct-ip.txt`, `01-check-local.txt`,
`02-instabox-resume.txt`, `03-box-check.txt`, `box-run.log`,
`box-run1-fail.log`, `audit.json/md`, `audit-run1-fail.json/md`,
`exits.txt`, `hermes-run.log`, `hermes-negative*.log`,
`hermes-verbose-deadproxy.log`, `hermes-gateway.log`,
`gateway-server.log`, `hermes-gateway-fallback.log`,
`gateway-server-fallback.log`, runner scripts `run-*.sh`.

Code changes (local, not published): `src/audit.ts`,
`test/audit.test.ts`, new `src/gateway.ts`, `src/cli.ts` (`serve`),
`test/gateway.test.ts`, `README.md`, `CHANGELOG.md`.
`docs/index.html` untouched (another agent owns the tutorial edit).
