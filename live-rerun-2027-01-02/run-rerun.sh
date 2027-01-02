#!/usr/bin/env bash
set -uo pipefail
cd /data/home/agentmix/agentmix || exit 99
export MIXAGENT_NYM_BIN=/data/home/nym-m0/nym-socks5-client
mkdir -p live-rerun-2027-01-02
exec > live-rerun-2027-01-02/rerun.log 2>&1
stamp() { echo "[$(TZ=Asia/Jakarta date -Is) WIB] $*"; }
stamp "=== AgentMix LIVE RERUN after 7-fix 2027-01-02 hermes-lab ==="
hostname; node --version; md5sum dist/cli.js dist/tunnel.js dist/audit.js dist/gateway.js
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY all_proxy
stamp "--- direct IP x3 ---"
for i in 1 2 3; do printf "direct %s: " "$i"; curl -sS --max-time 30 https://checkip.amazonaws.com; echo "curl_exit:$?"; done
stamp "--- check --direct-probe --json ---"
timeout 300 node dist/cli.js check --direct-probe --json; echo "check_exit:$?"
stamp "--- fetch ---"
timeout 300 node dist/cli.js fetch https://checkip.amazonaws.com; echo "fetch_exit:$?"
stamp "--- audit --direct-probe ---"
timeout 600 node dist/cli.js audit --direct-probe --out live-rerun-2027-01-02/audit; echo "audit_exit:$?"
stamp "--- env strip smoke (run) ---"
GROQ_API_KEY=should-not-leak NVIDIA_API_KEY=should-not-leak timeout 300 node dist/cli.js run -- node -e 'console.log(JSON.stringify({groq:process.env.GROQ_API_KEY??null,nvidia:process.env.NVIDIA_API_KEY??null,all_proxy:process.env.ALL_PROXY??null}))'; echo "envstrip_exit:$?"
stamp "--- reuse listener NEGATIVE: fake non-SOCKS on 1080 ---"
python3 -c 'import socket,time; s=socket.socket(); s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); s.bind(("127.0.0.1",1080)); s.listen(5); time.sleep(120)' &
FAKE_PID=$!; sleep 2
timeout 120 node dist/cli.js check --direct-probe --reuse-tunnel --json; echo "reuse_fake_exit:$? (non-zero expected)"
kill $FAKE_PID 2>/dev/null; sleep 2
stamp "--- Hermes gateway + reuse POSITIVE ---"
SAVED_PATH="$PATH"; set -a; . /data/home/.hermes/.env; set +a
export PATH="/data/home/.local/bin:$SAVED_PATH"; export HERMES_HOME=/tmp/hermes-home-agentmix
node dist/cli.js serve --upstream https://integrate.api.nvidia.com --listen-port 8791 --upstream-key-env NVIDIA_API_KEY > live-rerun-2027-01-02/gateway-server.log 2>&1 &
GW_PID=$!; echo "gateway_pid:$GW_PID"
READY=0; for i in $(seq 1 60); do if curl -sS --max-time 5 http://127.0.0.1:8791/healthz >/tmp/gw-health.json 2>/dev/null; then READY=1; break; fi; sleep 2; done
echo "gateway_ready:$READY healthz:$(cat /tmp/gw-health.json 2>/dev/null)"
printf "exit_ip_via_gateway: "; curl -sS --max-time 60 http://127.0.0.1:8791/exit-ip; echo
stamp "--- reuse POSITIVE: check --reuse-tunnel while serve tunnel up ---"
timeout 180 node dist/cli.js check --direct-probe --reuse-tunnel --json; echo "reuse_real_exit:$? (0 expected)"
stamp "--- Hermes through gateway ---"
START=$(date +%s)
timeout 480 /data/home/.local/bin/hermes chat -Q --oneshot --provider custom --base-url http://127.0.0.1:8791/v1 --api-key agentmix-local -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
echo "hermes_exit:$? latency_s:$(( $(date +%s)-START ))"
echo "--- gateway server log ---"; cat live-rerun-2027-01-02/gateway-server.log
stamp "--- negative: kill gateway, Hermes must fail ---"
kill $GW_PID 2>/dev/null; sleep 3
START=$(date +%s)
timeout 180 /data/home/.local/bin/hermes chat -Q --oneshot --provider custom --base-url http://127.0.0.1:8791/v1 --api-key agentmix-local -m nvidia/nemotron-3-ultra-550b-a55b --reasoning none --max-turns 2 -q "Reply with exactly the word PONG and nothing else."
echo "hermes_dead_exit:$? latency_s:$(( $(date +%s)-START )) (non-zero expected)"
sleep 2; pgrep -af nym-socks5-client && echo "LEFTOVER FOUND" || echo "no nym-socks5-client running (clean)"
stamp "DONE"; touch live-rerun-2027-01-02/DONE
