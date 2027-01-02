#!/usr/bin/env node
import { listenBridge } from './bridge.js';
const bridgePort = +(process.env.AGENTMIX_BRIDGE_PORT ?? 18080);
const socksPort = +(process.env.AGENTMIX_SOCKS_PORT ?? 1080);
await listenBridge({ bridgePort, socksPort });
console.error(`agentmix bridge http://127.0.0.1:${bridgePort} -> socks5h://127.0.0.1:${socksPort} (fail-closed)`);
