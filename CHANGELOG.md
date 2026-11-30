# Changelog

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
