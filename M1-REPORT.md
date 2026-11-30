# AgentMix Milestone 1 Report — 2026-11-30

**Status: M1 acceptance MET — live LLM call via the mixnet, exit IP ≠ direct IP (see §6).**
Live run 2026-11-30 ~11:0x WIB on InstaBox hermes-lab closed the last open
half: one real LLM call (Gemini, free tier) returned 200 through the live
mainnet mixnet. The 10:53 WIB run had proven routing only (§5); §6 closes M1.

## 1. What was built (repo: `agentmix/`)

| File | What it is |
|---|---|
| `src/cli.ts` | `mixagent fetch|llm|run|check`, arg parsing, tunnel lifecycle, one retry on a fresh identity |
| `src/socks.ts` | Dependency-free SOCKS5 CONNECT + HTTP/1.1/TLS client — the only fetch path; no clearnet fallback exists in the code |
| `src/tunnel.ts` | `nym-socks5-client` init/run/stop, port probe, nym-api described-nodes feed lookup |
| `src/llm.ts` | OpenAI-compatible chat completions via the tunnel; keys from env only, redacted from errors |
| `src/presets.ts` | Proven §12 gateway/provider defaults + Groq/OpenRouter presets |
| `src/index.ts` | Library surface |
| `test/*.test.ts` | 22 deterministic tests (fake in-process SOCKS5 server, no network) + gated live test |
| `scripts/live-m1.sh` | One-command live run for the box (build → check → fetch → llm → cleanup) |
| `README.md`, `LICENSE` (MIT), `.github/workflows/ci.yml` (Node 20/22/24) | Docs + CI (deterministic tests only) |

Design changes vs the proposal/BRIEF §4, carried over from M0:
- Transport is the SOCKS5 binary ONLY. `@nymproject/mix-fetch` is
  browser-only by construction and is not a dependency.
- Defaults are the §12 combo (aethergate gw-us-01 + Oceanus us-node2),
  never random; docs-example provider is fallback only.
- `run` sets `ALL_PROXY=socks5h://` only (the tunnel is SOCKS5, not an
  HTTP proxy). Tools that ignore `ALL_PROXY` are not routed — known
  limitation; M2 `audit` is the proof for that.

## 2. Verification done locally (this VM, 2026-11-30 ~08:45 WIB)

```
$ npm run build        # tsc clean
$ npm test
 Test Files  4 passed | 1 skipped (5)
      Tests  22 passed | 2 skipped (24)     # live tests skipped without MIXAGENT_LIVE=1
```

Fail-closed checks (no binary on this VM, no keys in env):
```
$ node dist/cli.js check --json
mixagent: cannot run nym-socks5-client: spawn nym-socks5-client ENOENT ...  (rc=1)
$ node dist/cli.js llm --preset groq --prompt hi
mixagent: no API key: set GROQ_API_KEY in the environment  (rc=1)
$ node dist/cli.js fetch https://checkip.amazonaws.com --timeout 5000
fetch failed (...ENOENT...); retrying once on a fresh identity
mixagent: cannot run nym-socks5-client: ... ENOENT  (rc=1)
```
No direct connection was attempted in any of these: the tunnel check fails
first, and `fetch`/`llm` have no direct code path at all.

Bug found + fixed during this build: `socket.unshift()` across
attach/detach cycles silently drops buffered SOCKS5 reply bytes on Node 24,
stalling the CONNECT reply read. Replaced with a single persistent
`BufferedReader` per socket (leftover bytes kept in a buffer, detached
before the TLS layer takes the socket). Verified by the 4 socks tests.

## 3. Live test — NOT DONE (host blocked)

M1 acceptance (one real LLM call via live mainnet mixnet, exit IP ≠ direct
IP, logged in `examples/`) needs InstaBox hermes-lab, the only host that
passed the M0 probe. At 08:37 WIB the box reported:

```
desiredState: suspended, state: suspended
machine_cooldown: free plan cooling down; can wake again at 2026-11-30T03:45:20Z
```

That is **10:45:20 WIB**. The box cannot be woken before then. No other
host works: this VM blocks direct TCP, Blaxel-2 has no raw TCP route,
Freestyle free allowance is exhausted (`LIMIT_EXCEEDED`).

## 4. What remains (next step, ~10 min once the box wakes)

1. `instabox exec` after 10:45 WIB: push the repo to the box, run
   `bash scripts/live-m1.sh` (it builds, runs `check` → `fetch` → `llm`,
   writes `examples/live-m1-*.txt`, stops the client).
2. The LLM step runs only if `GROQ_API_KEY` or `OPENROUTER_API_KEY` is set
   in the box env. **No provider key was found anywhere in this VM's env
   or on the box from prior runs** — if none exists on the box either, the
   routing proof still completes (`check` + `fetch` prove exit ≠ direct),
   but the LLM call itself stays open and must be reported honestly as
   such. Do NOT invent a key; ask Lyso for one or use his Hermes provider
   key with his tap.
