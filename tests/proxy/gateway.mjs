import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns/promises';

export function publicAddress(ip) {
  if (net.isIP(ip) === 4) {
    const n = ip.split('.').map(Number);
    return !(n[0] === 0 || n[0] === 10 || n[0] === 127 || n[0] >= 224 ||
      n[0] === 169 && n[1] === 254 || n[0] === 172 && n[1] >= 16 && n[1] <= 31 ||
      n[0] === 192 && n[1] === 168 || n[0] === 100 && n[1] >= 64 && n[1] <= 127 ||
      n[0] === 198 && n[1] >= 18 && n[1] <= 19 || n[0] === 192 && n[1] === 0 ||
      n[0] === 192 && n[1] === 2 || n[0] === 198 && n[1] === 51 && n[2] === 100 ||
      n[0] === 203 && n[1] === 0 && n[2] === 113);
  }
  if (net.isIP(ip) === 6) return /^2[0-9a-f]{3}:/i.test(ip) && !/^2001:db8:/i.test(ip);
  return false;
}
export async function resolvePublic(host, lookup = dns.lookup) {
  if (net.isIP(host)) throw Error('IP literals are forbidden');
  const records = await lookup(host, { all: true, verbatim: true });
  if (!records.length || records.some(r => !publicAddress(r.address))) throw Error('Private or reserved destination address');
  return records[0].address;
}
function readConnect(socket, request) {
  return new Promise((resolve, reject) => {
    let data = Buffer.alloc(0);
    const fail = e => { socket.destroy(); reject(e); };
    socket.setTimeout(8000, () => fail(Error('Proxy timeout')));
    socket.on('error', fail);
    socket.on('data', function onData(chunk) {
      data = Buffer.concat([data, chunk]);
      if (data.length > 8192) return fail(Error('Proxy response too large'));
      const end = data.indexOf('\r\n\r\n');
      if (end < 0) return;
      socket.off('data', onData);
      if (!/^HTTP\/1\.[01] 200\b/.test(data.toString('latin1', 0, end))) return fail(Error('Proxy CONNECT rejected'));
      if (data.length > end + 4) socket.unshift(data.subarray(end + 4));
      resolve(socket);
    });
    socket.write(request);
  });
}
export async function throughProxy(proxyRaw, targetRaw, options = {}) {
  const target = new URL(targetRaw), proxy = new URL(proxyRaw);
  if (target.protocol !== 'https:' || target.port || target.username || target.password || target.hash) throw Error('HTTPS target only');
  if (proxy.protocol !== 'http:' && proxy.protocol !== 'https:') throw Error('HTTP(S) proxy only');
  const allow = (options.allowedHosts || '').split(',').map(s => s.trim().toLowerCase());
  if (!allow.includes(target.hostname.toLowerCase())) throw Error('Destination host is not allowed');
  const pinned = await resolvePublic(target.hostname, options.lookup || dns.lookup);
  const proxyHost = options.testProxyMap?.[proxy.hostname] || proxy.hostname;
  if (!options.testProxyMap?.[proxy.hostname]) await resolvePublic(proxy.hostname, options.lookup || dns.lookup);
  const socket = proxy.protocol === 'https:'
    ? tls.connect({ host: proxyHost, port: Number(proxy.port || 443), servername: proxy.hostname, rejectUnauthorized: true })
    : net.connect({ host: proxyHost, port: Number(proxy.port || 80) });
  const authorization = proxy.username ? `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}\r\n` : '';
  const tunnel = await readConnect(socket, `CONNECT ${pinned}:443 HTTP/1.1\r\nHost: ${pinned}:443\r\n${authorization}Connection: close\r\n\r\n`);
  const secure = tls.connect({ socket: tunnel, servername: target.hostname, rejectUnauthorized: true, ca: options.testCa });
  await new Promise((resolve, reject) => { secure.once('secureConnect', resolve); secure.once('error', reject); });
  return await new Promise((resolve, reject) => {
    const agent = new https.Agent({ keepAlive: false });
    agent.createConnection = () => secure;
    const request = https.request(target, { agent, method: 'GET', headers: { 'User-Agent': 'OpenSEO-Research/1.0', 'Accept-Encoding': 'identity' } }, response => {
      let bytes = 0, chunks = [];
      response.on('data', chunk => { bytes += chunk.length; if (bytes > 150000) { request.destroy(Error('Source too large')); return; } chunks.push(chunk); });
      response.on('end', () => resolve({ status: response.statusCode, headers: { 'content-type': response.headers['content-type'] || '', location: response.headers.location || '' }, body: Buffer.concat(chunks) }));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end();
  });
}
export function gatewayServer(options = {}) {
  const token = options.token || process.env.PROXY_GATEWAY_TOKEN;
  if (!token) throw Error('Gateway token required');
  return http.createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/fetch' || request.headers.authorization !== `Bearer ${token}`) { response.writeHead(403); response.end(); return; }
    try {
      let raw = '';
      for await (const chunk of request) { raw += chunk; if (raw.length > 5000) throw Error('Request too large'); }
      const { proxy, target } = JSON.parse(raw);
      const result = await throughProxy(proxy, target, options);
      response.writeHead(result.status, result.headers);
      response.end(result.body);
    } catch (error) {
      response.writeHead(502, { 'x-gateway-error': '1', 'content-type': 'text/plain' });
      response.end(error instanceof Error ? error.message : 'Gateway error');
    }
  });
}
if (process.argv[1] === new URL(import.meta.url).pathname) {
  const port = Number(process.env.PROXY_GATEWAY_PORT || 8999);
  gatewayServer({ allowedHosts: process.env.CRAWL_ALLOWED_HOSTS }).listen(port, '127.0.0.1', () => console.log(`Local proxy gateway on 127.0.0.1:${port}`));
}
