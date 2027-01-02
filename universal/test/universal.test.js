import { test, before, after } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { AgentMix, listenBridge, proxyEnv } from '../src/index.js';

let target, socks, targetPort, socksPort, bridge, bridgePort, seen = [];
before(async () => {
  target = http.createServer((req,res)=>{ seen.push(req.url); res.end('203.0.113.9'); });
  await new Promise(r=>target.listen(0,'127.0.0.1',r)); targetPort = target.address().port;
  // fake SOCKS5: accept, read target, dial real target port (host ignored, marked)
  socks = net.createServer(c=>{
    let stage=0, buf=Buffer.alloc(0);
    c.on('data', d=>{ buf=Buffer.concat([buf,d]);
      if(stage===0 && buf.length>=3){ c.write(Buffer.from([5,0])); buf=buf.subarray(3); stage=1; }
      if(stage===1 && buf.length>=5){ const len=buf[4]; if(buf.length<5+len+2) return;
        const host=buf.subarray(5,5+len).toString(); seen.push('socks:'+host);
        c.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));
        const up=net.connect(targetPort,'127.0.0.1',()=>{ const rest=buf.subarray(5+len+2); if(rest.length) up.write(rest); c.pipe(up); up.pipe(c); });
        stage=2; }
    });
  });
  await new Promise(r=>socks.listen(0,'127.0.0.1',r)); socksPort = socks.address().port;
  bridge = await listenBridge({ bridgePort:0, socksPort }); bridgePort = bridge.address().port;
});
after(()=>{ target.close(); socks.close(); bridge.close(); });

test('node SDK fetch routed via SOCKS (domain passed, socks5h semantics)', async ()=>{
  const mix = new AgentMix({ socksPort });
  const r = await mix.fetch('http://checkip.example/');
  assert.equal(r.status,200); assert.equal(r.text,'203.0.113.9');
  assert.ok(seen.includes('socks:checkip.example'));
});
test('fail-closed: dead SOCKS throws, never direct', async ()=>{
  const mix = new AgentMix({ socksPort: 1 });
  await assert.rejects(()=>mix.fetch('http://checkip.example/'));
});
test('HTTP bridge absolute-form routed via SOCKS', async ()=>{
  const body = await new Promise((resolve,reject)=>{
    const req=http.request({host:'127.0.0.1',port:bridgePort,path:'http://checkip.example/',headers:{host:'checkip.example'}},res=>{
      let b=''; res.on('data',d=>b+=d); res.on('end',()=>resolve(b)); });
    req.on('error',reject); req.end();
  });
  assert.ok(body.includes('203.0.113.9'));
});
test('HTTP bridge CONNECT routed via SOCKS', async ()=>{
  const out = await new Promise((resolve,reject)=>{
    const c=net.connect(bridgePort,'127.0.0.1',()=>c.write('CONNECT checkip.example:80 HTTP/1.1\r\nHost: checkip.example:80\r\n\r\n'));
    let b=''; c.on('data',d=>{ b+=d; if(b.includes('200 Connection')){ c.write('GET / HTTP/1.1\r\nHost: checkip.example\r\nConnection: close\r\n\r\n'); }
      if(b.includes('203.0.113.9')){ c.destroy(); resolve(b); } });
    c.on('error',reject); setTimeout(()=>reject(new Error('connect timeout: '+b)),5000);
  });
  assert.ok(out.includes('203.0.113.9'));
});
test('bridge fail-closed 502 when SOCKS dead', async ()=>{
  const dead = await listenBridge({ bridgePort:0, socksPort:1 });
  const p = dead.address().port;
  const status = await new Promise(resolve=>{
    http.get({host:'127.0.0.1',port:p,path:'http://checkip.example/'},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
  });
  dead.close(); assert.equal(status,502);
});
test('proxy env + presets honest', ()=>{
  const e=proxyEnv({socksPort:1080,bridgePort:18080});
  assert.equal(e.ALL_PROXY,'socks5h://127.0.0.1:1080');
  assert.equal(e.HTTPS_PROXY,'http://127.0.0.1:18080');
  const mix=new AgentMix({}); assert.equal(mix.preset('hosted').route,'none');
  assert.ok(mix.preset('hermes')); assert.ok(mix.preset('langchain'));
});
test('MCP stdio initialize/tools/list/tools/call env', async ()=>{
  const env={...process.env, AGENTMIX_SOCKS_PORT:String(socksPort)};
  const child=spawn('node',['src/mcp.js'],{cwd:new URL('..',import.meta.url).pathname,env});
  const lines=[]; child.stdout.on('data',d=>lines.push(...d.toString().split('\n').filter(Boolean)));
  const send=o=>child.stdin.write(JSON.stringify(o)+'\n');
  send({jsonrpc:'2.0',id:1,method:'initialize',params:{}});
  send({jsonrpc:'2.0',id:2,method:'tools/list'});
  send({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'agentmix_check_ip',arguments:{url:'http://checkip.example/'}}});
  // check_ip default url is https; our fake target is http -> use fetch tool instead
  send({jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'agentmix_fetch',arguments:{url:'http://checkip.example/'}}});
  send({jsonrpc:'2.0',id:5,method:'tools/call',params:{name:'agentmix_env',arguments:{}}});
  await new Promise(r=>setTimeout(r,1500)); child.kill();
  const msgs=lines.map(l=>JSON.parse(l));
  assert.ok(msgs.find(m=>m.id===1)?.result?.serverInfo);
  assert.ok(msgs.find(m=>m.id===2)?.result?.tools?.length>=5);
  assert.ok(msgs.find(m=>m.id===4)?.result?.content?.[0]?.text?.includes('203.0.113.9'));
  assert.ok(msgs.find(m=>m.id===5)?.result?.content?.[0]?.text?.includes('socks5h'));
});
test('python SDK fetch routed via SOCKS', async ()=>{
  const code=`import sys; sys.path.insert(0,'python'); from agentmix_universal import AgentMix; print(AgentMix(socks_port=${socksPort}).fetch('http://checkip.example/')['text'])`;
  const out=await new Promise((resolve,reject)=>{
    const c=spawn('python3',['-c',code],{cwd:new URL('..',import.meta.url).pathname});
    let b='',e=''; c.stdout.on('data',d=>b+=d); c.stderr.on('data',d=>e+=d);
    c.on('close',code2=>code2===0?resolve(b.trim()):reject(new Error(e)));
  });
  assert.equal(out,'203.0.113.9');
});
