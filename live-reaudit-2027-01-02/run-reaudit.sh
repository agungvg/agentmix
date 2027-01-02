#!/usr/bin/env bash
set -uo pipefail
cd /data/home/agentmix/agentmix || exit 99
export MIXAGENT_NYM_BIN=/data/home/nym-m0/nym-socks5-client
mkdir -p live-reaudit-2027-01-02
exec > live-reaudit-2027-01-02/reaudit.log 2>&1
stamp() { echo "[$(TZ=Asia/Jakarta date -Is) WIB] $*"; }
stamp "=== AgentMix LIVE REAUDIT rerun 2027-01-02 hermes-lab ==="
hostname; node --version
md5sum dist/cli.js dist/gateway.js dist/tunnel.js dist/audit.js
md5sum /data/home/agentmix-universal/src/bridge.js /data/home/agentmix-bnb/dist/cli.js
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY all_proxy
stamp "--- direct IP x3 ---"
for i in 1 2 3; do printf "direct %s: " "$i"; curl -sS --max-time 30 https://checkip.amazonaws.com; echo " curl_exit:$?"; done
stamp "--- check --direct-probe --json ---"
timeout 300 node dist/cli.js check --direct-probe --json; echo "check_exit:$?"
stamp "--- fetch ---"
timeout 300 node dist/cli.js fetch https://checkip.amazonaws.com; echo "fetch_exit:$?"
stamp "--- audit --direct-probe ---"
timeout 600 node dist/cli.js audit --direct-probe --out live-reaudit-2027-01-02/audit; echo "audit_exit:$?"

stamp "--- gateway strong token + bridge + Hermes ---"
NVIDIA_API_KEY=$(grep -E '^NVIDIA_API_KEY=' /data/home/.hermes/.env | head -1 | cut -d= -f2- | tr -d '"')
export NVIDIA_API_KEY
GW_TOKEN=$(openssl rand -hex 32); export MIXAGENT_GATEWAY_TOKEN="$GW_TOKEN"
BR_TOKEN=$(openssl rand -hex 32); export AGENTMIX_BRIDGE_TOKEN="$BR_TOKEN"
echo "gateway_token_len:${#GW_TOKEN} bridge_token_len:${#BR_TOKEN} (values not logged)"
export HERMES_HOME=/tmp/hermes-home-agentmix
node dist/cli.js serve --upstream https://integrate.api.nvidia.com --listen-port 8791 --upstream-key-env NVIDIA_API_KEY > live-reaudit-2027-01-02/gateway-server.raw.log 2>&1 &
GW_PID=$!; echo "gateway_pid:$GW_PID"
READY=0; for i in $(seq 1 90); do if curl -sS --max-time 5 http://127.0.0.1:8791/healthz >/tmp/gw-health.json 2>/dev/null; then READY=1; break; fi; sleep 2; done
echo "gateway_ready:$READY healthz:$(cat /tmp/gw-health.json 2>/dev/null)"
echo "--- gateway no-token must 401 ---"
curl -sS -o /tmp/notoken.json -w "no_token_http:%{http_code}\n" --max-time 30 -X POST http://127.0.0.1:8791/v1/chat/completions -H 'content-type: application/json' -d '{"model":"x","messages":[]}'
cat /tmp/notoken.json; echo
echo "--- gateway weak/wrong token must 401 ---"
curl -sS -o /tmp/weak.json -w "wrong_token_http:%{http_code}\n" --max-time 30 -X POST http://127.0.0.1:8791/v1/chat/completions -H 'authorization: Bearer weak' -H 'content-type: application/json' -d '{"model":"x","messages":[]}'
cat /tmp/weak.json; echo
echo "--- gateway @evil must 400 ---"
curl -sS -o /tmp/evil.json -w "evil_http:%{http_code}\n" --max-time 30 -X POST http://127.0.0.1:8791/@evil.example/v1/chat/completions -H "authorization: Bearer $GW_TOKEN" -H 'content-type: application/json' -d '{"model":"x","messages":[]}'
cat /tmp/evil.json; echo
printf "exit_ip_with_token: "; curl -sS --max-time 60 -H "authorization: Bearer $GW_TOKEN" http://127.0.0.1:8791/exit-ip; echo

