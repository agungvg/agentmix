import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GATEWAY,
  DEFAULT_PROVIDER,
  FALLBACK_GATEWAY,
  LLM_PRESETS,
  getLlmPreset,
  parseRotateMode,
} from '../src/presets.js';

describe('defaults (proven in M0 §12)', () => {
  it('default gateway is the proven aethergate US gateway', () => {
    expect(DEFAULT_GATEWAY.hostname).toBe('gw-us-01.nym.aethergate.org');
    expect(DEFAULT_GATEWAY.nodeId).toBe(2692);
    expect(DEFAULT_GATEWAY.ed25519).toBe('ZWqqqYrw2qnWfahUucW3kr6FTZxSTtYyFpsKrHiQGKJ');
  });

  it('default provider is the proven Oceanus US exit', () => {
    expect(DEFAULT_PROVIDER.hostname).toBe('nym-exit.us-node2.oceanus.li');
    expect(DEFAULT_PROVIDER.nodeId).toBe(2645);
    expect(DEFAULT_PROVIDER.networkRequester).toContain('@');
    // Its egress IP (15.204.253.244) is the exit IP M0 §12 observed.
  });

  it('fallback gateway is the docs-example node 2059, not the default', () => {
    expect(FALLBACK_GATEWAY.nodeId).toBe(2059);
    expect(FALLBACK_GATEWAY.ed25519).not.toBe(DEFAULT_GATEWAY.ed25519);
  });
});

describe('LLM presets', () => {
  it('groq + openrouter + gemini exist, https only, sane timeouts', () => {
    for (const name of ['groq', 'openrouter', 'gemini']) {
      const p = LLM_PRESETS[name];
      expect(p.baseUrl.startsWith('https://')).toBe(true);
      expect(p.timeoutMs).toBeGreaterThanOrEqual(60_000);
      expect(p.envKey).toMatch(/_API_KEY$/);
      expect(p.defaultModel.length).toBeGreaterThan(0);
    }
    expect(LLM_PRESETS.groq.envKey).toBe('GROQ_API_KEY');
    expect(LLM_PRESETS.openrouter.envKey).toBe('OPENROUTER_API_KEY');
    expect(LLM_PRESETS.gemini.envKey).toBe('GEMINI_API_KEY');
    expect(LLM_PRESETS.gemini.baseUrl).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai',
    );
    expect(LLM_PRESETS.gemini.defaultModel).toBe('gemini-3-flash-preview');
  });

  it('unknown preset throws with the known list', () => {
    expect(() => getLlmPreset('nope')).toThrow(/known: groq, openrouter, gemini/);
  });
});

describe('rotate mode', () => {
  it('defaults to per-task', () => {
    expect(parseRotateMode(undefined)).toBe('per-task');
  });
  it('rejects unknown values', () => {
    expect(() => parseRotateMode('per-minute')).toThrow(/per-call, per-task or off/);
  });
});
