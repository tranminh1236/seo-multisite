import { Hono } from "hono";
import type { CredentialBinding } from "@clawnify/connections";
import { initDB, query, get, run } from "./db";
import { scheduleDelivery, cancelDelivery, verifyDelivery } from "./queue";
import { generateArticle, generateIdeas, type PlanContext } from "./ai";
import { publicSites, upsertLocalPost, scheduleLocalPost, localPostStatus } from "./local-sites";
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
    LOCAL_WP_SITES?: string;
    ENABLE_LOCAL_PUBLISH?: string;
    CRAWL_ALLOWED_HOSTS?: string;
    CRAWL_FIXTURE?: string;
    SERP_FIXTURE?: string;
    PROXY_ENCRYPTION_KEY?: string;
    PROXY_GATEWAY_URL?: string;
    PROXY_GATEWAY_TOKEN?: string;
  };
};

// Publish one article to WordPress and record the outcome on its row. Shared by
// the manual "publish now" endpoint and the scheduled /internal/publish
// delivery.
async function fingerprint(post: { title: string; content_html: string; meta_description: string }): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([post.title, post.content_html, post.meta_description]));
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(b => b.toString(16).padStart(2, "0")).join("");
}

// Delivery creates or updates a draft on the selected local fixture only.
async function publishPost(env: Env["Bindings"], id: number): Promise<{ ok: boolean; url?: string; error?: string } | null> {
  const post = await get<any>("SELECT * FROM posts WHERE id = ?", [id]);
  if (!post) return null;
  const target = await get<any>("SELECT * FROM site_posts WHERE post_id = ?", [id]);
  if (!target?.approved_at || target.content_fingerprint !== await fingerprint(post)) {
    return { ok: false, error: "Current article revision needs approval" };
  }
  if (!post.content_html?.trim()) return { ok: false, error: "Article has no content" };
  if (target.delivery_state === "staged") return { ok: true, url: target.published_url };
  try {
    const result = await upsertLocalPost(env, target.site_key, { ...post, wp_post_id: target.wp_post_id });
    await run("UPDATE site_posts SET wp_post_id = ?, published_url = ?, delivery_state = 'staged', last_error = NULL, updated_at = datetime('now') WHERE post_id = ?", [result.id, result.url, id]);
    await run("UPDATE posts SET status = 'staged', wp_post_id = ?, published_url = ?, error = NULL, updated_at = datetime('now') WHERE id = ?", [result.id, result.url, id]);
    return { ok: true, url: result.url };
  } catch (e) {
    const error = e instanceof Error ? e.message : "WordPress request failed";
    await run("UPDATE site_posts SET delivery_state = 'failed', last_error = ?, updated_at = datetime('now') WHERE post_id = ?", [error, id]);
    await run("UPDATE posts SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?", [error, id]);
    return { ok: false, error };
  }
}