stamp "--- universal bridge on tunnel 1080 ---"
AGENTMIX_BRIDGE_PORT=18080 AGENTMIX_SOCKS_PORT=1080 node /data/home/agentmix-universal/src/bridge-cli.js > live-reaudit-2027-01-02/bridge.raw.log 2>&1 &
BR_PID=$!; echo "bridge_pid:$BR_PID"; sleep 3
head -1 live-reaudit-2027-01-02/bridge.raw.log
echo "--- bridge no-auth CONNECT must 407 ---"
curl -sS -o /tmp/br-noauth.txt -w "bridge_noauth_http:%{http_code} curl_exit:%{exitcode}\n" --max-time 60 -x http://127.0.0.1:18080 https://checkip.amazonaws.com || echo "bridge_noauth_curl_failed:$?"
cat /tmp/br-noauth.txt 2>/dev/null; echo
echo "--- bridge wrong-token CONNECT must 407 ---"
curl -sS -o /tmp/br-wrong.txt -w "bridge_wrong_http:%{http_code}\n" --max-time 60 -x http://agentmix:wrong-token-wrong-token-wrong-1234@127.0.0.1:18080 https://checkip.amazonaws.com || echo "bridge_wrong_curl_failed:$?"
cat /tmp/br-wrong.txt 2>/dev/null; echo
echo "--- bridge auth CONNECT checkip (exit IP via tunnel) ---"
curl -sS -w "\nbridge_auth_http:%{http_code}\n" --max-time 120 -x "http://agentmix:$BR_TOKEN@127.0.0.1:18080" https://checkip.amazonaws.com; echo "bridge_auth_exit:$?"
echo "--- bridge target lock metadata must refuse ---"
curl -sS -w "\nbridge_metadata_http:%{http_code}\n" --max-time 60 -x "http://agentmix:$BR_TOKEN@127.0.0.1:18080" http://169.254.169.254/latest/meta-data/ || echo "bridge_metadata_curl_failed:$?"
echo "--- bridge target lock loopback must refuse ---"
curl -sS -w "\nbridge_loopback_http:%{http_code}\n" --max-time 60 -x "http://agentmix:$BR_TOKEN@127.0.0.1:18080" http://127.0.0.1:8791/healthz || echo "bridge_loopback_curl_failed:$?"
echo "--- bridge target lock port 22 must refuse ---"
curl -sS -w "\nbridge_port22_http:%{http_code}\n" --max-time 60 -x "http://agentmix:$BR_TOKEN@127.0.0.1:18080" https://example.com:22/ || echo "bridge_port22_curl_failed:$?"
echo "--- bridge x-api-key strip via http echo (dummy values only) ---"
curl -sS --max-time 120 -x "http://agentmix:$BR_TOKEN@127.0.0.1:18080" http://httpbin.org/headers -H 'x-api-key: dummy-reaudit-key-123' -H 'authorization: Bearer dummy-reaudit-bearer' -H 'x-reaudit-visible: yes-visible' > /tmp/br-headers.json; echo "bridge_headers_exit:$?"
cat /tmp/br-headers.json; echo
grep -q 'dummy-reaudit' /tmp/br-headers.json && echo "X_API_KEY_STRIP: FAIL dummy credential forwarded" || echo "X_API_KEY_STRIP: PASS dummy credential absent"
grep -q 'yes-visible' /tmp/br-headers.json && echo "NORMAL_HEADER_FORWARD: PASS" || echo "NORMAL_HEADER_FORWARD: UNCHECKED echo missing"
grep -q "$BR_TOKEN" /tmp/br-headers.json && echo "BRIDGE_TOKEN_LEAK: FAIL" || echo "BRIDGE_TOKEN_LEAK: PASS absent"
kill $BR_PID 2>/dev/null; sleep 2

stamp "--- Hermes through gateway strong token ---"
START=$(date +%s)
timeout 480 /data/home/.local/bin/hermes chat -Q --oneshot --provider custom --base-url http://127.0.0.1:8791/v1 --api-key "$GW_TOKEN" -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
echo "hermes_exit:$? latency_s:$(( $(date +%s)-START ))"
sed -e "s/$GW_TOKEN/[REDACTED]/g" -e "s/$BR_TOKEN/[REDACTED]/g" live-reaudit-2027-01-02/gateway-server.raw.log > live-reaudit-2027-01-02/gateway-server.log
sed -e "s/$GW_TOKEN/[REDACTED]/g" -e "s/$BR_TOKEN/[REDACTED]/g" live-reaudit-2027-01-02/bridge.raw.log > live-reaudit-2027-01-02/bridge.log
rm -f live-reaudit-2027-01-02/gateway-server.raw.log live-reaudit-2027-01-02/bridge.raw.log
echo "--- gateway server log (redacted) ---"; cat live-reaudit-2027-01-02/gateway-server.log
stamp "--- negative kill gateway Hermes must fail ---"
kill $GW_PID 2>/dev/null; sleep 3
START=$(date +%s)
timeout 120 /data/home/.local/bin/hermes chat -Q --oneshot --provider custom --base-url http://127.0.0.1:8791/v1 --api-key "$GW_TOKEN" -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
echo "hermes_dead_exit:$? latency_s:$(( $(date +%s)-START )) (non-zero expected)"
sleep 2; pgrep -af nym-socks5-client && echo LEFTOVER || echo "no nym-socks5-client running (clean)"

stamp "--- BNB RPC via mixnet ---"
cd /data/home/agentmix-bnb || echo "BNB_DIR_MISSING"
timeout 300 node dist/cli.js bnb block --json; echo "bnb_block_exit:$?"
timeout 300 node dist/cli.js bnb agent-query --json; echo "bnb_agent_query_exit:$?"
sleep 2; pgrep -af nym-socks5-client && echo LEFTOVER || echo "no nym-socks5-client running (clean)"
stamp DONE; touch /data/home/agentmix/agentmix/live-reaudit-2027-01-02/DONE
