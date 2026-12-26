// LLM chat completions through the mixnet tunnel (OpenAI-compatible APIs).
// Keys come from the caller's environment only; AgentMix never stores them
// and never prints them (errors carry status + a body snippet, never headers).

import { socksFetch } from './socks.js';
import type { LlmPreset } from './presets.js';

export interface ChatResult {
  content: string;
  model: string;
  /** ms from request write to first response byte. */
  ttfbMs: number;
  totalMs: number;
  status: number;
}

export interface ChatOptions {
  preset: LlmPreset;
  /** Caller-supplied key (from env). Required — no key, no call. */
  apiKey: string;
  model?: string;
  prompt: string;
  system?: string;
  maxTokens?: number;
  socksHost?: string;
  socksPort?: number;
  timeoutMs?: number;
}

export function redactSecrets(text: string): string {
  // Never let a provider token slip into an error message or log.
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ***')
    .replace(/\b(?:(?:sk-ant|sk-proj|sk|xai)-|gsk_)[A-Za-z0-9_-]{8,}\b/g, '***')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, 'AIza***')
    .slice(0, 500);
}

export async function chatCompletion(o: ChatOptions): Promise<ChatResult> {
  if (!o.apiKey) {
    throw new Error(`no API key: set ${o.preset.envKey} in the environment`);
  }
  const url = `${o.preset.baseUrl}/chat/completions`;
  const payload = JSON.stringify({
    model: o.model ?? o.preset.defaultModel,
    messages: [
      ...(o.system ? [{ role: 'system', content: o.system }] : []),
      { role: 'user', content: o.prompt },
    ],
    temperature: 0,
    max_tokens: o.maxTokens ?? 256,
  });
  const res = await socksFetch(url, o.socksHost ?? '127.0.0.1', o.socksPort ?? 1080, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${o.apiKey}`,
    },
    body: payload,
    timeoutMs: o.timeoutMs ?? o.preset.timeoutMs,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(
      `LLM call failed: HTTP ${res.status} from ${o.preset.name}: ${redactSecrets(res.body.toString('utf8'))}`,
    );
  }
  let json: {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    model?: string;
  };
  try {
    json = JSON.parse(res.body.toString('utf8'));
  } catch {
    throw new Error(`LLM call returned invalid JSON (HTTP ${res.status}): ${redactSecrets(res.body.toString('utf8'))}`);
  }
  const rawContent = json.choices?.[0]?.message?.content;
  const content = Array.isArray(rawContent)
    ? rawContent.map((part) => part.text ?? '').join('')
    : (rawContent ?? '');
  if (!content) {
    throw new Error(`LLM call returned no content (HTTP ${res.status})`);
  }
  return {
    content,
    model: json.model ?? o.model ?? o.preset.defaultModel,
    ttfbMs: res.ttfbMs,
    totalMs: res.totalMs,
    status: res.status,
  };
}
