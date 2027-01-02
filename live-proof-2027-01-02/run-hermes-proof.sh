#!/usr/bin/env bash
set -uo pipefail
cd /data/home/agentmix/agentmix || exit 99
export MIXAGENT_NYM_BIN=/data/home/nym-m0/nym-socks5-client
mkdir -p live-proof-2027-01-02
exec > live-proof-2027-01-02/hermes-run.log 2>&1
stamp() { echo "[$(TZ=Asia/Jakarta date -Is) WIB / $(date -u -Is) UTC] $*"; }
# Load Hermes keys from box .env (values never printed)
SAVED_PATH="$PATH"
set -a; . /data/home/.hermes/.env; set +a
export PATH="/data/home/.local/bin:$SAVED_PATH"
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY all_proxy
HERMES="/data/home/.local/bin/hermes chat -Q --oneshot --provider nvidia -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q"
PROMPT="Reply with exactly the word PONG and nothing else."
stamp "=== Hermes via AgentMix LIVE PROOF 2027-01-02 ==="
/data/home/.local/bin/hermes --version 2>&1 | head -2
echo "provider: nvidia (integrate.api.nvidia.com) model: nvidia/nemotron-3-ultra-550b-a55b"
echo
stamp "--- 1. Hermes DIRECT baseline ---"
printf "direct_ip: "; curl -sS --max-time 30 https://checkip.amazonaws.com; echo
START=$(date +%s)
timeout 300 $HERMES "$PROMPT"; DIRECT_EXIT=$?
END=$(date +%s)
stamp "hermes_direct_exit:$DIRECT_EXIT latency_s:$((END-START))"
echo
stamp "--- 2. Hermes THROUGH AgentMix/Nym (mixagent run) ---"
START=$(date +%s)
timeout 600 node dist/cli.js run -- bash -c '
  echo "ALL_PROXY=$ALL_PROXY"
  printf "exit_ip_inside_tunnel: "
  curl -sS --max-time 60 https://checkip.amazonaws.com; echo
  S=$(date +%s)
  timeout 480 /data/home/.local/bin/hermes chat -Q --oneshot --provider nvidia -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
  E=$?
  echo "hermes_inside_exit:$E latency_s:$(( $(date +%s) - S ))"
  exit $E
'; MIX_EXIT=$?
END=$(date +%s)
stamp "hermes_via_agentmix_exit:$MIX_EXIT total_latency_s:$((END-START))"
echo
if pgrep -af nym-socks5-client; then echo "LEFTOVER FOUND"; else echo "no nym-socks5-client running (clean)"; fi
echo "hermes_direct=$DIRECT_EXIT hermes_via_agentmix=$MIX_EXIT" > live-proof-2027-01-02/hermes-exits.txt
stamp "DONE"
touch live-proof-2027-01-02/HERMES_DONE
