import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const base=process.env.OPEN_SEO_BASE || 'http://127.0.0.1:8787';
const call=async(method,path,body)=>{const r=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()}};
async function create(label){const p=await call('POST','/api/posts',{title:`WordPress SEO ${label}`,keyword:'WordPress SEO',meta_description:'WordPress SEO local fixture for concurrent scheduling and edit or delete operation safety tests.',content_html:'<h2>WordPress SEO</h2><p>Original <a href="https://example.org/story">source</a>.</p>',site_keys:['a']});assert.equal(p.status,201);const id=p.data.id;assert.equal((await call('POST',`/api/posts/${id}/sources`,{url:'https://example.org/story',mode:'fixture'})).status,201);assert.equal((await call('POST',`/api/posts/${id}/approve`)).status,200);return id}
const at=new Date(Date.now()+90_000).toISOString();
const editId=await create('edit race');
const [schedule,edit]=await Promise.all([call('POST',`/api/posts/${editId}/schedule-local`,{site_keys:['a'],scheduled_at:at}),call('PUT',`/api/posts/${editId}`,{content_html:'<h2>WordPress SEO</h2><p>Revised <a href="https://example.org/story">source</a>.</p>'})]);
assert.ok([200,409].includes(schedule.status));assert.ok([200,409].includes(edit.status));
if(edit.status===409)assert.equal((await call('PUT',`/api/posts/${editId}`,{content_html:'<h2>WordPress SEO</h2><p>Revised <a href="https://example.org/story">source</a>.</p>'})).status,200);
const current=(await call('GET',`/api/posts/${editId}`)).data;assert.match(current.content_html,/Revised/);assert.ok(current.targets.every(t=>t.delivery_state!=='scheduled'));
const wpId=current.targets[0].wp_post_id;if(wpId){const state=execFileSync('docker',['exec','-w','/var/www/html','haddock-wp-a','php','/tmp/wp-cli.phar','post','get',String(wpId),'--field=post_status','--allow-root'],{encoding:'utf8'}).trim();assert.equal(state,'draft')}
assert.equal((await call('DELETE',`/api/posts/${editId}`)).status,200);
const deleteId=await create('delete race');
const [schedule2,deleted]=await Promise.all([call('POST',`/api/posts/${deleteId}/schedule-local`,{site_keys:['a'],scheduled_at:at}),call('DELETE',`/api/posts/${deleteId}`)]);
assert.ok([200,404,409].includes(schedule2.status));assert.ok([200,409].includes(deleted.status));
if(deleted.status===409)assert.equal((await call('DELETE',`/api/posts/${deleteId}`)).status,200);
assert.equal((await call('GET',`/api/posts/${deleteId}`)).status,404);
console.log(JSON.stringify({editRace:{schedule:schedule.status,edit:edit.status,wpState:wpId?'draft':'none'},deleteRace:{schedule:schedule2.status,delete:deleted.status},final:'no future WordPress post'}));
