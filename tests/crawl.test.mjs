import test from 'node:test';
import assert from 'node:assert/strict';
import { crawlSource, safeUrl, extract } from '../src/server/crawl.ts';

const url = 'https://example.org/story';
const env = { CRAWL_FIXTURE: JSON.stringify({ [url]: { title: 'Example story', html: '<nav>skip</nav><h1>Example</h1><p>This is a sufficiently long article about WordPress SEO, with original facts.</p>' } }), CRAWL_ALLOWED_HOSTS: 'example.org' };
test('offline fixture extracts readable text', async () => {
  const result = await crawlSource(env, url, 'fixture');
  assert.equal(result.mode, 'fixture');
  assert.match(result.excerpt, /WordPress SEO/);
  assert.doesNotMatch(result.excerpt, /skip/);
});
test('rejects local, credentials, non HTTPS and unlisted hosts', () => {
  for (const value of ['http://example.org/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://u:p@example.org/x', 'https://other.org/x']) {
    assert.throws(() => safeUrl(value, env, 'live'));
  }
});
test('live redirect is rejected without following it', async () => {
  const calls=[];
  const fetcher=async (input, init) => { calls.push({ input, redirect:init.redirect }); return calls.length === 1 ? new Response('', { status: 404 }) : new Response('', { status: 302, headers: { location: 'http://localhost/secret' } }); };
  await assert.rejects(crawlSource(env, url, 'live', fetcher), /Redirect blocked/);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(c => c.redirect === 'manual'));
});
test('robots deny and large response fail closed', async () => {
  await assert.rejects(crawlSource(env, url, 'live', async () => new Response('User-agent: *\nDisallow: /', {status:200})), /disallows/);
  await assert.rejects(crawlSource(env, url, 'live', async (input) => input.endsWith('robots.txt') ? new Response('',{status:404}) : new Response('<p>'+ 'x'.repeat(160000)+'</p>',{headers:{'content-type':'text/html'}})), /too large/);
});

test('robots path rules respect longest allow and deny', async () => {
  const { robotsPolicy } = await import('../src/server/crawl.ts');
  const rules='User-agent: *\nDisallow: /private\nAllow: /private/public';
  assert.equal(robotsPolicy(rules,'/private/secret').allowed,false);
  assert.equal(robotsPolicy(rules,'/private/public/article').allowed,true);
});
