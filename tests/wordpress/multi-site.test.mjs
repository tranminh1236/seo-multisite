/** End-to-end local fixture: one article, two independent targets, one outage. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const base=process.env.OPEN_SEO_BASE || 'http://127.0.0.1:8787';
const call=async(method,path,body)=>{const response=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await response.json();assert.ok(response.ok,`${path}: ${JSON.stringify(data)}`);return data};
const post=await call('POST','/api/posts',{title:'WordPress SEO shared article fixture',keyword:'WordPress SEO',meta_description:'WordPress SEO shared article fixture for independent scheduling, retry, source attribution and local site status verification.',content_html:'<h2>WordPress SEO</h2><p>Shared local fixture with <a href="https://example.org/story">saved source</a>.</p>',site_keys:['a','b']});
assert.deepEqual(post.site_keys,['a','b']);
await call('POST',`/api/posts/${post.id}/sources`,{url:'https://example.org/story',mode:'fixture'});
await call('POST',`/api/posts/${post.id}/approve`);
const at=new Date(Date.now()+70_000).toISOString();
execFileSync('docker',['container','stop','haddock-wp-b'],{stdio:'ignore'});
const first=await call('POST',`/api/posts/${post.id}/schedule-local`,{scheduled_at:at});
assert.equal(first.results.find(r=>r.site_key==='a').ok,true);
assert.equal(first.results.find(r=>r.site_key==='b').ok,false);
const aId=first.results.find(r=>r.site_key==='a').id;
execFileSync('docker',['container','start','haddock-wp-b'],{stdio:'ignore'});
const retry=await call('POST',`/api/posts/${post.id}/schedule-local`,{scheduled_at:at});
assert.equal(retry.results.find(r=>r.site_key==='a').id,aId);
assert.equal(retry.results.find(r=>r.site_key==='b').ok,true);
const bId=retry.results.find(r=>r.site_key==='b').id;
const count=(site,key)=>Number(execFileSync('docker',['exec','-w','/var/www/html',`haddock-wp-${site}`,'php','/tmp/wp-cli.phar','post','list','--post_type=post','--post_status=any',`--meta_key=_open_seo_external_key`,`--meta_value=open-seo:${key}:${post.id}`,'--format=count','--allow-root'],{encoding:'utf8'}).trim());
assert.equal(count('a','a'),1);assert.equal(count('b','b'),1);
let states;
while (Date.now()<Date.parse(at)+30_000) {
  await Promise.all([fetch('http://127.0.0.1:8081/'),fetch('http://127.0.0.1:8082/')]);
  states=(await call('POST',`/api/posts/${post.id}/refresh-wp-status`)).results;
  if(states.every(r=>r.status==='published'))break;
  await new Promise(resolve=>setTimeout(resolve,2000));
}
assert.ok(states.every(r=>r.status==='published'),JSON.stringify(states));
assert.ok(states.find(r=>r.site_key==='a').url.startsWith('http://127.0.0.1:8081/'));
assert.ok(states.find(r=>r.site_key==='b').url.startsWith('http://127.0.0.1:8082/'));
assert.equal(count('a','a'),1);assert.equal(count('b','b'),1);
console.log(JSON.stringify({mode:'two-real-local-wordpress-single-article',articleId:post.id,scheduledAt:at,first:first.results,retry:retry.results,final:states},null,2));
