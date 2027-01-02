// HTTP proxy bridge -> SOCKS5 (Nym). For agents that only speak HTTP proxy.
// CONNECT (https) and absolute-form http. Fail-closed: upstream only via SOCKS.
import http from 'node:http';
import net from 'node:net';
import { socksConnect } from './socks.js';

export function createBridge({ socksHost='127.0.0.1', socksPort=1080, timeoutMs=120000 }={}) {
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url); // absolute-form required
      const port = u.port ? +u.port : 80;
      const { socket, rest } = await socksConnect({ socksHost, socksPort, targetHost: u.hostname, targetPort: port, timeoutMs });
      const headers = { ...req.headers, host: u.host, connection: 'close' };
      delete headers['proxy-connection'];
      const lines = [`${req.method} ${(u.pathname||'/')+u.search} HTTP/1.1`];
      for (const [k,v] of Object.entries(headers)) lines.push(`${k}: ${v}`);
      socket.write(lines.join('\r\n') + '\r\n\r\n');
      if (rest.length) req.socket.write(rest);
      req.pipe(socket, { end: false });
      socket.pipe(req.socket);
      socket.on('error', () => req.socket.destroy());
    } catch (e) {
      res.writeHead(502, {'content-type':'text/plain'}); res.end(`agentmix bridge fail-closed: ${e.message}`);
    }
  });
  server.on('connect', async (req, client, head) => {
    try {
      const [host, portStr] = req.url.split(':');
      const { socket, rest } = await socksConnect({ socksHost, socksPort, targetHost: host, targetPort: +(portStr||443), timeoutMs });
      client.write('HTTP/1.1 200 Connection Established\r\nProxy-Agent: agentmix-universal\r\n\r\n');
      if (rest.length) client.write(rest);
      if (head?.length) socket.write(head);
      socket.pipe(client); client.pipe(socket);
      socket.on('error', () => client.destroy()); client.on('error', () => socket.destroy());
    } catch (e) {
      client.end(`HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\n\r\nagentmix bridge fail-closed: ${e.message}`);
    }
  });
  return server;
}
export function listenBridge(opts={}) {
  const { bridgeHost='127.0.0.1', bridgePort=18080, ...rest } = opts;
  const server = createBridge(rest);
  return new Promise(resolve => server.listen(bridgePort, bridgeHost, () => resolve(server)));
}
