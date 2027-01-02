import { socksFetch } from './socks.js';
import { LLM_PRESETS, AGENT_PRESETS, proxyEnv } from './presets.js';
export { socksFetch } from './socks.js';
export { createBridge, listenBridge, generateBridgeToken, assertStrongToken, assertBridgeTarget } from './bridge.js';
export { LLM_PRESETS, AGENT_PRESETS, proxyEnv } from './presets.js';

export class AgentMix {
  constructor({ socksHost='127.0.0.1', socksPort=1080, bridgePort=18080, bridgeToken }={}) {
    this.socksHost=socksHost; this.socksPort=socksPort; this.bridgePort=bridgePort; this.bridgeToken=bridgeToken;
  }
  fetch(url, opts={}) { return socksFetch(url, { socksHost:this.socksHost, socksPort:this.socksPort, ...opts }); }
  async checkIp(url='https://checkip.amazonaws.com') {
    const r = await this.fetch(url); return { exitIp: r.text.trim(), status: r.status, totalMs: r.totalMs };
  }
  async llm({ preset='groq', prompt, model, apiKey }={}) {
    const p = LLM_PRESETS[preset]; if (!p) throw new Error(`unknown preset ${preset}`);
    const key = apiKey ?? process.env[p.envKey];
    if (!key) throw new Error(`missing ${p.envKey} in env (key stays yours, never stored)`);
    const r = await this.fetch(`${p.baseUrl}/chat/completions`, {
      method:'POST', headers:{ authorization:`Bearer ${key}`, 'content-type':'application/json' },
      body: JSON.stringify({ model: model ?? p.defaultModel, messages:[{role:'user', content: prompt}] }),
    });
    return { status:r.status, totalMs:r.totalMs, json: JSON.parse(r.text) };
  }
  env() { return proxyEnv(this); }
  preset(name) { return AGENT_PRESETS[name] ?? null; }
}
export default AgentMix;
