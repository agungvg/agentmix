// LIVE test — opt-in only: MIXAGENT_LIVE=1 npm run test:live
// Requires a running nym-socks5-client on 127.0.0.1:$MIXAGENT_SOCKS_PORT
// (default 1080), started by scripts/live-m1.sh on the box, or any host
// with direct internet. Writes the proof log to examples/live-m1-fetch.txt.
// The LLM part runs only when a provider key is present in the environment;
// otherwise it is skipped and the report says so honestly.
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { socksFetch } from '../src/socks.js';
import { chatCompletion } from '../src/llm.js';
import { getLlmPreset } from '../src/presets.js';

const LIVE = process.env.MIXAGENT_LIVE === '1';
const SOCKS_PORT = parseInt(process.env.MIXAGENT_SOCKS_PORT ?? '1080', 10);
const DIRECT_IP_URL = 'https://checkip.amazonaws.com';

describe.skipIf(!LIVE)('live mixnet (MIXAGENT_LIVE=1)', () => {
  it('exit IP differs from direct IP', async () => {
    const direct: string[] = [];
    for (let k = 0; k < 3; k++) {
      const res = await fetch(DIRECT_IP_URL, { signal: AbortSignal.timeout(15_000) });
      if (res.ok) direct.push((await res.text()).trim());
    }
    const res = await socksFetch(DIRECT_IP_URL, '127.0.0.1', SOCKS_PORT, {
      timeoutMs: 120_000,
    });
    expect(res.status).toBe(200);
    const exitIp = res.body.toString('utf8').trim();
    const log = [
      'AgentMix M1 live fetch',
      `date: ${new Date().toISOString()}`,
      `direct IP (3 samples): ${direct.join(', ')}`,
      `exit IP via mixnet: ${exitIp}`,
      `HTTP ${res.status}, TTFB ${res.ttfbMs} ms, total ${res.totalMs} ms`,
      `exit != direct: ${direct.length > 0 && !direct.includes(exitIp) ? 'YES' : 'NO'}`,
      '',
    ].join('\n');
    writeFileSync('examples/live-m1-fetch.txt', log);
    expect(direct.length).toBeGreaterThan(0);
    expect(direct).not.toContain(exitIp);
  });

  it('one real LLM call via the mixnet (key required)', async () => {
    const presetName = process.env.GROQ_API_KEY ? 'groq' : process.env.OPENROUTER_API_KEY ? 'openrouter' : null;
    if (!presetName) {
      console.log('SKIPPED live LLM call: no GROQ_API_KEY / OPENROUTER_API_KEY in env');
      return;
    }
    const preset = getLlmPreset(presetName);
    const result = await chatCompletion({
      preset,
      apiKey: process.env[preset.envKey]!,
      prompt: 'Reply with exactly the word PONG and nothing else.',
      socksPort: SOCKS_PORT,
    });
    const log = [
      'AgentMix M1 live LLM call',
      `date: ${new Date().toISOString()}`,
      `preset: ${preset.name}, model: ${result.model}`,
      `HTTP ${result.status}, TTFB ${result.ttfbMs} ms, total ${result.totalMs} ms`,
      `response: ${result.content}`,
      '',
    ].join('\n');
    writeFileSync('examples/live-m1-llm.txt', log);
    expect(result.content.trim().length).toBeGreaterThan(0);
  });
});
