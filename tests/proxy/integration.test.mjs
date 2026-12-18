import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { gatewayServer, resolvePublic } from './gateway.mjs';
import { proxyRequest } from '../../src/server/proxy-transport.ts';
import { encryptProxy } from '../../src/server/proxies.ts';
import { crawlSource } from '../../src/server/crawl.ts';

const listen = server => new Promise(resolve => server.listen(0,'127.0.0.1',()=>resolve(server.address().port)));
const close = server => new Promise(resolve => server.close(resolve));
test('two controlled proxies rotate, cool failed proxy, block unsafe targets and hide credentials', async () => {
  const dir=mkdtempSync(join(tmpdir(),'haddock-proxy-'));
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(dir,'key.pem'),'-out',join(dir,'cert.pem'),'-days','1','-subj','/CN=example.org','-addext','subjectAltName=DNS:example.org'],{stdio:'ignore'});
  const key=readFileSync(join(dir,'key.pem')), cert=readFileSync(join(dir,'cert.pem'));
  const destinations=[];
  const origin=tls.createServer({key,cert}, socket=>{socket.once('data',data=>{const path=data.toString().split(' ')[1];destinations.push(path);const body=path==='/robots.txt'?'User-agent: *\nAllow: /':'<title>Source</title><p>Controlled proxy test source text that is long enough to be ingested.</p>';socket.end(`HTTP/1.1 ${path==='/redirect'?'302 Found':'200 OK'}\r\n${path==='/redirect'?'Location: http://127.0.0.1/private\r\n':''}Content-Type: ${path==='/robots.txt'?'text/plain':'text/html'}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)})});
  const originPort=await listen(origin);
  const calls={a:0,b:0};
  const makeProxy=(name,fail=false)=>net.createServer(socket=>{let request='';socket.on('data',function onData(chunk){request+=chunk.toString();if(!request.includes('\r\n\r\n'))return;socket.off('data',onData);calls[name]++;if(fail){socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');return;}const upstream=net.connect(originPort,'127.0.0.1',()=>{socket.write('HTTP/1.1 200 Connection established\r\n\r\n');socket.pipe(upstream);upstream.pipe(socket)});});});
  const a=makeProxy('a',true), b=makeProxy('b');const aPort=await listen(a),bPort=await listen(b);
  const gateway=gatewayServer({token:'test-token',allowedHosts:'example.org',lookup:async()=>[{address:'93.184.215.14'}],testProxyMap:{'p1.test':'127.0.0.1','p2.test':'127.0.0.1'},testCa:cert});
  const gwPort=await listen(gateway);
  const allSockets=new Set();
  for(const server of [gateway,a,b,origin]) server.on("connection",socket=>{allSockets.add(socket);socket.on("close",()=>allSockets.delete(socket))});
  const env={PROXY_ENCRYPTION_KEY:Buffer.alloc(32,5).toString('base64'),PROXY_GATEWAY_URL:`http://127.0.0.1:${gwPort}/fetch`,PROXY_GATEWAY_TOKEN:'test-token'};
  const rows=[{id:1,encrypted_url:await encryptProxy(env,`http://user:secret@p1.test:${aPort}/`),masked_url:`http://p1.test:${aPort}`},{id:2,encrypted_url:await encryptProxy(env,`http://user:secret@p2.test:${bPort}/`),masked_url:`http://p2.test:${bPort}`}];
  let cursor=0;const failed=new Set();const store={eligible:async()=>rows.filter(r=>!failed.has(r.id)),cursor:async()=>cursor,used:async id=>{cursor=id},failed:async id=>{failed.add(id)}};
  try {
    const first=await proxyRequest(env,'https://example.org/robots.txt',store);
    assert.equal(first.status,200);assert.match(await first.text(),/Allow/);
    assert.equal(calls.a,1);assert.equal(calls.b,1);assert.ok(failed.has(1));
    const second=await proxyRequest(env,'https://example.org/story',store);
    assert.equal(second.status,200);assert.match(await second.text(),/Controlled proxy/);assert.equal(calls.a,1);assert.equal(calls.b,2);
    await assert.rejects(crawlSource({CRAWL_ALLOWED_HOSTS:'example.org'},'https://example.org/redirect','live',target=>proxyRequest(env,String(target),store)),/Redirect blocked/);
    const forbidden=await fetch(env.PROXY_GATEWAY_URL,{method:'POST',headers:{authorization:'Bearer test-token'},body:JSON.stringify({proxy:`http://p2.test:${bPort}`,target:'https://127.0.0.1/private'})});
    assert.equal(forbidden.status,502);assert.equal(forbidden.headers.get('x-gateway-error'),'1');
    assert.equal(await fetch(env.PROXY_GATEWAY_URL,{method:'POST',body:'{}'}).then(r=>r.status),403);
    assert.deepEqual(destinations,['/robots.txt','/story','/robots.txt','/redirect']);
    assert.ok(!JSON.stringify({rows:rows.map(({encrypted_url,...rest})=>rest)}).includes('secret'));
    await assert.rejects(resolvePublic('example.org',async()=>[{address:'127.0.0.1'}]),/Private/);
  } finally { for(const socket of allSockets) socket.destroy(); await Promise.all([close(gateway),close(a),close(b),close(origin)]); }
});
