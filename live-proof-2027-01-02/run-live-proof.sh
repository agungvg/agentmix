#!/usr/bin/env bash
set -uo pipefail
cd /data/home/agentmix/agentmix || exit 99
export MIXAGENT_NYM_BIN=/data/home/nym-m0/nym-socks5-client
mkdir -p live-proof-2027-01-02
LOG=live-proof-2027-01-02/box-run.log
exec > "$LOG" 2>&1
stamp() { echo "[$(TZ=Asia/Jakarta date -Is) WIB / $(date -u -Is) UTC] $*"; }
stamp "=== AgentMix LIVE PROOF 2027-01-02 (InstaBox hermes-lab) ==="
hostname; node --version; ls -lh "$MIXAGENT_NYM_BIN"
md5sum dist/cli.js dist/tunnel.js dist/audit.js
echo
stamp "--- 1. direct IP (curl, no proxy) x3 ---"
for i in 1 2 3; do
  printf "direct %s: " "$i"
  env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u all_proxy \
    curl -sS --max-time 30 https://checkip.amazonaws.com; echo "curl_exit:$?"
done
echo
stamp "--- 2. mixagent check --json ---"
timeout 300 node dist/cli.js check --json; CHECK_EXIT=$?
stamp "check_exit:$CHECK_EXIT"
echo
stamp "--- 3. mixagent fetch https://checkip.amazonaws.com ---"
timeout 300 node dist/cli.js fetch https://checkip.amazonaws.com; FETCH_EXIT=$?
stamp "fetch_exit:$FETCH_EXIT"
echo
stamp "--- 4. mixagent fetch --json ---"
timeout 300 node dist/cli.js fetch https://checkip.amazonaws.com --json; FETCHJSON_EXIT=$?
stamp "fetch_json_exit:$FETCHJSON_EXIT"
echo
stamp "--- 5. mixagent audit (no LLM preset, no API key) ---"
timeout 600 node dist/cli.js audit --out live-proof-2027-01-02/audit; AUDIT_EXIT=$?
stamp "audit_exit:$AUDIT_EXIT"
echo
stamp "--- 6. leftover nym-socks5-client check ---"
if pgrep -af nym-socks5-client; then echo "LEFTOVER FOUND"; else echo "no nym-socks5-client running (clean)"; fi
echo
stamp "=== SUMMARY check=$CHECK_EXIT fetch=$FETCH_EXIT fetch_json=$FETCHJSON_EXIT audit=$AUDIT_EXIT ==="
echo "check=$CHECK_EXIT fetch=$FETCH_EXIT fetch_json=$FETCHJSON_EXIT audit=$AUDIT_EXIT" > live-proof-2027-01-02/exits.txt
stamp "DONE"
touch live-proof-2027-01-02/DONE