3. On success, append the §5 results here (exit vs direct IPs, gateway,
   provider, TTFB, LLM response) and the M1 acceptance is met.

## 5. Live run — 2026-11-30 ~10:53 WIB (InstaBox hermes-lab, job bcf198a4)

Box woke from free-plan cooldown at 10:47:25 WIB (`state: running`,
`ready: true`, cooldown 10:45:20 WIB passed). Repo pushed with
`instabox push --all` (21 files, md5-verified 9/9 after copy), then
`bash scripts/live-m1.sh` ran as background job bcf198a4, exit 0,
failed steps: 0. Full log: `live-m1-run.log`.

| Item | Result |
|---|---|
| Direct IP (sampled 3x) | 34.215.243.36 × 3 (identical) |
| Exit IP | 15.204.253.244 |
| Exit ≠ direct | **true** |
| Gateway | gw-us-01.nym.aethergate.org (Aethergate) |
| Provider | nym-exit.us-node2.oceanus.li (Oceanus) |
| `check` TTFB / total | 1856 ms / 1856 ms, status 200 |
| `fetch https://checkip.amazonaws.com` | 200, body `15.204.253.244`, TTFB 3559 ms / total 3560 ms |
| LLM call | **SKIPPED — no `GROQ_API_KEY` / `OPENROUTER_API_KEY` in box env** |
| Cleanup | no `nym-socks5-client` left running (pgrep clean, 0 procs) |

Evidence: `examples/live-m1-check.txt`, `examples/live-m1-fetch.txt`
(pulled from the box, sha256-verified).

**M1 acceptance criterion: NOT MET.** The criterion is one real LLM call
via the live mainnet mixnet with exit IP ≠ direct IP. The routing half is
proven live (exit 15.204.253.244 ≠ direct 34.215.243.36, two independent
calls, gateway + provider as designed). The LLM half stays open: no
provider key exists on the box, none was invented, none was requested
from Lyso in this run. To close it: Lyso supplies a Groq or OpenRouter
key (or taps his Hermes provider key) → set it in the box env → re-run
`bash scripts/live-m1.sh` (the LLM step only needs the key; routing
already proven). No money spent, no keys/seeds in any file or log,
no forum posts, no GitHub push/PR.

No forum posts, no GitHub push/PR, no money spent, no keys/seeds touched.
Local `git init` only — no remote configured.

## 6. Live run — 2026-11-30 ~11:04 WIB (InstaBox hermes-lab, job 1efdd461) — M1 MET

Key: Lyso's own Gemini free-tier key from his Hermes setup
(`~/.hermes/.env`, `GEMINI_API_KEY`), used with his "Ok lanjutkan" tap.
It was passed only as an `--env` value to `instabox exec` (read in-process,
never printed, logged, or written; all captured output scrubbed for
key-like patterns). No OpenRouter/Groq key exists retrievable from his
setup — both are vault-stored behind the proxy (Sentinel surrogates, the
proxy never sees the raw key) — so Gemini was the usable free-tier key.
Code change to support it: new `gemini` preset in `src/presets.ts`
(OpenAI-compatible endpoint
`generativelanguage.googleapis.com/v1beta/openai/`, model
`gemini-3-flash-preview`), `AIza` redaction added to `src/llm.ts`,
`live-m1.sh` accepts `GEMINI_API_KEY`. Tests after the change: 22 passed,
2 skipped (one preset test updated: `gemini` is now a known preset).

| Item | Result |
|---|---|
| Direct IP (sampled 3x) | 34.215.243.36 × 3 (identical) |
| Exit IP | 15.204.253.244 |
| Exit ≠ direct | **true** |
| Gateway | gw-us-01.nym.aethergate.org (Aethergate) |
| Provider | nym-exit.us-node2.oceanus.li (Oceanus) |
| `check` TTFB / total | 3678 ms / 3679 ms, status 200 |
| `fetch https://checkip.amazonaws.com` | 200, body `15.204.253.244`, TTFB 1879 ms / total 1880 ms |
| LLM call (`llm --preset gemini`, "Reply with exactly the word PONG") | **HTTP 200, content `PONG`, model `gemini-3-flash-preview`, TTFB 3889 ms / total 6865 ms** |
| Cleanup | one stray client (PID 71521) was still running after the script exited — killed by hand, re-checked: pgrep clean, 0 procs |

Evidence: `examples/live-m1-check.txt`, `examples/live-m1-fetch.txt`,
`examples/live-m1-llm.txt` (pulled from the box, sha256-verified).

**M1 acceptance criterion: MET.** One real LLM call via the live mainnet
mixnet returned 200 with exit IP ≠ direct IP. Free tier only, $0 spent.
Notes: (a) `instabox push` nests the repo one level
(`/data/home/agentmix/agentmix/`) — the run used that nested path; (b) the
script's end-of-run pgrep check does not fail the run when a client is
left over — the stray client had to be killed manually; worth a cleanup
fix in M2. No forum posts, no GitHub push/PR, no keys/seeds in any file
or log.
