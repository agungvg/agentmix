#!/usr/bin/env node
import { listenBridge, generateBridgeToken, assertStrongToken } from './bridge.js';
const bridgePort = +(process.env.AGENTMIX_BRIDGE_PORT ?? 18080);
const socksPort = +(process.env.AGENTMIX_SOCKS_PORT ?? 1080);
// Strong local token required: set AGENTMIX_BRIDGE_TOKEN (>=32 chars) or one
// is generated and printed once here. Never an open local proxy.
const token = process.env.AGENTMIX_BRIDGE_TOKEN
  ? assertStrongToken(process.env.AGENTMIX_BRIDGE_TOKEN, 'AGENTMIX_BRIDGE_TOKEN')
  : generateBridgeToken();
const allowedHosts = process.env.AGENTMIX_BRIDGE_ALLOWED_HOSTS
  ? process.env.AGENTMIX_BRIDGE_ALLOWED_HOSTS.split(',').map((s) => s.trim()).filter(Boolean)
  : null;
const credentialHosts = process.env.AGENTMIX_BRIDGE_CREDENTIAL_HOSTS
  ? process.env.AGENTMIX_BRIDGE_CREDENTIAL_HOSTS.split(',').map((s) => s.trim()).filter(Boolean)
  : [];
await listenBridge({ bridgePort, socksPort, token, allowedHosts, credentialHosts });
console.error(`agentmix bridge http://127.0.0.1:${bridgePort} -> socks5h://127.0.0.1:${socksPort} (fail-closed, auth required, loopback-only)`);
console.error(`HTTPS_PROXY=http://agentmix:${token}@127.0.0.1:${bridgePort}`);
