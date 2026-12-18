import { Hono } from "hono";
import { sdk } from "./sdk";
import { backlinks } from "./backlinks";
import { videos } from "./videos";
import type { CredentialBinding } from "@clawnify/connections";
import { initDB, query, get, run } from "./db";
import { cancelDelivery, verifyDelivery } from "./queue";
import { generateArticle, generateIdeas, type PlanContext } from "./ai";
import { publicSites, upsertLocalPost, scheduleLocalPost, localPostStatus, cancelLocalSchedule, lookupLocalSchedule } from "./local-sites";
import { crawlSource, safeUrl } from "./crawl";
import { parseProxyLines, encryptProxy, maskedProxy, gatewayUrl, decryptProxy } from "./proxies";
import { auditSeo } from "./seo";
import { proxyRequest, type ProxyStore } from "./proxy-transport";
import { researchConnected, discoverKeywords, researchCompetitors } from "./research";
import { refreshRankings } from "./measure";
import { suggestImprovements } from "./optimize";

type Env = {
  Bindings: {
    DB: unknown;
    // Credentials broker binding + org id — injected by the builder in
    // production. Powers Research's live search-data pull (SerpAPI) via
    // @clawnify/connections. Absent in local dev → Research falls back to AI.
    CREDENTIALS?: CredentialBinding;
    CLAWNIFY_ORG_ID?: string;
    // Managed-service token (injected by the builder) — authorizes the queue
    // service that fires scheduled articles.
    CLAWNIFY_TOKEN?: string;
    // Produce: OpenRouter key (injected via clawnify.json env), optional model.
    OPENROUTER_API_KEY?: string;
    SEO_MODEL?: string;
    // Publish: self-hosted WordPress creds, injected from the localOnly
    // `wordpress` connection's credentialEnv mapping. See wordpress.ts.
    WORDPRESS_SITE_URL?: string;
    WORDPRESS_USERNAME?: string;
    WORDPRESS_PASSWORD?: string;
    SDK_SITE_TOKENS?: string;
    LOCAL_WP_SITES?: string;
    ENABLE_LOCAL_PUBLISH?: string;
    CRAWL_ALLOWED_HOSTS?: string;
    CRAWL_FIXTURE?: string;
    SERP_FIXTURE?: string;
    PROXY_ENCRYPTION_KEY?: string;
    PROXY_GATEWAY_URL?: string;
    PROXY_GATEWAY_TOKEN?: string;
    YOUTUBE_API_KEY?: string;
    VIDEO_YOUTUBE_API_BASE?: string;
  };
};

// Publish one article to WordPress and record the outcome on its row. Shared by
// the manual "publish now" endpoint and the scheduled /internal/publish
// delivery.
async function fingerprint(post: { title: string; content_html: string; meta_description: string; keyword?: string }): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([post.title, post.content_html, post.meta_description, post.keyword || ""]));
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(b => b.toString(16).padStart(2, "0")).join("");
}

type Target = { post_id: number; site_key: string; approved_at: string | null; content_fingerprint: string; wp_post_id: number | null; published_url: string | null; delivery_state: string; scheduled_at: string | null; last_error: string | null };
async function targets(id: number): Promise<Target[]> { return query<Target>("SELECT * FROM post_targets WHERE post_id=? ORDER BY site_key", [id]); }
async function postWithTargets(id: number) {
  const post = await get<any>("SELECT * FROM posts WHERE id=?", [id]);
  if (!post) return null;
  const rows = await targets(id);
  return { ...post, site_key: rows[0]?.site_key || null, site_keys: rows.map(t=>t.site_key), targets: rows };
}
async function summarizePost(id: number): Promise<void> {
  const rows = await targets(id);
  const statuses = rows.map(t=>t.delivery_state);
  const status = statuses.some(s=>["failed","cancel_failed","schedule_failed"].includes(s)) ? "failed" : statuses.every(s=>s==="published") && rows.length ? "published" : statuses.includes("scheduled") ? "scheduled" : statuses.includes("staged") ? "staged" : statuses.every(s=>s==="approved") && rows.length ? "approved" : "draft";
  await run("UPDATE posts SET status=?, updated_at=datetime('now') WHERE id=?", [status,id]);
}
async function publishPost(env: Env["Bindings"], id: number): Promise<{ results: Array<{site_key:string;ok:boolean;url?:string;error?:string}> } | null> {
  const post = await get<any>("SELECT * FROM posts WHERE id=?", [id]);
  if (!post) return null;
  const rows = await targets(id);
  const results = [];
  for (const target of rows) {
    if (["cancel_failed","schedule_failed"].includes(target.delivery_state) || !target.approved_at || target.content_fingerprint !== await fingerprint(post)) { results.push({site_key:target.site_key,ok:false,error:"Current revision needs approval or schedule recovery"}); continue; }
    if (["staged","scheduled","published"].includes(target.delivery_state)) { results.push({site_key:target.site_key,ok:true,url:target.published_url || undefined}); continue; }
    try {
      const result = await upsertLocalPost(env,target.site_key,{...post,wp_post_id:target.wp_post_id});
      await run("UPDATE post_targets SET wp_post_id=?,published_url=?,delivery_state='staged',last_error=NULL,updated_at=datetime('now') WHERE post_id=? AND site_key=?",[result.id,result.url,id,target.site_key]);
      results.push({site_key:target.site_key,ok:true,url:result.url});
    } catch(e) {
      const error = e instanceof Error ? e.message : "WordPress failed";
      await run("UPDATE post_targets SET delivery_state='failed',last_error=?,updated_at=datetime('now') WHERE post_id=? AND site_key=?",[error,id,target.site_key]);
      results.push({site_key:target.site_key,ok:false,error});
    }
  }
  await summarizePost(id);
  return { results };
}

