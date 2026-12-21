import { Hono } from 'hono';
import { get, query, run } from './db';
import { publicSites } from './local-sites';

type Env = { Bindings: { LOCAL_WP_SITES?: string; ENABLE_LOCAL_PUBLISH?: string } };
export const backlinks = new Hono<Env>();
const rows = () => query<any>('SELECT * FROM backlinks ORDER BY id DESC');
function canonical(raw: unknown, siteUrl: string): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    const site = new URL(siteUrl);
    if (url.origin !== site.origin || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) return null;
    return url.href;
  } catch { return null; }
}
function validate(body: any, env: Env['Bindings']) {
  const sites = publicSites(env);
  const source = sites.find(s => s.key === body.source_site);
  const target = sites.find(s => s.key === body.target_site);
  if (!source || !target || source.key === target.key) return null;
  const sourceUrl = canonical(body.source_url, source.url);
  const targetUrl = canonical(body.target_url, target.url);
  const anchor = typeof body.anchor === 'string' ? body.anchor.trim() : '';
  if (!sourceUrl || !targetUrl || !anchor || anchor.length > 200) return null;
  return { source_site: source.key, source_url: sourceUrl, target_site: target.key, target_url: targetUrl, anchor };
}
backlinks.get('/', async c => c.json(await rows()));
backlinks.post('/', async c => {
  const value = validate(await c.req.json().catch(() => ({})), c.env);
  if (!value) return c.json({error:'Use two registered sites, valid URLs on those sites, and an anchor of 1–200 characters'},400);
  try {
    const result = await run('INSERT INTO backlinks (source_site,source_url,target_site,target_url,anchor) VALUES (?,?,?,?,?)',Object.values(value));
    return c.json(await get('SELECT * FROM backlinks WHERE id=?',[result.lastInsertRowid]),201);
  } catch { return c.json({error:'Backlink already exists'},409); }
});
backlinks.put('/:id', async c => {
  const id = Number(c.req.param('id'));
  if (!Number.isSafeInteger(id) || !await get('SELECT id FROM backlinks WHERE id=?',[id])) return c.json({error:'Not found'},404);
  const value = validate(await c.req.json().catch(() => ({})), c.env);
  if (!value) return c.json({error:'Invalid backlink'},400);
  try {
    await run("UPDATE backlinks SET source_site=?,source_url=?,target_site=?,target_url=?,anchor=?,status='planned',checked_at=NULL,last_error=NULL,updated_at=datetime('now') WHERE id=?",[...Object.values(value),id]);
    return c.json(await get('SELECT * FROM backlinks WHERE id=?',[id]));
  } catch { return c.json({error:'Backlink already exists'},409); }
});
backlinks.delete('/:id', async c => {
  const result = await run('DELETE FROM backlinks WHERE id=?',[Number(c.req.param('id'))]);
  return c.json({ok:!!result.changes});
});
backlinks.post('/:id/check', async c => {
  const row = await get<any>('SELECT * FROM backlinks WHERE id=?',[Number(c.req.param('id'))]);
  if (!row) return c.json({error:'Not found'},404);
  const value = validate(row,c.env);
  if (!value) return c.json({error:'Site registration changed'},409);
  let status = 'missing', error: string | null = null;
  try {
    const response = await fetch(value.source_url,{redirect:'manual',signal:AbortSignal.timeout(5000),headers:{Accept:'text/html'}});
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw new Error(`Source returned ${response.status} or non-HTML`);
    if (Number(response.headers.get('content-length') || 0) > 1_000_000) throw new Error('Source page too large');
    const html = await response.arrayBuffer();
    if (html.byteLength > 1_000_000) throw new Error('Source page too large');
    // HTMLRewriter parses actual elements: comments and script text cannot
    // impersonate anchors. Resolve hrefs against the fetched page, never fetch them.
    let found = false;
    const Rewriter = (globalThis as any).HTMLRewriter;
    await new Rewriter().on('a[href]', {element(element: {getAttribute(name:string):string|null}) {
      const href = element.getAttribute('href');
      if (!href) return;
      try { if (new URL(href,value.source_url).href === value.target_url) found = true; }
      catch { /* malformed href is not a link to the target */ }
    }}).transform(new Response(html,{headers:{'content-type':'text/html'}})).arrayBuffer();
    status = found ? 'verified' : 'missing';
  } catch(e) { status = 'error'; error = e instanceof Error ? e.message : 'Check failed'; }
  await run("UPDATE backlinks SET status=?,last_error=?,checked_at=datetime('now'),updated_at=datetime('now') WHERE id=?",[status,error,row.id]);
  return c.json(await get('SELECT * FROM backlinks WHERE id=?',[row.id]));
});
