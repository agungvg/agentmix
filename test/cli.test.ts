import { describe, expect, it } from 'vitest';
import { parseArgs } from '../src/cli.js';

describe('CLI arg parsing', () => {
  it('fetch takes a url + flags', () => {
    const o = parseArgs(['fetch', 'https://example.com', '--rotate', 'per-call', '--json']);
    expect(o.command).toBe('fetch');
    expect(o.positional).toEqual(['https://example.com']);
    expect(o.rotate).toBe('per-call');
    expect(o.json).toBe(true);
  });

  it('run captures everything after --', () => {
    const o = parseArgs(['run', '--', 'curl', '-s', 'https://example.com']);
    expect(o.command).toBe('run');
    expect(o.positional).toEqual(['curl', '-s', 'https://example.com']);
  });

  it('llm takes preset + prompt + model', () => {
    const o = parseArgs(['llm', '--preset', 'groq', '--prompt', 'hi', '--model', 'm1']);
    expect(o.preset).toBe('groq');
    expect(o.prompt).toBe('hi');
    expect(o.model).toBe('m1');
  });

  it('defaults: per-task rotation, port 1080, 120 s timeout', () => {
    const o = parseArgs(['check']);
    expect(o.rotate).toBe('per-task');
    expect(o.socksPort).toBe(1080);
    expect(o.timeoutMs).toBe(120_000);
  });

  it('audit takes --out + --llm-preset + --provider-hostname', () => {
    const o = parseArgs([
      'audit',
      '--out', 'examples/live-m2-audit',
      '--llm-preset', 'gemini',
      '--provider-hostname', 'nym-exit.us-node3.oceanus.li',
    ]);
    expect(o.command).toBe('audit');
    expect(o.out).toBe('examples/live-m2-audit');
    expect(o.llmPreset).toBe('gemini');
    expect(o.providerHostname).toBe('nym-exit.us-node3.oceanus.li');
  });

  it('unknown flag throws', () => {
    expect(() => parseArgs(['fetch', 'https://x', '--bogus'])).toThrow(/unknown flag/);
  });

  it('version + reuse-tunnel flags parse', () => {
    expect(parseArgs(['--version']).command).toBe('version');
    expect(parseArgs(['check', '--reuse-tunnel']).reuseTunnel).toBe(true);
    expect(parseArgs(['check']).reuseTunnel).toBe(false);
  });

  it('numeric flags are bounded integers', () => {
    expect(parseArgs(['check', '--socks-port', '11080']).socksPort).toBe(11080);
    expect(() => parseArgs(['check', '--socks-port', '0'])).toThrow(/--socks-port/);
    expect(() => parseArgs(['check', '--socks-port', '70000'])).toThrow(/--socks-port/);
    expect(() => parseArgs(['check', '--timeout', 'NaN'])).toThrow(/--timeout/);
  });

  it('bad rotate value throws', () => {
    expect(() => parseArgs(['fetch', 'https://x', '--rotate', 'daily'])).toThrow();
  });
});