async function withPostLock(id: number, action: () => Promise<Response>): Promise<Response> {
  const owner = crypto.randomUUID();
  await run("INSERT INTO post_operation_locks (post_id,owner,expires_at) VALUES (?, ?, datetime('now', '+2 minutes')) ON CONFLICT(post_id) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at WHERE expires_at < datetime('now')",[id,owner]);
  const held = await get<{owner:string}>("SELECT owner FROM post_operation_locks WHERE post_id=?",[id]);
  if (held?.owner !== owner) return Response.json({error:"Article operation in progress; retry shortly"},{status:409});
  try { return await action(); }
  finally { await run("DELETE FROM post_operation_locks WHERE post_id=? AND owner=?",[id,owner]); }
}

async function cancelFutureTargets(env: Env["Bindings"], id: number): Promise<Array<{site_key:string;status:string;error?:string}>> {
  const results = [];
  for (const target of await targets(id)) {
    if (!["scheduled","cancel_failed","schedule_failed"].includes(target.delivery_state)) continue;
    try {
      const result = await cancelLocalSchedule(env,target.site_key,`open-seo:${target.site_key}:${id}`);
      if (result.status === "draft" && target.wp_post_id) {
        const verified = await localPostStatus(env,target.site_key,target.wp_post_id);
        if (verified.status !== "draft") throw new Error(`Cancellation verification returned ${verified.status}`);
      }
      if (result.status === "draft" || result.status === "missing") {
        await run("UPDATE post_targets SET delivery_state='draft',approved_at=NULL,scheduled_at=NULL,last_error=NULL,updated_at=datetime('now') WHERE post_id=? AND site_key=?",[id,target.site_key]);
        results.push({site_key:target.site_key,status:"cancelled"});
      } else {
        await run("UPDATE post_targets SET delivery_state='published',last_error='Already published before cancellation',updated_at=datetime('now') WHERE post_id=? AND site_key=?",[id,target.site_key]);
        results.push({site_key:target.site_key,status:"published",error:"Already published before cancellation"});
      }
    } catch(e) {
      const error = e instanceof Error ? e.message : "Cancellation failed";
      await run("UPDATE post_targets SET delivery_state='cancel_failed',last_error=?,updated_at=datetime('now') WHERE post_id=? AND site_key=?",[error,id,target.site_key]);
      results.push({site_key:target.site_key,status:"cancel_failed",error});
    }
  }
  await summarizePost(id);
  return results;
}

async function planContext(planId: number | null | undefined): Promise<PlanContext | null> {
  if (!planId) return null;
  const p = await get<any>("SELECT * FROM content_plans WHERE id = ?", [planId]);
  if (!p) return null;
  return { name: p.name, keyword: p.keyword, audience: p.audience, notes: p.notes };
}

const app = new Hono<Env>();

app.use("*", async (c, next) => {
  initDB(c.env);
  await next();
});

app.route("/api/backlinks", backlinks);
app.route("/api/videos", videos);
app.route("/api/sdk", sdk);

// ── Status ──

app.get("/api/status", async (c) =>
  c.json({
    wordpress_connected: publicSites(c.env).length > 0,
    local_sites: publicSites(c.env),
    ai: !!c.env.OPENROUTER_API_KEY,
    research_live: await researchConnected(c.env),
  }),
);

