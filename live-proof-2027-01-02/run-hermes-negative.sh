#!/usr/bin/env bash
set -uo pipefail
cd /data/home/agentmix/agentmix || exit 99
exec > live-proof-2027-01-02/hermes-negative.log 2>&1
stamp() { echo "[$(TZ=Asia/Jakarta date -Is) WIB / $(date -u -Is) UTC] $*"; }
SAVED_PATH="$PATH"
set -a; . /data/home/.hermes/.env; set +a
export PATH="/data/home/.local/bin:$SAVED_PATH"
export HERMES_HOME=/tmp/hermes-home-agentmix
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy
export ALL_PROXY="socks5h://127.0.0.1:9"
stamp "=== Hermes NEGATIVE proxy test: ALL_PROXY=$ALL_PROXY (dead port) ==="
echo "If Hermes honours ALL_PROXY this MUST fail. If it replies PONG, it bypassed the proxy."
START=$(date +%s)
timeout 240 /data/home/.local/bin/hermes chat -Q --oneshot --provider nvidia -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
EXIT=$?
END=$(date +%s)
stamp "hermes_dead_proxy_exit:$EXIT latency_s:$((END-START))"
echo "hermes_dead_proxy=$EXIT" > live-proof-2027-01-02/hermes-negative-exits.txt
stamp "DONE"
touch live-proof-2027-01-02/HERMES_NEG_DONE
