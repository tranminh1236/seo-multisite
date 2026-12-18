import assert from 'node:assert/strict';
const base=process.env.VIDEO_TEST_BASE || 'http://127.0.0.1:8787';
async function get(path){const r=await fetch(base+path);return {status:r.status,body:await r.json()}}
let r=await get('/api/videos/search?keyword=seo&mode=fixture');assert.equal(r.status,200);assert.equal(r.body.source,'fixture');assert.equal(r.body.items.length,2);
r=await get('/api/videos/search?keyword=seo&mode=fixture&platform=youtube');assert.equal(r.body.items.length,1);assert.equal(r.body.items[0].platform,'youtube');
r=await get('/api/videos/search?keyword=seo&mode=fixture&period=7d');assert.equal(r.body.items.length,0);
r=await get('/api/videos/search?keyword=seo&platform=tiktok');assert.equal(r.body.items.length,0);assert.match(r.body.errors[0],/approval/i);
r=await get('/api/videos/search?keyword=seo&platform=youtube');assert.match(r.body.errors[0],/YOUTUBE_API_KEY/);
r=await get('/api/videos/search?keyword=');assert.equal(r.status,400);
const fixture=(await get('/api/videos/search?keyword=seo&mode=fixture')).body.items[0];
const save=await fetch(base+'/api/videos/saved',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(fixture)});assert.equal(save.status,400);
console.log('Video API fixture, filters, source errors, validation and save guard passed');