// Local fixture targets are declared in secrets, never supplied as arbitrary URLs.
app.get("/api/sites", (c) => c.json(publicSites(c.env)));
app.get("/api/posts/:id/seo", async (c) => {
  const id = Number(c.req.param("id"));
  const post = await get<any>("SELECT * FROM posts WHERE id = ?", [id]);
  if (!post) return c.json({ error: "Article not found" }, 404);
  const sources = await query<{url:string}>("SELECT url FROM article_sources WHERE post_id = ?", [id]);
  const target = await get<any>("SELECT site_key FROM post_targets WHERE post_id = ? ORDER BY site_key LIMIT 1", [id]);
  const siteUrl = publicSites(c.env).find(s=>s.key===target?.site_key)?.url;
  return c.json({ issues: auditSeo(post, sources.map(s=>s.url), siteUrl), method: "local heuristic, not Rank Math plugin" });
});
app.post("/api/posts/:id/approve", async (c) => {
  const id = Number(c.req.param("id"));
  return withPostLock(id, async () => {
  const post = await get<any>("SELECT * FROM posts WHERE id = ?", [id]);
  if (!post) return c.json({ error: "Article not found" }, 404);
  const selected = await targets(id);
  if (selected.some(t=>["scheduled","cancel_failed","schedule_failed","published"].includes(t.delivery_state))) return c.json({error:"Cancel a scheduled target before reapproving"},409);
  if (!selected.length) return c.json({ error: "Select a local site first" }, 400);
  if (!post.title?.trim() || !post.content_html?.trim()) return c.json({ error: "Title and content required" }, 400);
  const sources = await query<{url:string}>("SELECT url FROM article_sources WHERE post_id = ?", [id]);
  const issues = auditSeo(post, sources.map(s=>s.url));
  if (issues.some(issue=>issue.severity==="error")) return c.json({ error: issues.filter(i=>i.severity==="error").map(i=>i.message).join("; ") }, 400);
  const hash = await fingerprint(post);
  await run("UPDATE post_targets SET approved_at = datetime('now'), content_fingerprint = ?, delivery_state = 'approved', updated_at = datetime('now') WHERE post_id = ?", [hash, id]);
  await run("UPDATE posts SET status = 'approved' WHERE id = ?", [id]);
  return c.json({ ok: true });
  });
});

app.post("/api/posts/:id/revoke-approval", async (c) => {
  const id = Number(c.req.param("id"));
  return withPostLock(id, async () => {
    if (!await get("SELECT id FROM posts WHERE id=?",[id])) return c.json({error:"Not found"},404);
    const results = await cancelFutureTargets(c.env,id);
    if (results.some(r=>r.error)) return c.json({error:"Some schedules could not be cancelled",results},409);
    await run("UPDATE post_targets SET approved_at=NULL,delivery_state=CASE WHEN delivery_state='published' THEN 'published' ELSE 'draft' END WHERE post_id=?",[id]);
    await summarizePost(id);
    return c.json({ok:true,results});
  });
});

// ── Research: keyword discovery + competitor SERP ──

// Seed topic → prioritized keyword ideas (live SerpAPI signals when connected,
// AI-estimated otherwise). source tells the UI which tier answered.
app.post("/api/research/keywords", async (c) => {
  const { seed, audience } = await c.req.json<{ seed: string; audience?: string }>();
  if (!seed?.trim()) return c.json({ error: "seed required" }, 400);
  try {
    return c.json(await discoverKeywords(c.env, { seed: seed.trim(), audience: audience?.trim() || undefined }));
  } catch (e: any) {
    return c.json({ error: e.message || "Keyword research failed" }, 502);
  }
});

// Seed keyword → who currently ranks + content gaps. Live-only ({ live:false }
// when SerpAPI isn't connected).
app.post("/api/research/competitors", async (c) => {
  const { seed, mode } = await c.req.json<{ seed: string; mode?: "live" | "fixture" }>();
  if (!seed?.trim()) return c.json({ error: "seed required" }, 400);
  try {
    return c.json(await researchCompetitors(c.env, { seed: seed.trim(), mode }));
  } catch (e: any) {
    return c.json({ error: e.message || "Competitor research failed" }, 502);
  }
});

// A source belongs to one article and is deduplicated by canonical URL.
app.get("/api/posts/:id/sources", async (c) => c.json(await query("SELECT id, url, title, excerpt, fetched_at FROM article_sources WHERE post_id = ? ORDER BY id", [Number(c.req.param("id"))])));
function proxyStore(): ProxyStore {
  return {
    eligible: () => query<any>("SELECT id, encrypted_url, masked_url FROM proxy_pool WHERE cooldown_until IS NULL OR cooldown_until < datetime('now') ORDER BY id"),
    cursor: async () => (await get<{last_id:number}>("SELECT last_id FROM proxy_cursor WHERE id=1"))?.last_id || 0,
    used: async (id) => { await run("UPDATE proxy_cursor SET last_id=? WHERE id=1", [id]); },
    failed: async (id, reason) => { await run("UPDATE proxy_pool SET failures=failures+1, cooldown_until=datetime('now', '+10 minutes'), last_error=? WHERE id=?", [reason, id]); },
  };
}

