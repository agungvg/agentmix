#!/usr/bin/env bash
set -uo pipefail
cd /data/home/agentmix/agentmix || exit 99
export MIXAGENT_NYM_BIN=/data/home/nym-m0/nym-socks5-client
mkdir -p live-proof-2027-01-02
exec > live-proof-2027-01-02/hermes-gateway.log 2>&1
stamp() { echo "[$(TZ=Asia/Jakarta date -Is) WIB / $(date -u -Is) UTC] $*"; }
SAVED_PATH="$PATH"
set -a; . /data/home/.hermes/.env; set +a
export PATH="/data/home/.local/bin:$SAVED_PATH"
export HERMES_HOME=/tmp/hermes-home-agentmix
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY all_proxy
stamp "=== Hermes via AgentMix gateway LIVE PROOF 2027-01-02 ==="
echo "Hermes provider: custom base_url=http://127.0.0.1:8791/v1 (AgentMix gateway)"
echo "Upstream: https://integrate.api.nvidia.com model: nvidia/nemotron-3-ultra-550b-a55b"
printf "direct_ip: "; curl -sS --max-time 30 https://checkip.amazonaws.com; echo
stamp "--- start mixagent serve ---"
node dist/cli.js serve --upstream https://integrate.api.nvidia.com --listen-port 8791 --upstream-key-env NVIDIA_API_KEY > live-proof-2027-01-02/gateway-server.log 2>&1 &
GW_PID=$!
echo "gateway_pid:$GW_PID"
READY=0
for i in $(seq 1 60); do
  if curl -sS --max-time 5 http://127.0.0.1:8791/healthz > /tmp/gw-health.json 2>/dev/null; then READY=1; break; fi
  sleep 2
done
echo "gateway_ready:$READY after ~$((i*2))s healthz:$(cat /tmp/gw-health.json 2>/dev/null)"
printf "exit_ip_via_gateway: "; curl -sS --max-time 60 http://127.0.0.1:8791/exit-ip; echo
stamp "--- Hermes through gateway ---"
START=$(date +%s)
timeout 480 /data/home/.local/bin/hermes chat -Q --oneshot --provider custom --base-url http://127.0.0.1:8791/v1 --api-key agentmix-local -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
HERMES_EXIT=$?
END=$(date +%s)
stamp "hermes_via_gateway_exit:$HERMES_EXIT latency_s:$((END-START))"
echo "--- gateway server log ---"
cat live-proof-2027-01-02/gateway-server.log
stamp "--- negative: kill gateway, Hermes must fail ---"
kill $GW_PID 2>/dev/null; sleep 3
START=$(date +%s)
timeout 180 /data/home/.local/bin/hermes chat -Q --oneshot --provider custom --base-url http://127.0.0.1:8791/v1 --api-key agentmix-local -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
NEG_EXIT=$?
END=$(date +%s)
stamp "hermes_gateway_dead_exit:$NEG_EXIT latency_s:$((END-START)) (non-zero expected)"
sleep 2
if pgrep -af nym-socks5-client; then echo "LEFTOVER FOUND"; else echo "no nym-socks5-client running (clean)"; fi
echo "hermes_via_gateway=$HERMES_EXIT hermes_gateway_dead=$NEG_EXIT" > live-proof-2027-01-02/hermes-gateway-exits.txt
stamp "DONE"
touch live-proof-2027-01-02/HERMES_GW_DONE
