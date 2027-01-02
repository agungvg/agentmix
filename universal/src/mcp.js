#!/usr/bin/env node
// Minimal MCP stdio server (JSON-RPC). Tools route via SOCKS5 only.
import readline from 'node:readline';
import { AgentMix } from './index.js';
import { AGENT_PRESETS, LLM_PRESETS } from './presets.js';

const mix = new AgentMix({
  socksHost: process.env.AGENTMIX_SOCKS_HOST ?? '127.0.0.1',
  socksPort: +(process.env.AGENTMIX_SOCKS_PORT ?? 1080),
  bridgePort: +(process.env.AGENTMIX_BRIDGE_PORT ?? 18080),
});
const TOOLS = [
  { name:'agentmix_fetch', description:'Fetch a URL through the Nym SOCKS5 tunnel (fail-closed).', inputSchema:{type:'object',properties:{url:{type:'string'},method:{type:'string'}},required:['url']} },
  { name:'agentmix_check_ip', description:'Exit IP seen through the tunnel.', inputSchema:{type:'object',properties:{}} },
  { name:'agentmix_llm', description:'One LLM call through the tunnel; key from env, never stored.', inputSchema:{type:'object',properties:{preset:{type:'string'},prompt:{type:'string'},model:{type:'string'}},required:['prompt']} },
  { name:'agentmix_env', description:'Proxy env vars to give a local agent (ALL_PROXY socks5h + HTTP bridge).', inputSchema:{type:'object',properties:{}} },
  { name:'agentmix_presets', description:'Agent + LLM presets and honest routing notes.', inputSchema:{type:'object',properties:{}} },
];
async function callTool(name, args={}) {
  if (name==='agentmix_fetch') { const r=await mix.fetch(args.url,{method:args.method??'GET'}); return {status:r.status,totalMs:r.totalMs,body:r.text.slice(0,20000)}; }
  if (name==='agentmix_check_ip') return mix.checkIp();
  if (name==='agentmix_llm') return mix.llm(args);
  if (name==='agentmix_env') return mix.env();
  if (name==='agentmix_presets') return { agents:AGENT_PRESETS, llm:Object.keys(LLM_PRESETS) };
  throw new Error(`unknown tool ${name}`);
}
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async line => {
  if (!line.trim()) return;
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const reply = result => process.stdout.write(JSON.stringify({ jsonrpc:'2.0', id:msg.id, result })+'\n');
  const fail = e => process.stdout.write(JSON.stringify({ jsonrpc:'2.0', id:msg.id, error:{code:-32000,message:String(e.message??e)} })+'\n');
  try {
    if (msg.method==='initialize') reply({ protocolVersion:'2024-11-05', capabilities:{tools:{}}, serverInfo:{name:'agentmix-universal',version:'0.1.0'} });
    else if (msg.method==='tools/list') reply({ tools: TOOLS });
    else if (msg.method==='tools/call') {
      const out = await callTool(msg.params.name, msg.params.arguments);
      reply({ content:[{type:'text', text: JSON.stringify(out)}] });
    } else if (msg.method==='ping') reply({});
    else if (msg.id !== undefined) fail(new Error(`method not found: ${msg.method}`));
  } catch (e) { fail(e); }
});