app.post("/api/posts/:id/sources", async (c) => {
  const id = Number(c.req.param("id"));
  if (!await get("SELECT id FROM posts WHERE id = ?", [id])) return c.json({ error: "Article not found" }, 404);
  const body = await c.req.json<{ url?: string; mode?: "fixture" | "live" }>();
  if (!body.url || !["fixture", "live"].includes(body.mode || "")) return c.json({ error: "URL and mode required" }, 400);
  try {
    const url = safeUrl(body.url, c.env, body.mode!);
    const existing = await get("SELECT id FROM article_sources WHERE post_id = ? AND url = ?", [id, url.href]);
    if (existing) return c.json({ error: "Source already saved" }, 409);
    if (body.mode === "live") {
      const host = await get<any>("SELECT last_fetched_at FROM crawl_hosts WHERE hostname = ?", [url.hostname]);
      if (host && Date.now() - Date.parse(host.last_fetched_at + "Z") < 60_000) return c.json({ error: "Source rate limit: wait 60 seconds" }, 429);
      await run("INSERT INTO crawl_hosts (hostname, last_fetched_at) VALUES (?, datetime('now')) ON CONFLICT(hostname) DO UPDATE SET last_fetched_at=datetime('now')", [url.hostname]);
    }
    const source = await crawlSource(c.env, url.href, body.mode!, body.mode === "live"
      ? ((target: RequestInfo | URL) => proxyRequest(c.env, String(target), proxyStore())) as typeof fetch
      : fetch);
    const contentHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source.excerpt.toLowerCase())))].map(b=>b.toString(16).padStart(2,"0")).join("");
    if (await get("SELECT 1 FROM source_fingerprints WHERE post_id=? AND content_hash=?", [id, contentHash])) return c.json({ error: "Duplicate source content" }, 409);
    await run("INSERT INTO article_sources (post_id, url, title, excerpt) VALUES (?, ?, ?, ?)", [id, source.url, source.title, source.excerpt]);
    await run("INSERT INTO source_fingerprints (post_id, content_hash) VALUES (?, ?)", [id, contentHash]);
    return c.json(source, 201);
  } catch (e) { return c.json({ error: e instanceof Error ? e.message : "Crawl failed" }, 400); }
});

app.get("/api/proxies", async (c) => c.json(await query("SELECT id, masked_url, failures, cooldown_until, last_checked_at, last_error FROM proxy_pool ORDER BY id")));
app.post("/api/proxies/import", async (c) => {
  try {
    const { lines } = await c.req.json<{ lines: string }>();
    const urls = parseProxyLines(lines || "");
    for (const url of urls) await run("INSERT INTO proxy_pool (encrypted_url, masked_url) VALUES (?, ?)", [await encryptProxy(c.env, url), maskedProxy(url)]);
    return c.json({ imported: urls.length }, 201);
  } catch (e) { return c.json({ error: e instanceof Error ? e.message : "Import failed" }, 400); }
});
app.post("/api/proxies/:id/check", async (c) => {
  const id = Number(c.req.param("id"));
  const row = await get<any>("SELECT * FROM proxy_pool WHERE id = ?", [id]);
  if (!row) return c.json({ error: "Proxy not found" }, 404);
  try {
    const gateway = gatewayUrl(c.env);
    if (!gateway) return c.json({ error: "Local proxy gateway is not configured" }, 503);
    if (!c.env.PROXY_GATEWAY_TOKEN) return c.json({ error: "Gateway token is not configured" }, 503);
    const host = (c.env.CRAWL_ALLOWED_HOSTS || "").split(",").map(s=>s.trim()).find(Boolean);
    if (!host) return c.json({ error: "No allowed crawl host is configured" }, 503);
    const proxy = await decryptProxy(c.env, row.encrypted_url);
    const response = await fetch(gateway, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/json", "Authorization": `Bearer ${c.env.PROXY_GATEWAY_TOKEN}` }, body: JSON.stringify({ proxy, target: `https://${host}/robots.txt` }), signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`Gateway responded ${response.status}`);
    await run("UPDATE proxy_pool SET failures=0, cooldown_until=NULL, last_checked_at=datetime('now'), last_error=NULL WHERE id=?", [id]);
    return c.json({ ok: true });
  } catch (e) {
    const error = e instanceof Error ? e.message : "Proxy check failed";
    await run("UPDATE proxy_pool SET failures=failures+1, cooldown_until=datetime('now', '+10 minutes'), last_checked_at=datetime('now'), last_error=? WHERE id=?", [error, id]);
    return c.json({ error }, 502);
  }
});
app.get("/api/proxies/next", async (c) => {
  const row = await get<any>("SELECT id, masked_url FROM proxy_pool WHERE cooldown_until IS NULL OR cooldown_until < datetime('now') ORDER BY COALESCE(last_checked_at, ''), id LIMIT 1");
  return c.json(row || null);
});

// ── Measure: live keyword rank tracking ──

// Check a bounded batch of published articles' live Google positions and
// persist them on the posts. Live-only ({ live:false } without SerpAPI).
app.post("/api/measure/rankings/refresh", async (c) => {
  try {
    return c.json(await refreshRankings(c.env));
  } catch (e: any) {
    return c.json({ error: e.message || "Rank check failed" }, 502);
  }
});

// ── Optimize: data-driven rewrite suggestions ──

// One article → apply-able improvements grounded in the live SERP (AI-only
// fallback). The client applies accepted suggestions via /api/posts/:id.
app.post("/api/optimize/suggest", async (c) => {
  const { post_id } = await c.req.json<{ post_id: number }>();
  if (!post_id) return c.json({ error: "post_id required" }, 400);
  try {
    const result = await suggestImprovements(c.env, post_id);
    if (!result) return c.json({ error: "Article not found" }, 404);
    return c.json(result);
  } catch (e: any) {
    return c.json({ error: e.message || "Optimization failed" }, 502);
  }
});

// ── Content plans (clusters) ──

app.get("/api/plans", async (c) => {
  const rows = await query("SELECT * FROM content_plans ORDER BY created_at DESC");
  return c.json(rows);
});

app.post("/api/plans", async (c) => {
  const { name, keyword, audience, notes } = await c.req.json<{
    name: string; keyword?: string; audience?: string; notes?: string;
  }>();
  if (!name?.trim()) return c.json({ error: "Name required" }, 400);
  const result = await run(
    "INSERT INTO content_plans (name, keyword, audience, notes) VALUES (?, ?, ?, ?)",
    [name.trim(), keyword?.trim() || "", audience?.trim() || "", notes?.trim() || ""],
  );
  const row = await get("SELECT * FROM content_plans WHERE id = ?", [result.lastInsertRowid]);
  return c.json(row, 201);
});

app.put("/api/plans/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const existing = await get<any>("SELECT * FROM content_plans WHERE id = ?", [id]);
  if (!existing) return c.json({ error: "Not found" }, 404);
  const { name, keyword, audience, notes } = await c.req.json<{
    name?: string; keyword?: string; audience?: string; notes?: string;
  }>();
  await run(
    "UPDATE content_plans SET name = ?, keyword = ?, audience = ?, notes = ? WHERE id = ?",
    [name ?? existing.name, keyword ?? existing.keyword, audience ?? existing.audience, notes ?? existing.notes, id],
  );
  return c.json(await get("SELECT * FROM content_plans WHERE id = ?", [id]));
});

