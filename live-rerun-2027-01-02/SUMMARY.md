# AgentMix live rerun after Sun audit fixes — 2027-01-02

Host: InstaBox `hermes-lab` (official tunnel host), returned to Stopped.
No push, no publish/post. No paid API (NVIDIA NIM free route in Hermes).

## Rerun 1 — after 7-fix (13:15–13:21 WIB, `rerun.log`)

- Direct IP x3: `173.201.47.186`
- `check --direct-probe --json`: exit `15.204.253.244`, differs=true,
  HTTP 200, TTFB 2493 ms, exit 0
- `fetch https://checkip.amazonaws.com`: HTTP 200, body
  `15.204.253.244`, exit 0
- `audit --direct-probe`: **leaked: 0, inconclusive: 0, PASS**, exit 0
  (`audit.json`/`audit.md`)
- Env strip smoke: child `GROQ_API_KEY=null`, `NVIDIA_API_KEY=null`,
  `ALL_PROXY=socks5h://127.0.0.1:1080`, exit 0
- Reuse negative: fake non-SOCKS listener on 1080 +
  `--reuse-tunnel` → refused, exit 1
- Reuse positive: `check --reuse-tunnel` while `serve` tunnel up →
  exit `15.204.253.244`, exit 0
- Hermes via gateway: **PONG**, exit 0, 68 s;
  `POST /v1/chat/completions -> 200`
- Negative: gateway killed → Hermes failed, exit 124, 182 s, no reply
- No leftover nym-socks5-client

## Round-2 fixes (Sun Nym audit, local only)

Gateway auth + target (2 High), identity exact-token/symlink, SOCKS
race recheck, TLS handshake timeout, web builder Bearer-over-http
block, live-check detail escaping, script pkill exact-name.
BNB overlap ported: reuse-listener probe + refuse-by-default, env
secret strip, direct-probe gate (check/audit/feed), health
ahead-of-median rejection. Universal: package-lock generated.

Tests: AgentMix **63 passed, 2 skipped**; AgentMix-BNB **53 passed**;
universal **8 passed**.

## Rerun 2 — gateway auth (13:22–13:26 WIB, `gateway-auth.log`)

- No token: **401** `local token required`, upstream not called
- `POST /@evil.example/...` with token: **400** unsafe path
- `/exit-ip` with token: exit IP via mixnet, 200
- Hermes with local token as api-key: **PONG**, exit 0, 19 s;
  server log `POST /v1/chat/completions -> 200 8240ms`
  (one Hermes `/v1/models` probe without token got 401, then 200)
- Negative: gateway killed → Hermes failed, exit 124, 182 s
- No leftover nym-socks5-client; box Stopped

## Honest UNCHECKED

- Binary hash pin still unset on any machine (opt-in by design).
- BNB live rerun after overlap port not run (Hermes BNB still soon).
- Universal live per-agent still UNCHECKED (local tests only).
- Nothing pushed/published in this rerun.
