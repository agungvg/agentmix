// Provider + gateway presets for AgentMix.
//
// Defaults are the combo proven in M0 §12 (2026-11-30, InstaBox hermes-lab):
// one mixnet fetch, HTTP 200, TTFB 1.989 s, exit IP != direct IP.
// Never pick gateway/provider at random: the §11 stalls came from the
// docs-example provider + a randomly picked testnet-named gateway.
// Latency-based gateway selection is unusable (623/623 failed, §11.4).

export interface GatewayPreset {
  /** Human label. */
  name: string;
  hostname: string;
  nodeId: number;
  /** ed25519 identity key — the `--gateway` value for nym-socks5-client init. */
  ed25519: string;
  ip: string;
}

export interface ExitProviderPreset {
  name: string;
  hostname: string;
  nodeId: number;
  /** Network Requester address — the `--provider` value for init. */
  networkRequester: string;
}

/** Entry gateway, proven §12. */
export const DEFAULT_GATEWAY: GatewayPreset = {
  name: 'aethergate gw-us-01 (US)',
  hostname: 'gw-us-01.nym.aethergate.org',
  nodeId: 2692,
  ed25519: 'ZWqqqYrw2qnWfahUucW3kr6FTZxSTtYyFpsKrHiQGKJ',
  ip: '152.53.80.130',
};

/** Exit provider (Network Requester), proven §12. Its egress IP is 15.204.253.244. */
export const DEFAULT_PROVIDER: ExitProviderPreset = {
  name: 'Oceanus us-node2 (US)',
  hostname: 'nym-exit.us-node2.oceanus.li',
  nodeId: 2645,
  networkRequester:
    'E6UZmiQqnUpjrTP7cFbRMVUgKxpRasGj1UrsqNv7t3CT.CwmjpefA4jcigDFgmUjntopfDWxUht5t7HyKxp1h1XVc@2LLiNpHsvszWukSBkSHeCcEetsS8iJDQemKaWpXmfUsT',
};

/**
 * Docs-example gateway (node 2059, DE). FALLBACK ONLY — the §11 slow leg.
 * Its network_requester is null in the nym-api described feed (checked
 * 2026-11-30), so the provider must be resolved from the feed at runtime
 * (see tunnel.resolveNode) or supplied explicitly with --provider.
 */
export const FALLBACK_GATEWAY: GatewayPreset = {
  name: 'docs-example mainnet-gateway1 (DE)',
  hostname: 'mainnet-gateway1.nymte.ch',
  nodeId: 2059,
  ed25519: 'Fo4f4SQLdoyoGkFae5TpVhRVoXCF8UiypLVGtGjujVPf',
  ip: '185.100.86.106',
};

/** nym-api feed the client itself uses; the source for gateway/provider lookup. */
export const NYM_NODES_FEED =
  'https://validator.nymtech.net/api/v1/nym-nodes/described';

export interface LlmPreset {
  name: string;
  /** OpenAI-compatible base URL (no trailing slash). */
  baseUrl: string;
  defaultModel: string;
  /** Mixnet adds latency; agent calls time out by default. */
  timeoutMs: number;
  /** Env var holding the caller's own key. AgentMix never stores keys. */
  envKey: string;
}

export const LLM_PRESETS: Record<string, LlmPreset> = {
  groq: {
    name: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    timeoutMs: 120_000,
    envKey: 'GROQ_API_KEY',
  },
  openrouter: {
    name: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    timeoutMs: 120_000,
    envKey: 'OPENROUTER_API_KEY',
  },
  gemini: {
    name: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3-flash-preview',
    timeoutMs: 120_000,
    envKey: 'GEMINI_API_KEY',
  },
};

export function getLlmPreset(name: string): LlmPreset {
  const p = LLM_PRESETS[name.toLowerCase()];
  if (!p) {
    throw new Error(
      `unknown LLM preset "${name}" (known: ${Object.keys(LLM_PRESETS).join(', ')})`,
    );
  }
  return p;
}

/** How often the mixnet identity (and exit) is replaced. */
export type RotateMode = 'per-call' | 'per-task' | 'off';

export function parseRotateMode(raw: string | undefined): RotateMode {
  if (!raw) return 'per-task';
  if (raw === 'per-call' || raw === 'per-task' || raw === 'off') return raw;
  throw new Error(`--rotate must be per-call, per-task or off (got "${raw}")`);
}
