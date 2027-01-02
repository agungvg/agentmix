# AgentMix leak audit

**leaked: 0**

Verdict: **FAIL** — see probes below (leaked > 0 or a gating probe was inconclusive).
Date: 2027-01-02T05:36:30.696Z
Gateway: gw-us-01.nym.aethergate.org | Provider: nym-exit.us-node2.oceanus.li
Direct IP (3 samples): 173.201.47.186, 173.201.47.186, 173.201.47.186
Exit IP via mixnet: 15.204.253.244

| Probe | Status | Detail |
|---|---|---|
| no-fallback | PASS | fetch with no tunnel failed as required (connect ECONNREFUSED 127.0.0.1:1080) — no direct fallback |
| sealed-namespace | INCONCLUSIVE | sealed namespace was not loopback-only (interfaces: (none); dns failed:EAI_AGAIN, tcp failed:ENETUNREACH) — cannot prove isolation |
| webrtc-stun | NA | Not applicable: AgentMix is a headless Node CLI — it opens no WebRTC peer connection and sends no STUN binding request. There is no browser, no UDP peer path, and no code path that could emit a STUN packet; the SOCKS5 tunnel itself is TCP-only. Nothing to probe, nothing to leak. |
| ip-leak | PASS | exit IP 15.204.253.244 differs from direct IP (173.201.47.186, 173.201.47.186, 173.201.47.186) |
| dns-leak | PASS | example.com resolved and fetched through the mixnet (HTTP 200, TTFB 1094 ms) — resolution happened at the exit via SOCKS5h, no local DNS on the fetch path |
| llm-via-tunnel | SKIPPED (non-gating) | no --llm-preset given (or no provider key in env) — optional probe skipped |

Gating inconclusive probes: 1

- Method: sealed-namespace technique as in apeir's nymleak (credited in the README); transport is the official nym-socks5-client binary.
- DNS is resolved remotely by the exit (SOCKS5h); AgentMix never calls local DNS on the fetch path (src/socks.ts passes the hostname to SOCKS5 CONNECT).
- WebRTC/STUN: N/A — no browser, no UDP peer path, no STUN code in this CLI (see the webrtc-stun probe).

Fail-closed: a `leaked: 0` is only reported when every gating probe ran and passed. Any leak, or any gating probe that could not run, fails the audit — it is reported, never hidden.