app.delete("/api/plans/:id", async (c) => {
  await run("DELETE FROM content_plans WHERE id = ?", [Number(c.req.param("id"))]);
  return c.json({ ok: true });
});

// ── Produce: generate ideas + full articles ──

// Expand a topic/cluster into article title ideas (no persistence — the UI
// turns chosen ideas into drafts via /api/generate).
app.post("/api/ideas", async (c) => {
  const { topic, audience, count } = await c.req.json<{ topic: string; audience?: string; count?: number }>();
  if (!topic?.trim()) return c.json({ error: "topic required" }, 400);
  try {
    const titles = await generateIdeas(c.env, { topic: topic.trim(), audience, count });
    return c.json({ titles });
  } catch (e: any) {
    return c.json({ error: e.message || "Idea generation failed" }, 502);
  }
});

// Generate a full article draft and persist it as a post.
app.post("/api/generate", async (c) => {
  const { keyword, title, plan_id } = await c.req.json<{ keyword: string; title?: string; plan_id?: number }>();
  if (!keyword?.trim()) return c.json({ error: "keyword required" }, 400);
  try {
    const article = await generateArticle(c.env, {
      keyword: keyword.trim(),
      title: title?.trim(),
      plan: await planContext(plan_id),
    });
    const result = await run(
      `INSERT INTO posts (plan_id, title, keyword, meta_description, content_html, status)
       VALUES (?, ?, ?, ?, ?, 'draft')`,
      [plan_id ?? null, article.title, keyword.trim(), article.meta_description, article.content_html],
    );
    const post = await get("SELECT * FROM posts WHERE id = ?", [result.lastInsertRowid]);
    return c.json(post, 201);
  } catch (e: any) {
    return c.json({ error: e.message || "Article generation failed" }, 502);
  }
});

app.post("/api/posts/:id/synthesize", async (c) => {
  const id = Number(c.req.param("id"));
  return withPostLock(id, async () => {
  const post = await get<any>("SELECT * FROM posts WHERE id = ?", [id]);
  if (!post) return c.json({ error: "Article not found" }, 404);
  const sources = await query<{url:string;title:string;excerpt:string}>("SELECT url, title, excerpt FROM article_sources WHERE post_id=? ORDER BY id LIMIT 5", [id]);
  if (!sources.length) return c.json({ error: "Save a source first" }, 400);
  if (!c.env.OPENROUTER_API_KEY) return c.json({ error: "OPENROUTER_API_KEY is required for sourced synthesis" }, 503);
  try {
    const article = await generateArticle(c.env, { keyword: post.keyword, title: post.title || undefined, plan: await planContext(post.plan_id), sources });
    const cancellations = await cancelFutureTargets(c.env, id);
    if (cancellations.some(r => r.error)) return c.json({error:"Synthesis was not saved because a schedule could not be cancelled",results:cancellations},409);
    await run("UPDATE posts SET title=?, meta_description=?, content_html=?, status='draft', updated_at=datetime('now') WHERE id=?", [article.title, article.meta_description, article.content_html, id]);
    await run("UPDATE post_targets SET approved_at=NULL, delivery_state='draft' WHERE post_id=?", [id]);
    return c.json(await get("SELECT * FROM posts WHERE id=?", [id]));
  } catch (e) { return c.json({ error: e instanceof Error ? e.message : "Synthesis failed" }, 502); }
  });
});

