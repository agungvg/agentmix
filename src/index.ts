// AgentMix — public library surface.
export {
  DEFAULT_GATEWAY,
  DEFAULT_PROVIDER,
  FALLBACK_GATEWAY,
  LLM_PRESETS,
  NYM_NODES_FEED,
  getLlmPreset,
  parseRotateMode,
} from './presets.js';
export type { GatewayPreset, ExitProviderPreset, LlmPreset, RotateMode } from './presets.js';
export { socksFetch } from './socks.js';
export type { SocksResponse, SocksRequestOptions } from './socks.js';
export {
  buildInitArgs,
  buildRunArgs,
  clientConfigDir,
  fetchDescribedNodes,
  findNodeByHostname,
  initIdentity,
  isPortOpen,
  newIdentityId,
  resolveBinary,
  startClient,
  stopClient,
  validateIdentityId,
  verifyExistingIdentity,
} from './tunnel.js';
export type { TunnelOptions, RunningTunnel, DescribedNode } from './tunnel.js';
export { chatCompletion, redactSecrets } from './llm.js';
export { VERSION } from './version.js';
export type { ChatResult, ChatOptions } from './llm.js';
export {
  auditPassed,
  classifySealedProbe,
  parseSealedProbeOutput,
  renderAuditJson,
  renderAuditMarkdown,
  runAudit,
  WEBRTC_STUN_NA,
} from './audit.js';
export type {
  AuditReport,
  AuditProbeResult,
  AuditRunOptions,
  ProbeStatus,
  SealedProbeOutput,
} from './audit.js';
