import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createGatewayServer, type GatewayFetch } from '../src/gateway.js';

async function withServer(
  fetchFn: GatewayFetch,
  fn: (base: string) => Promise<void>,
  upstreamApiKey?: string,
): Promise<void> {
  const server = createGatewayServer({
    upstream: 'https://integrate.api.nvidia.com',
    socksHost: '127.0.0.1',
    socksPort: 1080,
    fetchFn,
    upstreamApiKey,
    localToken: 'test-local-token-0123456789abcdef',
    log: () => {},
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('gateway (local LLM gateway through the mixnet)', () => {
  it('healthz answers locally without touching the tunnel', async () => {
    let called = false;
    await withServer(
      async () => {
        called = true;
        throw new Error('must not be called');
      },
      async (base) => {
        const res = await fetch(`${base}/healthz`);
        expect(res.status).toBe(200);
        expect((await res.json()).via).toBe('nym-mixnet');
        expect(called).toBe(false);
      },
    );
  });

  it('forwards method/path/body and injects the upstream key', async () => {
    const seen: Array<{ url: string; method?: string; auth?: string; body?: string }> = [];
    await withServer(
      async (url, _host, _port, opts) => {
        seen.push({
          url,
          method: opts.method,
          auth: opts.headers?.['authorization'],
          body: opts.body?.toString(),
        });
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: Buffer.from('{"choices":[{"message":{"content":"PONG"}}]}'),
          ttfbMs: 10,
          totalMs: 12,
        };
      },
      async (base) => {
        const res = await fetch(`${base}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer test-local-token-0123456789abcdef' },
          body: '{"model":"m","messages":[]}',
        });
        expect(res.status).toBe(200);
        expect(res.headers.get('x-agentmix-via')).toBe('nym-mixnet');
        expect((await res.json()).choices[0].message.content).toBe('PONG');
      },
      'real-upstream-key',
    );
    expect(seen).toEqual([
      {
        url: 'https://integrate.api.nvidia.com/v1/chat/completions',
        method: 'POST',
        auth: 'Bearer real-upstream-key',
        body: '{"model":"m","messages":[]}',
      },
    ]);
  });

  it('tunnel failure is a 502, never a direct fallback', async () => {
    await withServer(
      async () => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:1080');
      },
      async (base) => {
        const res = await fetch(`${base}/v1/models`, { headers: { authorization: 'Bearer test-local-token-0123456789abcdef' } });
        expect(res.status).toBe(502);
        expect((await res.json()).error.message).toContain('ECONNREFUSED');
      },
    );
  });

  it('rejects a non-https upstream', () => {
    expect(() =>
      createGatewayServer({
        upstream: 'http://example.com',
        socksHost: '127.0.0.1',
        socksPort: 1080,
        localToken: 'test-local-token-0123456789abcdef',
        log: () => {},
      }),
    ).toThrow(/must be https/);
  });
});

describe('gateway auth + target (Sun audit High x2)', () => {
  it('401 without local token, upstream never called', async () => {
    let called=false;
    await withServer(async()=>{called=true; throw new Error('no');}, async(base)=>{
      const res=await fetch(`${base}/v1/chat/completions`,{method:'POST',body:'{}'});
      expect(res.status).toBe(401); expect(called).toBe(false);
      const res2=await fetch(`${base}/exit-ip`);
      expect(res2.status).toBe(401);
    });
  });
  it('@evil first segment rejected, Authorization never forwarded', async () => {
    let called=false;
    await withServer(async()=>{called=true; throw new Error('no');}, async(base)=>{
      const res=await fetch(`${base}/@evil.example/v1/chat/completions`,{method:'POST',headers:{authorization:'Bearer test-local-token-0123456789abcdef'},body:'{}'});
      expect(res.status).toBe(400); expect(called).toBe(false);
    }, 'real-upstream-key');
  });
  it('refuses to construct without localToken / with userinfo upstream', () => {
    expect(()=>createGatewayServer({upstream:'https://integrate.api.nvidia.com',socksHost:'127.0.0.1',socksPort:1080,localToken:'',log:()=>{}})).toThrow(/localToken/);
    expect(()=>createGatewayServer({upstream:'https://integrate.api.nvidia.com@evil.example',socksHost:'127.0.0.1',socksPort:1080,localToken:'test-local-token-0123456789abcdef',log:()=>{}})).toThrow(/userinfo/);
  });
  it('refuses weak localToken (<32 or repeated chars)', () => {
    expect(()=>createGatewayServer({upstream:'https://integrate.api.nvidia.com',socksHost:'127.0.0.1',socksPort:1080,localToken:'short-token',log:()=>{}})).toThrow(/strong localToken/);
    expect(()=>createGatewayServer({upstream:'https://integrate.api.nvidia.com',socksHost:'127.0.0.1',socksPort:1080,localToken:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',log:()=>{}})).toThrow(/low-entropy/);
  });
  it('x-api-key local token is never forwarded upstream', async () => {
    let seenHeaders: Record<string,string> = {};
    await withServer(async (_u,_h,_p,opts)=>{ seenHeaders = opts.headers ?? {};
      return { status:200, headers:{'content-type':'application/json'}, body:Buffer.from('{}'), ttfbMs:1, totalMs:1 }; },
    async(base)=>{
      const res=await fetch(`${base}/v1/chat/completions`,{method:'POST',
        headers:{'x-api-key':'test-local-token-0123456789abcdef','content-type':'application/json'},body:'{}'});
      expect(res.status).toBe(200);
      expect(seenHeaders['x-api-key']).toBeUndefined();
      expect(seenHeaders['authorization']).toBe('Bearer real-upstream-key');
    }, 'real-upstream-key');
  });
  it('auth failures are rate-limited (429 after limit)', async () => {
    const server = createGatewayServer({ upstream:'https://integrate.api.nvidia.com', socksHost:'127.0.0.1', socksPort:1080,
      localToken:'test-local-token-0123456789abcdef', rateLimitAuthMax:2, log:()=>{},
      fetchFn: async()=>{ throw new Error('must not be called'); } });
    await new Promise<void>((resolve)=>server.listen(0,'127.0.0.1',resolve));
    try {
      const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      expect((await fetch(`${base}/v1/models`)).status).toBe(401);
      expect((await fetch(`${base}/v1/models`)).status).toBe(401);
      expect((await fetch(`${base}/v1/models`)).status).toBe(429);
    } finally { await new Promise<void>((resolve)=>server.close(()=>resolve())); }
  });
});
