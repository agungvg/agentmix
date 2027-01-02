# AgentMix Universal — support for all local agents (soon)

> **Status: SOON / in testing.** The website may say "support for all agents",
> with status **soon**, until this universal layer is tested end-to-end against
> a live Nym tunnel per agent. Do not claim full support today.

AgentMix routes a local agent's HTTP API traffic through the Nym mixnet
(SOCKS5, fail-closed, no clearnet fallback). Hermes is one test case, not the
only target. This package is the universal layer so any local agent can use it:

| Lane | For | How |
|---|---|---|
| MCP server | Hermes, OpenClaw, any MCP client | `node src/mcp.js` — tools `agentmix_fetch`, `agentmix_check_ip`, `agentmix_llm`, `agentmix_env`, `agentmix_presets` |
| Node SDK | Node agents/scripts/LangChain.js | `import AgentMix from 'agentmix-universal'` |
| Python SDK | Python agents/LangChain/bots | `from agentmix_universal import AgentMix` |
| HTTP proxy bridge | Agents that only speak HTTP proxy | `node src/bridge-cli.js` → `http://127.0.0.1:18080` → SOCKS5 Nym (auth required: strong local token, loopback-only, target-locked, rate-limited — not an open proxy) |
| Proxy env | curl, CLIs, bots | `ALL_PROXY=socks5h://127.0.0.1:1080`, `HTTPS_PROXY=http://agentmix:<token>@127.0.0.1:18080` |

## Tutorial (plain English)

1. **What this is.** AgentMix is a local CLI/router. The website is only the
   guide and proof receipt; it does not run a tunnel in your browser.
2. **Start the tunnel first** with AgentMix core (`mixagent check` proves
   direct IP vs exit IP). This layer assumes SOCKS5 on `127.0.0.1:1080`.
3. **Pick your lane** from the table above. MCP is the cleanest for agents;
   SDK for code you control; bridge/env for tools you cannot change.
4. **Verify before trusting.** Call `agentmix_check_ip` / `check_ip()` and
   confirm the exit IP differs from your direct IP. A tool that ignores proxy
   settings is **not** routed — the audit/check is the proof, not the config.
5. **LLM calls.** `llm(prompt, preset)` uses your own API key from env
   (`GROQ_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`). Keys are never
   stored. The provider sees the Nym exit IP, but still knows your account
   from the key. AgentMix hides network metadata, not account identity.
6. **Fail-closed.** If the tunnel is down, calls throw / bridge returns 502.
   Nothing silently falls back to a direct connection.
7. **Limits.** Hosted web agents (ChatGPT/Claude/Gemini web) cannot be routed:
   their requests originate on provider servers. Phone apps are not routed.
   Websocket/long-poll legs of bots must be audited separately.

## Examples

Node:

```js
import AgentMix from 'agentmix-universal';
const mix = new AgentMix();
console.log(await mix.checkIp());
console.log(await mix.llm({ preset: 'groq', prompt: 'Reply with exactly the word PONG.' }));
```

Python:

```python
from agentmix_universal import AgentMix
mix = AgentMix()
print(mix.check_ip())
print(mix.llm("Reply with exactly the word PONG.", preset="groq"))
```

MCP client config (Hermes/OpenClaw style):

```json
{ "mcpServers": { "agentmix": { "command": "node", "args": ["src/mcp.js"] } } }
```

Bridge for HTTP-proxy-only agents:

```sh
node src/bridge-cli.js
# bridge-cli prints the HTTPS_PROXY line with its generated token; or set AGENTMIX_BRIDGE_TOKEN (>=32 chars)
HTTPS_PROXY=http://agentmix:$AGENTMIX_BRIDGE_TOKEN@127.0.0.1:18080 curl -s https://checkip.amazonaws.com
```

## Test matrix

See `docs/TEST-MATRIX.md`. Local fake-SOCKS tests pass; live Nym per-agent
proof is the gate before "soon" becomes "supported".
