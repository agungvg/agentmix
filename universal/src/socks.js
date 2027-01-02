// SOCKS5 client + HTTP(S) fetch. Fail-closed: no direct path exists here.
import net from 'node:net';
import tls from 'node:tls';

export function socksConnect({ socksHost='127.0.0.1', socksPort=1080, targetHost, targetPort, timeoutMs=120000 }) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host: socksHost, port: socksPort });
    let buf = Buffer.alloc(0), stage = 0;
    const timer = setTimeout(() => { s.destroy(); reject(new Error('SOCKS5 timeout')); }, timeoutMs);
    const fail = e => { clearTimeout(timer); s.destroy(); reject(e); };
    s.once('error', fail);
    s.once('connect', () => s.write(Buffer.from([5,1,0])));
    s.on('data', d => {
      buf = Buffer.concat([buf, d]);
      try {
        if (stage === 0) {
          if (buf.length < 2) return;
          if (buf[0] !== 5 || buf[1] !== 0) return fail(new Error('SOCKS5 greeting rejected'));
          buf = buf.subarray(2); stage = 1;
          const h = Buffer.from(targetHost, 'utf8');
          if (!h.length || h.length > 255) return fail(new Error('bad target host'));
          s.write(Buffer.concat([Buffer.from([5,1,0,3,h.length]), h, Buffer.from([targetPort>>8, targetPort&255])]));
        }
        if (stage === 1) {
          if (buf.length < 4) return;
          if (buf[0] !== 5 || buf[1] !== 0) return fail(new Error(`SOCKS5 CONNECT failed code ${buf[1]}`));
          const atyp = buf[3];
          let need = atyp===1 ? 10 : atyp===4 ? 22 : atyp===3 ? (buf.length>=5 ? 5+buf[4]+2 : Infinity) : -1;
          if (need < 0) return fail(new Error('SOCKS5 bad atyp'));
          if (buf.length < need) return;
          const rest = buf.subarray(need);
          clearTimeout(timer); s.removeAllListeners('data'); s.removeAllListeners('error');
          resolve({ socket: s, rest });
        }
      } catch (e) { fail(e); }
    });
  });
}

export async function socksFetch(url, { socksHost='127.0.0.1', socksPort=1080, method='GET', headers={}, body=null, timeoutMs=120000 }={}) {
  const u = new URL(url);
  if (!['http:','https:'].includes(u.protocol)) throw new Error('only http(s)');
  const port = u.port ? +u.port : (u.protocol==='https:'?443:80);
  const t0 = Date.now();
  const { socket: raw, rest } = await socksConnect({ socksHost, socksPort, targetHost: u.hostname, targetPort: port, timeoutMs });
  let stream = raw;
  if (u.protocol === 'https:') {
    stream = tls.connect({ socket: raw, servername: u.hostname });
    await new Promise((res, rej) => { stream.once('secureConnect', res); stream.once('error', rej); });
  }
  const bodyBuf = body ? (Buffer.isBuffer(body)?body:Buffer.from(body)) : null;
  const lines = [`${method} ${(u.pathname||'/')+u.search} HTTP/1.1`, `Host: ${u.host}`, 'User-Agent: agentmix-universal/0.1.0', 'Accept: */*', 'Connection: close'];
  for (const [k,v] of Object.entries(headers)) { if (/[\r\n]/.test(k+v)) throw new Error('bad header'); lines.push(`${k}: ${v}`); }
  if (bodyBuf) lines.push(`Content-Length: ${bodyBuf.length}`);
  const chunks = rest.length && u.protocol==='http:' ? [rest] : [];
  const rawResp = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { stream.destroy(); reject(new Error('request timeout')); }, timeoutMs);
    stream.on('data', d => chunks.push(d));
    stream.on('end', () => { clearTimeout(timer); resolve(Buffer.concat(chunks)); });
    stream.on('error', e => { clearTimeout(timer); reject(e); });
    stream.write(Buffer.concat([Buffer.from(lines.join('\r\n')+'\r\n\r\n'), bodyBuf ?? Buffer.alloc(0)]));
  });
  const he = rawResp.indexOf('\r\n\r\n');
  if (he < 0) throw new Error('bad HTTP response');
  const head = rawResp.subarray(0, he).toString('latin1').split('\r\n');
  const status = parseInt(head[0].split(' ')[1], 10);
  const hdrs = {};
  for (const l of head.slice(1)) { const i=l.indexOf(':'); if (i>0) hdrs[l.slice(0,i).trim().toLowerCase()]=l.slice(i+1).trim(); }
  let respBody = rawResp.subarray(he+4);
  if ((hdrs['transfer-encoding']||'').includes('chunked')) {
    const out=[]; let off=0;
    for (;;) { const eol=respBody.indexOf('\r\n',off); if(eol<0) break;
      const size=parseInt(respBody.subarray(off,eol).toString('latin1').trim(),16);
      if (!size) break; out.push(respBody.subarray(eol+2, eol+2+size)); off=eol+2+size+2; }
    respBody = Buffer.concat(out);
  } else if (hdrs['content-length']) respBody = respBody.subarray(0, +hdrs['content-length']);
  return { status, headers: hdrs, body: respBody, text: respBody.toString('utf8'), totalMs: Date.now()-t0 };
}