// ── Posts (articles) ──

app.get("/api/posts", async (c) => {
  const status = c.req.query("status");
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (status) {
    const statuses = status.split(",").map((s) => s.trim()).filter(Boolean);
    if (statuses.length === 1) {
      conditions.push("status = ?");
      params.push(statuses[0]);
    } else if (statuses.length > 1) {
      conditions.push(`status IN (${statuses.map(() => "?").join(", ")})`);
      params.push(...statuses);
    }
  }
  let sql = "SELECT * FROM posts";
  if (conditions.length) sql += " WHERE " + conditions.join(" AND ");
  sql += " ORDER BY COALESCE(scheduled_at, created_at) DESC";
  const posts = await query<any>(sql, params);
  for (const post of posts) {
    post.targets = await targets(post.id);
    post.site_keys = post.targets.map((t: Target) => t.site_key);
  }
  return c.json(posts);
});

app.get("/api/posts/calendar", async (c) => {
  const month = c.req.query("month");
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return c.json({error:"month must be YYYY-MM"},400);
  const rows = await query<any>("SELECT p.*, pt.site_key, pt.scheduled_at AS target_scheduled_at, pt.delivery_state AS target_state FROM post_targets pt JOIN posts p ON p.id=pt.post_id WHERE pt.scheduled_at >= ? AND pt.scheduled_at < ? ORDER BY pt.scheduled_at",[`${month}-01`,`${month}-31T23:59:59.999Z`]);
  const grouped: Record<string,any[]> = {};
  for (const row of rows) {
    row.scheduled_at = row.target_scheduled_at;
    (grouped[row.target_scheduled_at.slice(0,10)] ||= []).push(row);
  }
  return c.json(grouped);
});

app.get("/api/posts/:id", async (c) => {
  const post = await postWithTargets(Number(c.req.param("id")));
  return post ? c.json(post) : c.json({ error: "Not found" }, 404);
});

app.post("/api/posts", async (c) => {
  const body = await c.req.json<any>();
  if (body.scheduled_at || body.status === "scheduled") return c.json({ error: "Use local scheduling endpoint" }, 400);
  const keys: string[] = body.site_keys || (body.site_key ? [body.site_key] : []);
  if (!Array.isArray(keys) || keys.some(k=>typeof k!=="string" || !publicSites(c.env).some(s=>s.key===k))) return c.json({ error: "Unknown local site" }, 400);
  const result = await run("INSERT INTO posts (plan_id,title,keyword,meta_description,content_html,status) VALUES (?,?,?,?,?,'draft')",[body.plan_id??null,body.title||"",body.keyword||"",body.meta_description||"",body.content_html||""]);
  const id = Number(result.lastInsertRowid);
  for (const key of new Set(keys)) await run("INSERT INTO post_targets (post_id,site_key) VALUES (?,?)",[id,key]);
  return c.json(await postWithTargets(id),201);
});

app.put("/api/posts/:id", async (c) => {
  const id = Number(c.req.param("id"));
  return withPostLock(id, async () => {
  const existing = await get<any>("SELECT * FROM posts WHERE id=?",[id]);
  if (!existing) return c.json({error:"Not found"},404);
  const body = await c.req.json<any>();
  if (body.scheduled_at || body.status === "scheduled") return c.json({error:"Use local scheduling endpoint"},400);
  const currentTargets = await targets(id);
  const nextHash = await fingerprint({title:body.title??existing.title,content_html:body.content_html??existing.content_html,meta_description:body.meta_description??existing.meta_description,keyword:body.keyword??existing.keyword});
  const changed = nextHash !== await fingerprint(existing);
  if (changed) {
    const cancellations = await cancelFutureTargets(c.env,id);
    if (cancellations.some(r=>r.error)) return c.json({error:"Revision was not saved because a schedule could not be cancelled",results:cancellations},409);
  }

  const keys: string[] | undefined = body.site_keys || (body.site_key ? [body.site_key] : undefined);
  if (keys && (!Array.isArray(keys) || keys.some(k=>typeof k!=="string" || !publicSites(c.env).some(s=>s.key===k)))) return c.json({error:"Unknown local site"},400);
  if (keys && currentTargets.some(t=>!keys.includes(t.site_key) && t.wp_post_id)) return c.json({error:"Cannot remove a site that already has a WordPress post"},409);
  await run("UPDATE posts SET plan_id=?,title=?,keyword=?,meta_description=?,content_html=?,updated_at=datetime('now') WHERE id=?",[body.plan_id!==undefined?body.plan_id:existing.plan_id,body.title??existing.title,body.keyword??existing.keyword,body.meta_description??existing.meta_description,body.content_html??existing.content_html,id]);
  if (keys) {
    for (const key of new Set(keys)) await run("INSERT OR IGNORE INTO post_targets (post_id,site_key) VALUES (?,?)",[id,key]);
    for (const target of currentTargets) if (!keys.includes(target.site_key)) await run("DELETE FROM post_targets WHERE post_id=? AND site_key=?",[id,target.site_key]);
  }
  const current = await get<any>("SELECT * FROM posts WHERE id=?",[id]);
  const currentHash = await fingerprint(current);
  if ((await targets(id)).some(t=>t.approved_at && t.content_fingerprint !== currentHash)) {
    await run("UPDATE post_targets SET approved_at=NULL,delivery_state='draft' WHERE post_id=?",[id]);
  }
  await summarizePost(id);
  return c.json(await postWithTargets(id));
  });
});

