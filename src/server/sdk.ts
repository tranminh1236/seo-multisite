import { Hono } from 'hono';
import { get, run } from './db';
import { publicSites } from './local-sites';
type Env = {Bindings:{SDK_SITE_TOKENS?:string;LOCAL_WP_SITES?:string;ENABLE_LOCAL_PUBLISH?:string}};
export const sdk = new Hono<Env>();
function authorized(c:any, site:string): boolean {
  if (!publicSites(c.env).some(s=>s.key===site)) return false;
  let tokens: Record<string,string> = {};
  try { tokens = JSON.parse(c.env.SDK_SITE_TOKENS || '{}'); } catch { return false; }
  const bearer = c.req.header('authorization') || '';
  const expected = tokens[site];
  return typeof expected === 'string' && expected.length >= 24 && bearer === `Bearer ${expected}`;
}
sdk.get('/posts/:site/:id', async c => {
  const site = c.req.param('site');
  if (!authorized(c,site)) return c.json({error:'Unauthorized for site'},403);
  const row = await get<any>('SELECT p.* FROM posts p JOIN post_targets t ON t.post_id=p.id WHERE p.id=? AND t.site_key=?',[Number(c.req.param('id')),site]);
  return row ? c.json(row) : c.json({error:'Not found'},404);
});
sdk.post('/posts/:site', async c => {
  const site = c.req.param('site');
  if (!authorized(c,site)) return c.json({error:'Unauthorized for site'},403);
  const key = c.req.header('idempotency-key') || '';
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) return c.json({error:'Idempotency-Key required (8–128 safe characters)'},400);
  const body = await c.req.json().catch(()=>null) as any;
  if (!body || typeof body.title !== 'string' || !body.title.trim() || body.title.length > 300 || typeof body.content_html !== 'string' || body.content_html.length > 500000 || (body.keyword != null && typeof body.keyword !== 'string') || (body.meta_description != null && typeof body.meta_description !== 'string')) return c.json({error:'Invalid article'},400);
  const content = {title:body.title.trim(),keyword:body.keyword||'',meta_description:body.meta_description||'',content_html:body.content_html};
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(content))))].map(x=>x.toString(16).padStart(2,'0')).join('');
  const existing = await get<any>('SELECT * FROM sdk_requests WHERE site_key=? AND request_key=?',[site,key]);
  if (existing) return existing.content_hash === hash ? c.json(await get('SELECT * FROM posts WHERE id=?',[existing.post_id])) : c.json({error:'Idempotency key reused with different article'},409);
  const result = await run("INSERT INTO posts (title,keyword,meta_description,content_html,status) VALUES (?,?,?,?,'draft')",Object.values(content));
  const id = Number(result.lastInsertRowid);
  await run('INSERT INTO post_targets (post_id,site_key) VALUES (?,?)',[id,site]);
  try { await run('INSERT INTO sdk_requests (site_key,request_key,content_hash,post_id) VALUES (?,?,?,?)',[site,key,hash,id]); }
  catch {
    await run('DELETE FROM posts WHERE id=?',[id]);
    const winner = await get<any>('SELECT * FROM sdk_requests WHERE site_key=? AND request_key=?',[site,key]);
    return winner?.content_hash === hash ? c.json(await get('SELECT * FROM posts WHERE id=?',[winner.post_id])) : c.json({error:'Idempotency key reused with different article'},409);
  }
  return c.json(await get('SELECT * FROM posts WHERE id=?',[id]),201);
});
