import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProxyLines, encryptProxy, decryptProxy, maskedProxy, gatewayUrl } from '../src/server/proxies.ts';
const env={PROXY_ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64')};
test('bulk import parses, deduplicates and masks credentials', () => {
  const lines=parseProxyLines('https://alice:secret@proxy.example:8080\nhttps://alice:secret@proxy.example:8080');
  assert.equal(lines.length,1);
  assert.equal(maskedProxy(lines[0]),'https://proxy.example:8080');
  assert.ok(!maskedProxy(lines[0]).includes('secret'));
});
test('encryption round trips without exposing plaintext', async () => {
  const value='https://alice:secret@proxy.example:8080/';
  const cipher=await encryptProxy(env,value);
  assert.ok(!cipher.includes('secret'));
  assert.equal(await decryptProxy(env,cipher),value);
});
test('private proxies and remote gateways are refused', () => {
  assert.throws(()=>parseProxyLines('http://127.0.0.1:8080'));
  assert.throws(()=>gatewayUrl({PROXY_GATEWAY_URL:'https://evil.example/check'}));
});