// Reconcile an article's queue job with its current schedule. Enqueues a
// delivery when scheduled with a future time; cancels a prior job on
// reschedule/unschedule. No-op in local dev (no CLAWNIFY_TOKEN).
async function syncSchedule(
  env: Env["Bindings"],
  origin: string,
  postId: number,
  status: string,
  scheduledAt: string | null,
  existingJobId: string | null,
): Promise<void> {
  const token = env.CLAWNIFY_TOKEN;
  if (existingJobId && token) await cancelDelivery(token, existingJobId);

  let newJobId: string | null = null;
  const approved = await get<any>("SELECT approved_at FROM site_posts WHERE post_id = ?", [postId]);
  if (token && approved?.approved_at && status === "scheduled" && scheduledAt && publicSites(env).length) {
    newJobId = await scheduleDelivery({ token, origin, postId, runAt: scheduledAt });
  }
  await run("UPDATE posts SET queue_job_id = ? WHERE id = ?", [newJobId, postId]);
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
  const target = await get<any>("SELECT site_key FROM site_posts WHERE post_id = ?", [id]);
  const siteUrl = publicSites(c.env).find(s=>s.key===target?.site_key)?.url;
  return c.json({ issues: auditSeo(post, sources.map(s=>s.url), siteUrl), method: "local heuristic, not Rank Math plugin" });
});
app.post("/api/posts/:id/approve", async (c) => {
  const id = Number(c.req.param("id"));
  const post = await get<any>("SELECT * FROM posts WHERE id = ?", [id]);
  if (!post) return c.json({ error: "Article not found" }, 404);
  const target = await get<any>("SELECT * FROM site_posts WHERE post_id = ?", [id]);
  if (!target) return c.json({ error: "Select a local site first" }, 400);
  if (!post.title?.trim() || !post.content_html?.trim()) return c.json({ error: "Title and content required" }, 400);
  const sources = await query<{url:string}>("SELECT url FROM article_sources WHERE post_id = ?", [id]);
  const issues = auditSeo(post, sources.map(s=>s.url));
  if (issues.some(issue=>issue.severity==="error")) return c.json({ error: issues.filter(i=>i.severity==="error").map(i=>i.message).join("; ") }, 400);
  const hash = await fingerprint(post);
  await run("UPDATE site_posts SET approved_at = datetime('now'), content_fingerprint = ?, delivery_state = 'approved', updated_at = datetime('now') WHERE post_id = ?", [hash, id]);
  await run("UPDATE posts SET status = 'approved' WHERE id = ?", [id]);
  return c.json({ ok: true });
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
  const post = await get<any>("SELECT * FROM posts WHERE id = ?", [id]);
  if (!post) return c.json({ error: "Article not found" }, 404);
  const sources = await query<{url:string;title:string;excerpt:string}>("SELECT url, title, excerpt FROM article_sources WHERE post_id=? ORDER BY id LIMIT 5", [id]);
  if (!sources.length) return c.json({ error: "Save a source first" }, 400);
  if (!c.env.OPENROUTER_API_KEY) return c.json({ error: "OPENROUTER_API_KEY is required for sourced synthesis" }, 503);
  try {
    const article = await generateArticle(c.env, { keyword: post.keyword, title: post.title || undefined, plan: await planContext(post.plan_id), sources });
    await run("UPDATE posts SET title=?, meta_description=?, content_html=?, status='draft', updated_at=datetime('now') WHERE id=?", [article.title, article.meta_description, article.content_html, id]);
    await run("UPDATE site_posts SET approved_at=NULL, delivery_state='draft' WHERE post_id=?", [id]);
    return c.json(await get("SELECT * FROM posts WHERE id=?", [id]));
  } catch (e) { return c.json({ error: e instanceof Error ? e.message : "Synthesis failed" }, 502); }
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
  return c.json(await query(sql, params));
});

app.get("/api/posts/calendar", async (c) => {
  const month = c.req.query("month"); // YYYY-MM
  if (!month) return c.json({ error: "month param required (YYYY-MM)" }, 400);
  const from = `${month}-01T00:00:00`;
  const [y, m] = month.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const to = `${month}-${String(lastDay).padStart(2, "0")}T23:59:59`;
  const rows = await query<any>(
    "SELECT * FROM posts WHERE scheduled_at >= ? AND scheduled_at <= ? ORDER BY scheduled_at ASC",
    [from, to],
  );
  const grouped: Record<string, any[]> = {};
  for (const post of rows) {
    const day = post.scheduled_at?.slice(0, 10) || "unscheduled";
    (grouped[day] ||= []).push(post);
  }
  return c.json(grouped);
});

app.get("/api/posts/:id", async (c) => {
  const post = await get("SELECT p.*, sp.site_key FROM posts p LEFT JOIN site_posts sp ON sp.post_id = p.id WHERE p.id = ?", [Number(c.req.param("id"))]);
  if (!post) return c.json({ error: "Not found" }, 404);
  return c.json(post);
});

