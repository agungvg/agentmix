#!/usr/bin/env bash
set -uo pipefail
cd /data/home/agentmix/agentmix || exit 99
export MIXAGENT_NYM_BIN=/data/home/nym-m0/nym-socks5-client
mkdir -p live-reaudit-2027-01-02
exec > live-reaudit-2027-01-02/bridge-rerun.log 2>&1
stamp() { echo "[$(TZ=Asia/Jakarta date -Is) WIB] $*"; }
stamp "=== bridge live rerun after ECONNRESET fix ==="
md5sum /data/home/agentmix-universal/src/bridge.js dist/gateway.js
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY all_proxy
NVIDIA_API_KEY=$(grep -E '^NVIDIA_API_KEY=' /data/home/.hermes/.env | head -1 | cut -d= -f2- | tr -d '"')
export NVIDIA_API_KEY
GW_TOKEN=$(openssl rand -hex 32); export MIXAGENT_GATEWAY_TOKEN="$GW_TOKEN"
BR_TOKEN=$(openssl rand -hex 32); export AGENTMIX_BRIDGE_TOKEN="$BR_TOKEN"
node dist/cli.js serve --upstream https://integrate.api.nvidia.com --listen-port 8791 --upstream-key-env NVIDIA_API_KEY > live-reaudit-2027-01-02/gateway-bridge-rerun.raw.log 2>&1 &
GW_PID=$!
READY=0; for i in $(seq 1 90); do if curl -sS --max-time 5 http://127.0.0.1:8791/healthz >/tmp/gw-health.json 2>/dev/null; then READY=1; break; fi; sleep 2; done
echo "gateway_ready:$READY"
AGENTMIX_BRIDGE_PORT=18080 AGENTMIX_SOCKS_PORT=1080 node /data/home/agentmix-universal/src/bridge-cli.js > live-reaudit-2027-01-02/bridge-rerun-server.raw.log 2>&1 &
BR_PID=$!; sleep 3; head -1 live-reaudit-2027-01-02/bridge-rerun-server.raw.log
echo "--- no-auth 407 ---"
curl -sS -o /tmp/x -w "noauth_http:%{http_code}\n" --max-time 60 -x http://127.0.0.1:18080 https://checkip.amazonaws.com || echo "noauth_curl_failed:$? (407 in stderr above)"
echo "--- port22 target lock 502 ---"
curl -sS -o /tmp/x -w "port22_http:%{http_code}\n" --max-time 60 -x "http://agentmix:$BR_TOKEN@127.0.0.1:18080" https://example.com:22/ || echo "port22_curl_failed:$? (502 in stderr above)"
echo "--- metadata target lock ---"
curl -sS -w "\nmetadata_http:%{http_code}\n" --max-time 60 -x "http://agentmix:$BR_TOKEN@127.0.0.1:18080" http://169.254.169.254/latest/meta-data/
echo "--- bridge still alive after refusals/resets? auth checkip ---"
curl -sS -w "\nauth_http:%{http_code}\n" --max-time 120 -x "http://agentmix:$BR_TOKEN@127.0.0.1:18080" https://checkip.amazonaws.com; echo "auth_exit:$?"
kill -0 $BR_PID 2>/dev/null && echo "BRIDGE_ALIVE_AFTER_RESETS: PASS" || echo "BRIDGE_ALIVE_AFTER_RESETS: FAIL"
echo "--- x-api-key strip http echo dummy only ---"
curl -sS --max-time 120 -x "http://agentmix:$BR_TOKEN@127.0.0.1:18080" http://httpbin.org/headers -H 'x-api-key: dummy-reaudit-key-123' -H 'authorization: Bearer dummy-reaudit-bearer' -H 'x-reaudit-visible: yes-visible' > /tmp/br-headers.json; echo "headers_exit:$?"
cat /tmp/br-headers.json; echo
if [ -s /tmp/br-headers.json ]; then
  grep -q 'dummy-reaudit' /tmp/br-headers.json && echo "X_API_KEY_STRIP: FAIL" || echo "X_API_KEY_STRIP: PASS dummy absent"
  grep -q 'yes-visible' /tmp/br-headers.json && echo "NORMAL_HEADER_FORWARD: PASS" || echo "NORMAL_HEADER_FORWARD: UNCHECKED"
  grep -q "$BR_TOKEN" /tmp/br-headers.json && echo "BRIDGE_TOKEN_LEAK: FAIL" || echo "BRIDGE_TOKEN_LEAK: PASS absent"
else echo "X_API_KEY_STRIP: UNCHECKED echo empty"; fi
kill $BR_PID 2>/dev/null; kill $GW_PID 2>/dev/null; sleep 3
sed -e "s/$GW_TOKEN/[REDACTED]/g" -e "s/$BR_TOKEN/[REDACTED]/g" live-reaudit-2027-01-02/gateway-bridge-rerun.raw.log > live-reaudit-2027-01-02/gateway-bridge-rerun.log
sed -e "s/$GW_TOKEN/[REDACTED]/g" -e "s/$BR_TOKEN/[REDACTED]/g" live-reaudit-2027-01-02/bridge-rerun-server.raw.log > live-reaudit-2027-01-02/bridge-rerun-server.log
rm -f live-reaudit-2027-01-02/*.raw.log
echo "--- bridge server log redacted ---"; cat live-reaudit-2027-01-02/bridge-rerun-server.log
pgrep -af nym-socks5-client && echo LEFTOVER || echo "no nym-socks5-client running (clean)"
stamp DONE; touch live-reaudit-2027-01-02/BRIDGE_DONE
