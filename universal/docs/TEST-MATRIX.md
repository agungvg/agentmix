# Test matrix — honest status (2027-01-02)

Web wording: **"support for all agents — soon"** until live per-agent proof
passes. No full-support claim today.

## Executed locally (fake SOCKS5 + fake target, `npm test` 8/8 PASS)

| Lane | Result | Evidence |
|---|---|---|
| Node SDK fetch | ROUTED (local fake) | domain passed to SOCKS (socks5h semantics), body returned |
| Node SDK fail-closed | PASS | dead SOCKS throws, no direct path |
| HTTP bridge absolute-form | ROUTED (local fake) | request forwarded via SOCKS |
| HTTP bridge CONNECT | ROUTED (local fake) | CONNECT tunnel via SOCKS, target body returned |
| Bridge fail-closed | PASS | dead SOCKS → 502 |
| Proxy env + presets | PASS | ALL_PROXY socks5h, HTTPS_PROXY bridge, hosted=none |
| MCP stdio | PASS | initialize, tools/list (5), fetch + env tool calls |
| Python SDK fetch | ROUTED (local fake) | same fake SOCKS, body returned |

## UNCHECKED — live proof still required

| Agent/lane | Status | Gate |
|---|---|---|
| Hermes via MCP/env, live Nym | UNCHECKED here | live proof running separately; do not duplicate/disturb |
| OpenClaw | UNCHECKED | install MCP config, check-ip exit != direct, LLM PONG |
| LangChain Python/Node | UNCHECKED | SDK check_ip + one chain call via tunnel |
| Telegram/Discord bot | UNCHECKED | API leg + websocket/long-poll leg audited separately |
| curl/script ALL_PROXY | UNCHECKED live | routed check-ip vs direct, recorded |
| Proxy-ignoring tool | EXPECTED NOT ROUTED | must be detected by check/audit, never claimed routed |
| Hosted web agents | NOT SUPPORTED | requests originate on provider servers |
| Live LLM via universal SDK | UNCHECKED | free route only, no paid key |
| BNB RPC via universal layer | UNCHECKED | separate AgentMix-BNB Hermes plan |

## Proof plan (per agent, before "soon" → "supported")

1. Direct IP sampled 3x. 2. Tunnel up, exit IP differs. 3. Agent's real call
(LLM PONG / RPC block / bot API) through its lane. 4. Kill tunnel → call
fails (fail-closed). 5. Leak audit leaked: 0. 6. Record receipt with date,
exit IP, latency, agent + lane. Only then mark that agent SUPPORTED.