app.post("/api/posts", async (c) => {
  const { plan_id, title, keyword, meta_description, content_html, status, scheduled_at, site_key } = await c.req.json<{
    site_key?: string;
    plan_id?: number | null; title?: string; keyword?: string; meta_description?: string;
    content_html?: string; status?: string; scheduled_at?: string | null;
  }>();
  if (scheduled_at || status === "scheduled") return c.json({ error: "Scheduling is unavailable in local MVP" }, 400);
  if (site_key && !publicSites(c.env).some(s => s.key === site_key)) return c.json({ error: "Unknown local site" }, 400);
  const postStatus = "draft";
  const result = await run(
    `INSERT INTO posts (plan_id, title, keyword, meta_description, content_html, status, scheduled_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [plan_id ?? null, title || "", keyword || "", meta_description || "", content_html || "", postStatus, scheduled_at || null],
  );
  const postId = Number(result.lastInsertRowid);
  if (site_key) await run("INSERT INTO site_posts (post_id, site_key, content_fingerprint) VALUES (?, ?, '')", [postId, site_key]);
  return c.json(await get("SELECT * FROM posts WHERE id = ?", [postId]), 201);
});

app.put("/api/posts/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const existing = await get<any>("SELECT * FROM posts WHERE id = ?", [id]);
  if (!existing) return c.json({ error: "Not found" }, 404);
  const body = await c.req.json<{
    plan_id?: number | null; title?: string; keyword?: string; meta_description?: string;
    content_html?: string; status?: string; scheduled_at?: string | null; site_key?: string;
  }>();
  if (body.site_key && !publicSites(c.env).some(s => s.key === body.site_key)) return c.json({ error: "Unknown local site" }, 400);

  if (body.scheduled_at || body.status === "scheduled") return c.json({ error: "Scheduling is unavailable in local MVP" }, 400);
  const status = body.status ?? existing.status;
  if (status === "scheduled") {
    const approval = await get<any>("SELECT approved_at, content_fingerprint FROM site_posts WHERE post_id = ?", [id]);
    const revision = { title: body.title ?? existing.title, content_html: body.content_html ?? existing.content_html, meta_description: body.meta_description ?? existing.meta_description };
    if (!approval?.approved_at || approval.content_fingerprint !== await fingerprint(revision)) return c.json({ error: "Approve this revision before scheduling" }, 400);
  }
  const scheduledAt = body.scheduled_at !== undefined ? body.scheduled_at : existing.scheduled_at;
  await run(
    `UPDATE posts SET plan_id = ?, title = ?, keyword = ?, meta_description = ?,
       content_html = ?, status = ?, scheduled_at = ?, updated_at = datetime('now')
     WHERE id = ?`,
    [
      body.plan_id !== undefined ? body.plan_id : existing.plan_id,
      body.title ?? existing.title,
      body.keyword ?? existing.keyword,
      body.meta_description ?? existing.meta_description,
      body.content_html ?? existing.content_html,
      status,
      scheduledAt,
      id,
    ],
  );
  const target = await get<any>("SELECT * FROM site_posts WHERE post_id = ?", [id]);
  if (body.site_key && body.site_key !== target?.site_key) {
    await run("INSERT INTO site_posts (post_id, site_key, content_fingerprint) VALUES (?, ?, '') ON CONFLICT(post_id) DO UPDATE SET site_key=excluded.site_key, approved_at=NULL, content_fingerprint='', wp_post_id=NULL, published_url=NULL, delivery_state='draft'", [id, body.site_key]);
    await run("UPDATE posts SET status = 'draft', wp_post_id = NULL, published_url = NULL WHERE id = ?", [id]);
  } else if (target && (body.title !== undefined || body.content_html !== undefined || body.meta_description !== undefined)) {
    const current = await get<any>("SELECT * FROM posts WHERE id = ?", [id]);
    if (target.content_fingerprint !== await fingerprint(current)) {
      await run("UPDATE site_posts SET approved_at=NULL, delivery_state='draft' WHERE post_id=?", [id]);
      await run("UPDATE posts SET status='draft' WHERE id=?", [id]);
    }
  }
  if (status === "scheduled") await syncSchedule(c.env, new URL(c.req.url).origin, id, status, scheduledAt || null, existing.queue_job_id ?? null);
  return c.json(await get("SELECT * FROM posts WHERE id = ?", [id]));
});

app.delete("/api/posts/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const existing = await get<any>("SELECT queue_job_id FROM posts WHERE id = ?", [id]);
  if (existing?.queue_job_id && c.env.CLAWNIFY_TOKEN) {
    await cancelDelivery(c.env.CLAWNIFY_TOKEN, existing.queue_job_id);
  }
  await run("DELETE FROM posts WHERE id = ?", [id]);
  return c.json({ ok: true });
});

// ── Publish (manual — "publish now" from the dashboard) ──

app.post("/api/posts/:id/publish", async (c) => {
  const id = Number(c.req.param("id"));
  const result = await publishPost(c.env, id);
  if (!result) return c.json({ error: "Article not found" }, 404);
  if (!result.ok) return c.json({ error: result.error || "Publish failed" }, 400);
  return c.json(result);
});

app.post("/api/posts/:id/refresh-wp-status", async (c) => {
  const id = Number(c.req.param("id"));
  const target = await get<any>("SELECT * FROM site_posts WHERE post_id = ?", [id]);
  if (!target?.wp_post_id) return c.json({ error: "No WordPress post to refresh" }, 404);
  try {
    const result = await localPostStatus(c.env, target.site_key, target.wp_post_id);
    const state = result.status === "publish" ? "published" : result.status === "future" ? "scheduled" : "staged";
    await run("UPDATE site_posts SET delivery_state=?, published_url=?, updated_at=datetime('now') WHERE post_id=?", [state, result.url, id]);
    await run("UPDATE posts SET status=?, published_url=?, published_at=CASE WHEN ?='published' THEN datetime('now') ELSE published_at END, updated_at=datetime('now') WHERE id=?", [state, result.url, state, id]);
    return c.json({ status: state, url: result.url, site_key: target.site_key });
  } catch (e) { return c.json({ error: e instanceof Error ? e.message : "Status refresh failed" }, 502); }
});

// WordPress fixture plugin owns the clock. External key makes retries idempotent.
app.post("/api/posts/:id/schedule-local", async (c) => {
  const id = Number(c.req.param("id"));
  const post = await get<any>("SELECT * FROM posts WHERE id = ?", [id]);
  const target = await get<any>("SELECT * FROM site_posts WHERE post_id = ?", [id]);
  if (!post || !target) return c.json({ error: "Article or site not found" }, 404);
  if (!target.approved_at || target.content_fingerprint !== await fingerprint(post)) return c.json({ error: "Approve current revision first" }, 400);
  const { scheduled_at } = await c.req.json<{ scheduled_at?: string }>();
  if (!scheduled_at) return c.json({ error: "scheduled_at required" }, 400);
  try {
    const result = await scheduleLocalPost(c.env, target.site_key, { externalKey: `open-seo:${target.site_key}:${id}`, title: post.title, contentHtml: post.content_html, metaDescription: post.meta_description, scheduledAt: scheduled_at });
    await run("UPDATE site_posts SET wp_post_id=?, published_url=?, delivery_state='scheduled', last_error=NULL, updated_at=datetime('now') WHERE post_id=?", [result.id, result.url, id]);
    await run("UPDATE posts SET wp_post_id=?, published_url=?, status='scheduled', scheduled_at=?, error=NULL, updated_at=datetime('now') WHERE id=?", [result.id, result.url, scheduled_at, id]);
    return c.json(result);
  } catch (e) { return c.json({ error: e instanceof Error ? e.message : "Schedule failed" }, 502); }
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