app.delete("/api/posts/:id", async (c) => {
  const id = Number(c.req.param("id"));
  return withPostLock(id, async () => {
  const cancellations = await cancelFutureTargets(c.env,id);
  if (cancellations.some(r=>r.error)) return c.json({error:"Article retained because a schedule could not be cancelled",results:cancellations},409);
  if ((await targets(id)).some(t=>t.delivery_state==="published")) return c.json({error:"Published WordPress posts are retained; article cannot be deleted"},409);
  const existing = await get<any>("SELECT queue_job_id FROM posts WHERE id = ?", [id]);
  if (existing?.queue_job_id && c.env.CLAWNIFY_TOKEN) {
    await cancelDelivery(c.env.CLAWNIFY_TOKEN, existing.queue_job_id);
  }
  await run("DELETE FROM posts WHERE id = ?", [id]);
  return c.json({ ok: true });
  });
});

// ── Publish (manual — "publish now" from the dashboard) ──

app.post("/api/posts/:id/publish", async (c) => withPostLock(Number(c.req.param("id")), async () => {
  const result = await publishPost(c.env,Number(c.req.param("id")));
  return result ? c.json(result) : c.json({error:"Article not found"},404);
}));
app.post("/api/posts/:id/refresh-wp-status", async (c) => withPostLock(Number(c.req.param("id")), async () => {
  const id = Number(c.req.param("id"));
  if (!await get("SELECT id FROM posts WHERE id=?",[id])) return c.json({error:"Article not found"},404);
  const results = [];
  for (const target of await targets(id)) {
    if (!target.wp_post_id) {results.push({site_key:target.site_key,status:target.delivery_state});continue;}
    try {
      const result = await localPostStatus(c.env,target.site_key,target.wp_post_id);
      const state = result.status === "publish" ? "published" : result.status === "future" ? (["cancel_failed","schedule_failed"].includes(target.delivery_state) ? target.delivery_state : "scheduled") : target.delivery_state === "cancel_failed" || target.delivery_state === "scheduled" ? "draft" : target.delivery_state === "schedule_failed" ? "schedule_failed" : "staged";
      await run("UPDATE post_targets SET delivery_state=?,published_url=?,last_error=CASE WHEN ? IN ('cancel_failed','schedule_failed') THEN last_error ELSE NULL END,approved_at=CASE WHEN ?='draft' THEN NULL ELSE approved_at END,scheduled_at=CASE WHEN ?='draft' THEN NULL ELSE scheduled_at END,updated_at=datetime('now') WHERE post_id=? AND site_key=?",[state,result.url,state,state,state,id,target.site_key]);
      results.push({site_key:target.site_key,status:state,url:result.url});
    } catch(e) {results.push({site_key:target.site_key,status:target.delivery_state,error:e instanceof Error?e.message:"Refresh failed"});}
  }
  await summarizePost(id);
  return c.json({results});
}));
app.post("/api/posts/:id/schedule-local", async (c) => {
  const id = Number(c.req.param("id"));
  return withPostLock(id, async () => {
  const post = await get<any>("SELECT * FROM posts WHERE id=?",[id]);
  if (!post) return c.json({error:"Article not found"},404);
  const {scheduled_at,site_keys,simulate_lost_response} = await c.req.json<{scheduled_at?:string;site_keys?:string[];simulate_lost_response?:boolean}>();
  if (!scheduled_at || !Number.isFinite(Date.parse(scheduled_at))) return c.json({error:"scheduled_at required"},400);
  const selected = (await targets(id)).filter(t=>!site_keys || site_keys.includes(t.site_key));
  if (!selected.length) return c.json({error:"No selected sites"},400);
  const results = [];
  for (const target of selected) {
    if (target.delivery_state === "cancel_failed" || !target.approved_at || target.content_fingerprint !== await fingerprint(post)) {results.push({site_key:target.site_key,ok:false,error:"Resolve cancellation and approve current revision first"});continue;}
    if (target.delivery_state === "published" || (target.delivery_state === "scheduled" && target.scheduled_at === scheduled_at)) {results.push({site_key:target.site_key,ok:true,id:target.wp_post_id,url:target.published_url,status:target.delivery_state});continue;}
    try {
      const externalKey = `open-seo:${target.site_key}:${id}`;
      if (target.delivery_state === "schedule_failed") {
        const remote = await lookupLocalSchedule(c.env,target.site_key,externalKey);
        if (remote.status === "publish") {
          await run("UPDATE post_targets SET delivery_state='published',wp_post_id=?,published_url=?,last_error=NULL WHERE post_id=? AND site_key=?",[remote.id,remote.url,id,target.site_key]);
          results.push({site_key:target.site_key,ok:false,error:"WordPress already published this target"}); continue;
        }
        if (remote.status !== "missing" && remote.fingerprint !== target.content_fingerprint) throw new Error("WordPress version differs from approved revision; resolve manually");
        if (remote.status === "future") {
          if (Math.floor(Date.parse(remote.scheduled_at || "") / 1000) !== Math.floor(Date.parse(target.scheduled_at || "") / 1000)) throw new Error("WordPress scheduled time differs; resolve manually");
          await run("UPDATE post_targets SET wp_post_id=?,published_url=?,delivery_state='scheduled',last_error=NULL WHERE post_id=? AND site_key=?",[remote.id,remote.url,id,target.site_key]);
          results.push({site_key:target.site_key,ok:true,id:remote.id,url:remote.url,status:"scheduled"}); continue;
        }
      }
      const result = await scheduleLocalPost(c.env,target.site_key,{externalKey,title:post.title,contentHtml:post.content_html,metaDescription:post.meta_description,scheduledAt:scheduled_at,fingerprint:target.content_fingerprint,simulateLostResponse:simulate_lost_response});
      await run("UPDATE post_targets SET wp_post_id=?,published_url=?,delivery_state='scheduled',scheduled_at=?,last_error=NULL,updated_at=datetime('now') WHERE post_id=? AND site_key=?",[result.id,result.url,scheduled_at,id,target.site_key]);
      results.push({site_key:target.site_key,ok:true,...result});
    } catch(e) {
      const error = e instanceof Error?e.message:"Schedule failed";
      await run("UPDATE post_targets SET delivery_state='schedule_failed',last_error=?,scheduled_at=COALESCE(scheduled_at,?),updated_at=datetime('now') WHERE post_id=? AND site_key=?",[error,scheduled_at,id,target.site_key]);
      results.push({site_key:target.site_key,ok:false,error});
    }
  }
  await summarizePost(id);
  return c.json({results});
  });
});

