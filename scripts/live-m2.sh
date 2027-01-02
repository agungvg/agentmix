#!/usr/bin/env bash
# Live M2 run — execute ON InstaBox hermes-lab (the only host with direct
# TCP), from the repo dir, AFTER the box wakes from cooldown.
#   instabox push hermes-lab ~/workspace/grants/nym-squad-league/agentmix /data/home/agentmix
#   instabox exec hermes-lab -- 'cd /data/home/agentmix/agentmix && GEMINI_API_KEY=... bash scripts/live-m2.sh'
# NOTE: instabox push nests the repo one level (/data/home/agentmix/agentmix/)
# — the run uses that nested path (same as M1, see M1-REPORT §6).
# Each CLI call manages its own tunnel (init + start + stop). No keys are
# written to disk; the LLM steps run only if a provider key is in env.
# Steps: 1. audit (JSON+MD)  2. 3-call rotation (per-call, 2 exit providers)
#        3. latency table (direct vs mixnet, 10 runs each).
set -uo pipefail
cd "$(dirname "$0")/.."

export MIXAGENT_NYM_BIN="${MIXAGENT_NYM_BIN:-/data/home/nym-m0/nym-socks5-client}"
FAIL=0

npm ci --no-audit --no-fund >/dev/null 2>&1 || { echo "npm ci FAILED"; exit 1; }
npm run build >/dev/null 2>&1 || { echo "build FAILED"; exit 1; }

echo "== 1. audit (leak audit, JSON + Markdown) =="
if [ -n "${GEMINI_API_KEY:-}" ]; then
  LLM_PRESET_ARGS="--llm-preset gemini"
else
  LLM_PRESET_ARGS=""
  echo "no provider key in env — audit runs without the optional LLM probe"
fi
node dist/cli.js audit --direct-probe --out examples/live-m2-audit $LLM_PRESET_ARGS \
  | tee examples/live-m2-audit.txt || FAIL=$((FAIL+1))

echo "== 2. rotation: 3 LLM calls, --rotate per-call =="
# Calls 1-2 use the default exit (Oceanus us-node2); call 3 uses a second
# exit provider resolved by hostname from the nym-api feed at runtime.
# The second hostname is NOT verified to exist yet — the CLI fails loudly
# if it is not in the feed, and the script tries the next candidate.
# If no candidate resolves, the rotation proof is reported as NOT MET —
# never faked. Each llm --json line carries its exit IP.
if [ -n "${GROQ_API_KEY:-}" ]; then
  PRESET=groq
elif [ -n "${OPENROUTER_API_KEY:-}" ]; then
  PRESET=openrouter
elif [ -n "${GEMINI_API_KEY:-}" ]; then
  PRESET=gemini
else
  echo "SKIPPED: no GROQ_API_KEY / OPENROUTER_API_KEY / GEMINI_API_KEY in env — rotation proof still open"
  PRESET=""
fi
if [ -n "$PRESET" ]; then
  node dist/cli.js llm --preset "$PRESET" --prompt "Reply with exactly the word PONG and nothing else." --rotate per-call --json \
    | tee examples/live-m2-rotate-1.txt || FAIL=$((FAIL+1))
  node dist/cli.js llm --preset "$PRESET" --prompt "Reply with exactly the word PONG and nothing else." --rotate per-call --json \
    | tee examples/live-m2-rotate-2.txt || FAIL=$((FAIL+1))
  ROT3_OK=0
  for HOST in nym-exit.us-node3.oceanus.li nym-exit.us-node1.oceanus.li; do
    if node dist/cli.js llm --preset "$PRESET" --prompt "Reply with exactly the word PONG and nothing else." --rotate per-call --provider-hostname "$HOST" --json \
        | tee examples/live-m2-rotate-3.txt; then
      echo "rotation call 3 used second exit provider: $HOST"
      ROT3_OK=1
      break
    else
      echo "second-provider candidate $HOST failed (not in feed or call failed) — trying next"
    fi
  done
  [ "$ROT3_OK" = 1 ] || { echo "FAIL: no second exit provider resolved — rotation proof NOT MET"; FAIL=$((FAIL+1)); }
fi

echo "== 3. latency table (direct vs mixnet, 10 runs each) =="
# Direct: 10 plain curls (no proxy). Mixnet: 10 curls inside one
# `mixagent run` invocation so all 10 share a single warm tunnel.
{
  echo "direct (10 runs, curl to https://checkip.amazonaws.com):"
  for i in $(seq 10); do
    curl -s -o /dev/null -w "run $i  TTFB %{time_starttransfer}s  TOTAL %{time_total}s\n" --max-time 30 https://checkip.amazonaws.com || echo "run $i  FAILED"
  done
  echo "mixnet (10 runs, same URL through the tunnel):"
  mixagent() { node dist/cli.js "$@"; }
  mixagent run -- bash -c 'for i in $(seq 10); do curl -s -o /dev/null -w "run $i  TTFB %{time_starttransfer}s  TOTAL %{time_total}s\n" --max-time 120 https://checkip.amazonaws.com || echo "run $i  FAILED"; done'
} | tee examples/live-m2-latency.txt || FAIL=$((FAIL+1))

echo "== done, failed steps: $FAIL =="
# End-of-run check (M2): FAIL the run if a SOCKS5 client is left running.
# Kill leftovers, re-check, and fail if any survive.
if pgrep -af nym-socks5-client >/dev/null; then
  echo "leftover nym-socks5-client found — killing"
  pkill -x nym-socks5-client || true
  sleep 2
  if pgrep -af nym-socks5-client >/dev/null; then
    echo "FAIL: nym-socks5-client still running after kill"
    pgrep -af nym-socks5-client
    FAIL=$((FAIL+1))
  else
    echo "leftover client killed, 0 procs remaining"
  fi
else
  echo "no nym-socks5-client running (clean)"
fi
exit "$FAIL"
