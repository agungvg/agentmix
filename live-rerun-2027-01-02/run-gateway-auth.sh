#!/usr/bin/env bash
set -uo pipefail
cd /data/home/agentmix/agentmix || exit 99
export MIXAGENT_NYM_BIN=/data/home/nym-m0/nym-socks5-client
mkdir -p live-rerun-2027-01-02
exec > live-rerun-2027-01-02/gateway-auth.log 2>&1
stamp() { echo "[$(TZ=Asia/Jakarta date -Is) WIB] $*"; }
stamp "=== Hermes gateway AUTH rerun ==="
md5sum dist/cli.js dist/gateway.js
# parse only NVIDIA_API_KEY from .env, never source/execute it
NVIDIA_API_KEY=$(grep -E '^NVIDIA_API_KEY=' /data/home/.hermes/.env | head -1 | cut -d= -f2- | tr -d '"')
export NVIDIA_API_KEY
export MIXAGENT_GATEWAY_TOKEN=agentmix-local-test-token-2027
export HERMES_HOME=/tmp/hermes-home-agentmix
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY all_proxy
printf "direct_ip: "; curl -sS --max-time 30 https://checkip.amazonaws.com; echo
node dist/cli.js serve --upstream https://integrate.api.nvidia.com --listen-port 8791 --upstream-key-env NVIDIA_API_KEY > live-rerun-2027-01-02/gateway-auth-server.log 2>&1 &
GW_PID=$!
READY=0; for i in $(seq 1 60); do if curl -sS --max-time 5 http://127.0.0.1:8791/healthz >/tmp/gw-health.json 2>/dev/null; then READY=1; break; fi; sleep 2; done
echo "gateway_ready:$READY healthz:$(cat /tmp/gw-health.json 2>/dev/null)"
echo "--- no-token must 401 ---"
curl -sS -o /tmp/notoken.json -w "no_token_http:%{http_code}\n" --max-time 30 -X POST http://127.0.0.1:8791/v1/chat/completions -H 'content-type: application/json' -d '{"model":"x","messages":[]}'
cat /tmp/notoken.json; echo
echo "--- @evil must 400 ---"
curl -sS -o /tmp/evil.json -w "evil_http:%{http_code}\n" --max-time 30 -X POST http://127.0.0.1:8791/@evil.example/v1/chat/completions -H 'authorization: Bearer agentmix-local-test-token-2027' -H 'content-type: application/json' -d '{"model":"x","messages":[]}'
cat /tmp/evil.json; echo
printf "exit_ip_with_token: "; curl -sS --max-time 60 -H 'authorization: Bearer agentmix-local-test-token-2027' http://127.0.0.1:8791/exit-ip; echo
stamp "--- Hermes with local token as api-key ---"
START=$(date +%s)
timeout 480 /data/home/.local/bin/hermes chat -Q --oneshot --provider custom --base-url http://127.0.0.1:8791/v1 --api-key agentmix-local-test-token-2027 -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
echo "hermes_auth_exit:$? latency_s:$(( $(date +%s)-START ))"
echo "--- server log ---"; cat live-rerun-2027-01-02/gateway-auth-server.log
stamp "--- negative kill gateway ---"
kill $GW_PID 2>/dev/null; sleep 3
START=$(date +%s)
timeout 180 /data/home/.local/bin/hermes chat -Q --oneshot --provider custom --base-url http://127.0.0.1:8791/v1 --api-key agentmix-local-test-token-2027 -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
echo "hermes_dead_exit:$? latency_s:$(( $(date +%s)-START )) (non-zero expected)"
sleep 2; pgrep -af nym-socks5-client && echo LEFTOVER || echo "no nym-socks5-client running (clean)"
stamp DONE; touch live-rerun-2027-01-02/GW_AUTH_DONE
