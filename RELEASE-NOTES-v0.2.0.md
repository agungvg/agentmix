# AgentMix v0.2.0 — Release notes

**Published 2026-11-30.** Milestone 2 of the Nym Squad League
"Build with Nym" proposal
([Phase 1 proposal](https://forum.nym.com/t/agentmix-a-private-traffic-router-leak-audit-for-ai-agents-build-with-nym/2842)).

## What's new in v0.2.0 (Milestone 2: audit + release)

- **`mixagent audit`** — a sealed-namespace leak audit. Six probes
  (no-fallback, sealed-namespace, dns-leak, ip-leak, webrtc-stun,
  optional llm-via-tunnel) with a fail-closed verdict: `leaked: 0` is
  only reported when every gating probe ran and passed. Output is
  `<out>.json` + `<out>.md`.
- **WebRTC/STUN honestly N/A** — the CLI opens no WebRTC peer connection
  and sends no STUN packet, so there is nothing to probe; the report says
  so instead of pretending.
- **`mixagent llm` reports its exit IP per call** (`exitIp` in `--json`),
  so a rotation run proves itself from its own output.
- **`--provider-hostname`** — resolve an exit provider from the nym-api
  described feed by hostname (rotation needs a second exit provider).
- **`stopClient` hardening** — verifies the SOCKS5 port closed, kills the
  pid directly as fallback (M1 left one stray client behind).
- **Live scripts** — `live-m1.sh` end-of-run check now FAILS the run if a
  SOCKS5 client is left running; new `live-m2.sh` runs audit → 3-call
  rotation → latency table (direct vs mixnet, 10 runs each).
- **Gemini preset** documented (OpenAI-compatible endpoint,
  `gemini-3-flash-preview`).

## Live proof (InstaBox hermes-lab, 2026-11-30, live mainnet mixnet)

- Audit: **`leaked: 0`** (inconclusive 0) — all gating probes pass
  (no-fallback, sealed-namespace, dns-leak, ip-leak, llm-via-tunnel).
  Exit IP `15.204.253.244` ≠ direct IP `34.215.243.36` (×3 samples).
- Rotation: 3 calls exited from **2 distinct exits** —
  `15.204.253.244` (Oceanus us-node2) and `40.160.137.75` (Oceanus
  us-node3). Caveat, stated plainly: the LLM `PONG` through node3 did
  not land (Gemini HTTP 403 robot-block on that exit IP), so the
  second-exit proof is a `checkip` fetch, not an LLM call.
- Latency: direct TTFB mean ~0.198 s vs mixnet ~2.001 s (~10.1×),
  10 runs each, 20/20 succeeded.

M1 proof (already live): one Gemini call via the mixnet returned 200
(`PONG`), exit IP `15.204.253.244` ≠ direct `34.215.243.36`.

## Install

```sh
npm ci
npm run build
npm link   # or: node dist/cli.js ...
```

Requires the official `nym-socks5-client` binary (v1.1.90+) on `PATH`,
or set `MIXAGENT_NYM_BIN`. Node ≥ 20. MIT licensed.

## Publish record

```sh
git add -A && git commit -m "v0.2.0: audit + release (M2)"
git tag -a v0.2.0 -m "AgentMix v0.2.0 — audit + release"
# pushed via the GitHub Git Data API (api_push_follow.py) + GitHub Release
```