// ── Scheduled delivery (called by the Clawnify queue at scheduled_at) ──
//
// Must live under /api/ (the builder only routes /api/* to this server) and is
// declared public in clawnify.json so the queue's tokenless server-to-server
// POST clears the perimeter; authenticity is enforced by the HMAC signature.
app.post("/api/internal/publish", async (c) => {
  const raw = await c.req.text();
  const valid = await verifyDelivery(raw, {
    signature: c.req.header("X-Queue-Signature"),
    timestamp: c.req.header("X-Queue-Timestamp"),
    keyId: c.req.header("X-Queue-Key-Id"),
  });
  if (!valid) return c.json({ error: "invalid signature" }, 401);

  const { post_id } = JSON.parse(raw || "{}") as { post_id?: number };
  if (!post_id) return c.json({ error: "post_id required" }, 400);

  // The job already fired — clear its id so reconciliation doesn't cancel a
  // delivered job.
  await run("UPDATE posts SET queue_job_id = NULL WHERE id = ?", [post_id]);

  const result = await publishPost(c.env, post_id);
  if (!result) return c.json({ error: "article not found" }, 404);
  // 200 even on a WordPress-level rejection — that isn't a delivery failure to
  // retry; the row records status=failed + the error for the dashboard.
  return c.json(result);
});

// ── Stats ──

app.get("/api/stats", async (c) => {
  const count = async (where = "") =>
    (await get<{ n: number }>(`SELECT COUNT(*) as n FROM posts ${where}`))?.n || 0;
  const daily = await query(
    `SELECT date(scheduled_at) as day, COUNT(*) as count
     FROM posts WHERE scheduled_at >= datetime('now', '-30 days')
     GROUP BY day ORDER BY day ASC`,
  );
  return c.json({
    total: await count(),
    drafts: await count("WHERE status = 'draft'"),
    scheduled: await count("WHERE status = 'scheduled'"),
    published: await count("WHERE status = 'published'"),
    failed: await count("WHERE status = 'failed'"),
    plans: (await get<{ n: number }>("SELECT COUNT(*) as n FROM content_plans"))?.n || 0,
    daily,
  });
});

export default app;
