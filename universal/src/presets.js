export const LLM_PRESETS = {
  groq: { baseUrl:'https://api.groq.com/openai/v1', defaultModel:'llama-3.3-70b-versatile', envKey:'GROQ_API_KEY' },
  openrouter: { baseUrl:'https://openrouter.ai/api/v1', defaultModel:'meta-llama/llama-3.3-70b-instruct:free', envKey:'OPENROUTER_API_KEY' },
  gemini: { baseUrl:'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel:'gemini-3-flash-preview', envKey:'GEMINI_API_KEY' },
};
export const AGENT_PRESETS = {
  hermes: { kind:'local-agent', route:'env-proxy-or-mcp', notes:'Set ALL_PROXY/HTTPS_PROXY to the bridge or add the MCP server; verify with check-ip before trusting.' },
  openclaw: { kind:'local-agent', route:'env-proxy-or-mcp', notes:'Same as Hermes: proxy env for its HTTP client, or MCP tools for explicit routed calls.' },
  langchain: { kind:'sdk', route:'sdk-or-proxy', notes:'Use the Python/Node SDK fetch, or pass the bridge URL as the HTTP client proxy.' },
  bot: { kind:'bot', route:'env-proxy', notes:'Telegram/Discord bots: proxy env for API calls; long-poll/websocket legs must be audited separately.' },
  script: { kind:'script', route:'sdk-or-run', notes:'curl/Python/Node scripts: SDK fetch or ALL_PROXY wrapper; tools ignoring proxy are NOT routed.' },
  hosted: { kind:'hosted-web', route:'none', notes:'ChatGPT/Claude/Gemini web: requests originate on their servers; AgentMix cannot route them.' },
};
export function proxyEnv({ socksHost='127.0.0.1', socksPort=1080, bridgePort=18080 }={}) {
  return {
    ALL_PROXY: `socks5h://${socksHost}:${socksPort}`,
    all_proxy: `socks5h://${socksHost}:${socksPort}`,
    HTTPS_PROXY: `http://${socksHost}:${bridgePort}`,
    HTTP_PROXY: `http://${socksHost}:${bridgePort}`,
    https_proxy: `http://${socksHost}:${bridgePort}`,
    http_proxy: `http://${socksHost}:${bridgePort}`,
    NO_PROXY: 'localhost,127.0.0.1',
  };
}
