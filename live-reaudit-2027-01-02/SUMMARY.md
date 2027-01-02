# Live rerun after Sun re-audit fixes — 2027-01-02 15:14–15:23 WIB

Host: InstaBox `hermes-lab` (official tunnel host), returned to Stopped.
No push, no publish/post. No paid API (NVIDIA NIM free route in Hermes).
Code synced from local fixed trees; md5 on box matched local
(gateway.js `ad685975…`, bridge.js pre-crash-fix `3654f06d…`,
BNB cli.js `e10b0542…`; bridge after crash fix `17c44336…`).

## AgentMix check/audit — PROVEN

- Direct IP x3: `173.201.47.186`
- `check --direct-probe`: exit `15.204.253.244`, differs=true, HTTP 200, exit 0
- `fetch checkip`: HTTP 200, body `15.204.253.244`, exit 0
- `audit --direct-probe`: **leaked: 0, inconclusive: 0, PASS**, exit 0
  (`audit.json`/`audit.md`)

## Hermes gateway strong token — PROVEN

- 64-char random local token (value never logged; server log redacted)
- No token: **401**; wrong/weak token: **401**; `@evil` path: **400**
- `/exit-ip` with token: `15.204.253.244`
- Hermes with token as api-key: **PONG**, exit 0, 45 s;
  server log `POST /v1/chat/completions -> 200 8151ms`
- Negative: gateway killed → Hermes failed, exit 124, 122 s, no reply

## Universal bridge — PROVEN (after one live-found bug, fixed + rerun)

First run: no-auth **407**, wrong token **407**, auth CONNECT checkip
`15.204.253.244` HTTP 200, metadata target **502**, loopback/port
target **502** — then the bridge **crashed** on unhandled `ECONNRESET`
(client reset after refusal), so the x-api-key strip test did not run.
That first-run "PASS" line in `reaudit.log` is NOT proof (echo was empty).

Fix (local, unpushed): socket/clientError error handlers in
`agentmix-universal/src/bridge.js` + regression test
"bridge survives client reset after CONNECT refusal".
Universal tests: **14/14 pass**.

Bridge live rerun (`bridge-rerun.log`, fixed bridge `17c44336…`):
- No-auth CONNECT: **407**; port-22 target: **502**; metadata: **502**
- Bridge still alive after refusals/resets: **PASS**, auth checkip
  `15.204.253.244` HTTP 200
- x-api-key strip via httpbin echo (dummy values only): dummy
  `x-api-key`/`authorization` absent upstream, normal header forwarded,
  bridge token absent — **PASS**

## BNB RPC via mixnet — PROVEN

- `bnb block`: transport mixnet, chainId 56, block **142910353**,
  gas 0.05 gwei, exit 0
- `bnb agent-query`: block **142910443**, BNB $445.42,
  exit IP `15.204.253.244`, coverage **5/5 = 100% mixnet, 0 direct**, exit 0
- No leftover nym-socks5-client

## Honest UNCHECKED

- Binary hash pin still unset on any machine (opt-in by design).
- DNS-rebinding to a public hostname resolving to a private IP at the
  exit not checked (target lock checks literal hostname).
- Bridge credentialHosts live to a real provider not checked
  (strip proven with dummy values to an echo host).
- Universal live per-agent (OpenClaw/LangChain/bot) still UNCHECKED;
  Hermes is the live agent proof. Support-all-agents stays "soon".
- `agentmix/universal/` copy inside the AgentMix repo is still the older
  pushed bridge; the fixed bridge is in `agentmix-universal/` local.
  Sync on push.
- Nothing pushed/published in this rerun.
