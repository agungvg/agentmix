#!/usr/bin/env bash
# Live M1 run — execute ON InstaBox hermes-lab (the only host with direct
# TCP), from the repo dir, AFTER the box wakes from cooldown.
#   instabox push hermes-lab ~/workspace/grants/nym-squad-league/agentmix /data/home/agentmix
#   instabox exec hermes-lab -- 'cd /data/home/agentmix && bash scripts/live-m1.sh'
# Each CLI call manages its own tunnel (init + start + stop). No keys are
# written to disk; the LLM step runs only if a provider key is in env.
set -uo pipefail
cd "$(dirname "$0")/.."

export MIXAGENT_NYM_BIN="${MIXAGENT_NYM_BIN:-/data/home/nym-m0/nym-socks5-client}"
FAIL=0

npm ci --no-audit --no-fund >/dev/null 2>&1 || { echo "npm ci FAILED"; exit 1; }
npm run build >/dev/null 2>&1 || { echo "build FAILED"; exit 1; }

echo "== 1. check (direct vs exit IP) =="
node dist/cli.js check --direct-probe --json | tee examples/live-m1-check.txt || FAIL=$((FAIL+1))

echo "== 2. fetch checkip via mixnet =="
node dist/cli.js fetch https://checkip.amazonaws.com --json | tee examples/live-m1-fetch.txt || FAIL=$((FAIL+1))

echo "== 3. one real LLM call via mixnet =="
if [ -n "${GROQ_API_KEY:-}" ]; then
  PRESET=groq
elif [ -n "${OPENROUTER_API_KEY:-}" ]; then
  PRESET=openrouter
elif [ -n "${GEMINI_API_KEY:-}" ]; then
  PRESET=gemini
else
  echo "SKIPPED: no GROQ_API_KEY / OPENROUTER_API_KEY / GEMINI_API_KEY in env — LLM proof still open"
  PRESET=""
fi
if [ -n "$PRESET" ]; then
  node dist/cli.js llm --preset "$PRESET" --prompt "Reply with exactly the word PONG and nothing else." --json \
    | tee examples/live-m1-llm.txt || FAIL=$((FAIL+1))
fi

echo "== done, failed steps: $FAIL =="
# End-of-run check (M2 fix — the old check only printed; a leftover client
# never failed the run, and M1 §6 left one stray behind, PID 71521).
# Kill leftovers, re-check, and FAIL the run if any client survives.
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
