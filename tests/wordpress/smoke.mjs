import assert from 'node:assert/strict';
const base = process.env.OPEN_SEO_BASE || 'http://127.0.0.1:8787';
async function api(method, path, body) {
  const response = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await response.json();
  assert.ok(response.ok, `${path}: ${JSON.stringify(data)}`);
  return data;
}
const serp = await api('POST','/api/research/competitors',{seed:'wordpress seo',mode:'fixture'});
assert.equal(serp.source,'fixture');
const targets = await api('GET','/api/sites');
assert.ok(targets.some(s=>s.key==='a') && targets.some(s=>s.key==='b'));
const results=[];
for (const key of ['a','b']) {
  const post = await api('POST','/api/posts',{title:`WordPress SEO test ${key}`,keyword:'WordPress SEO',meta_description:'WordPress SEO fixture article for repeatable source, approval, and local WordPress scheduling integration checks.',content_html:'<h2>WordPress SEO</h2><p>A local test with a <a href="https://example.org/story">saved source</a>.</p>',site_key:key});
  await api('POST',`/api/posts/${post.id}/sources`,{url:'https://example.org/story',mode:'fixture'});
  await api('POST',`/api/posts/${post.id}/approve`);
  const scheduled_at=new Date(Date.now()+90_000).toISOString();
  const first=await api('POST',`/api/posts/${post.id}/schedule-local`,{scheduled_at});
  const retry=await api('POST',`/api/posts/${post.id}/schedule-local`,{scheduled_at});
  assert.equal(first.id,retry.id);
  assert.equal(first.status,'future');
  assert.ok(first.url.startsWith(`http://127.0.0.1:${key==='a'?'8081':'8082'}/`));
  results.push({ key, articleId:post.id, wpPostId:first.id, url:first.url, status:first.status, scheduled_at });
}
console.log(JSON.stringify({ mode:'two-real-local-wordpress', results },null,2));
