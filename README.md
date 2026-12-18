<img src="readme-banner.png" alt="OpenSEO preview" />

# OpenSEO: The Open-Source Surfer & Frase Alternative

[![Deploy with Clawnify](https://app.clawnify.com/deploy-button.svg)](https://app.clawnify.com/deploy?repo=clawnify/OpenSEO)

Part of the [Clawnify v1 library](https://www.clawnify.com/v1/wordpress-content-planning?utm_source=github&utm_medium=readme&utm_campaign=OpenSEO): working internal apps you add to your workspace and adapt to your business.

An AI SEO content engine for WordPress. Plan topical clusters, generate people-first articles, and auto-publish them to your site on a schedule. Built with **Preact + Tailwind CSS + Hono + D1**. Deploys to Cloudflare Workers via [Clawnify](https://clawnify.com).

Think of it as an open-source alternative to **Surfer** or **Frase** — a content pipeline you can self-host and customize, wired straight into your own WordPress.

## Features

**Research**
- **Keyword discovery** — a seed topic → prioritized keyword opportunities with intent + difficulty, pulled from **live Google SERP data** (SerpAPI): real related searches and People-Also-Ask questions. No SerpAPI connected? It falls back to AI-estimated ideas, clearly labelled.
- **Competitor SERP** — a keyword → who currently ranks (live page-1 results) plus the content gaps searchers also ask about. Live-only — no model can know who ranks today.
- **Content plans** — group articles into topical clusters (pillar topic + target keyword + audience) to build authority.

**Produce**
- **Idea generation** — expand a cluster into a set of search-intent article titles.
- **Article generation** — turn a target keyword into a full, people-first article (title, meta description, semantic HTML body) via OpenRouter.
- One-click **Draft** from any discovered keyword flows straight into Produce.

**Publish**
- **Pipeline** — every article grouped by status: draft → scheduled → published → failed.
- **Calendar** — month grid of scheduled articles.
- **Auto-publish to WordPress** — schedule an article and the Clawnify queue fires it to your site's REST API at the chosen time; publish now with one click.

**Measure**
- **Pipeline stats + publishing cadence** — at-a-glance counts and a 30-day activity chart.
- **Keyword rankings** — check where your connected site currently ranks on Google for each published article's keyword, from **live SerpAPI results**. Positions are stored per article (top-3 / page-1 badges, best position, last checked) and refreshed on demand in bounded batches.

**Optimize**
- **Data-driven rewrite suggestions** — pick an article and get concrete, apply-able improvements grounded in the **live SERP** for its keyword: a sharper meta description, or a new section/FAQ answering a real People-Also-Ask question the article misses. **Accept** applies the change to the draft (set meta / append section); **dismiss** discards it. Re-publish to push the improved article live.

> **Roadmap:** Google Search Console clicks/impressions/CTR; and real search-volume/difficulty numbers via DataForSEO to enrich the AI-classified difficulty bands.

## How publishing works

Scheduling is owned by the **Clawnify managed queue** (`services.clawnify.com/queue`): saving a scheduled article enqueues a deferred job that calls this app's own `/api/internal/publish` at the scheduled time (HMAC-verified). That handler publishes the article to your **self-hosted WordPress** via the REST API using an Application Password.

**Credentials come from the WordPress you connect in Clawnify → Integrations** — not from anything hardcoded. Because `clawnify.json` declares `credentials: ["wordpress"]`, the builder resolves that connected credential from your org's vault at deploy time and injects it into the app as `WORDPRESS_SITE_URL` / `WORDPRESS_USERNAME` / `WORDPRESS_PASSWORD` Worker secrets. All of it is read in one seam — `src/server/wordpress.ts`. Locally, `.dev.vars` is just the stand-in for that same injection.

## How research works

Live search data comes from the **SerpAPI integration you connect in Clawnify → Integrations** — the app never holds an API key. `clawnify.json` declares `credentials: ["serpapi"]`, so the builder wires the credentials broker into the app; `src/server/research.ts` then pulls live Google results through the one SDK call the platform sanctions — `connect("serpapi", env).run("SERPAPI_SEARCH", …)` from [`@clawnify/connections`](https://www.npmjs.com/package/@clawnify/connections). Related searches and People-Also-Ask become keyword opportunities and content gaps; page-1 organic results become the competitor list. An AI pass then clusters and classifies intent + difficulty **over that real SERP** — grounded, not guessed.

Without a SerpAPI connection (e.g. local `pnpm dev`), keyword discovery degrades to an AI-estimated expansion (`source: "ai"`, clearly labelled — never invented numbers presented as live data); competitor analysis stays live-only.

The same connection powers **Measure's keyword rankings**: for each published article, `src/server/measure.ts` runs a live search for its keyword and records where your site's domain (from `WORDPRESS_SITE_URL`) sits in the page-1 results. Ranks are persisted on each post, so the dashboard reads stored positions instead of re-hitting the API on every view; checks run in bounded batches (least-recently-checked first) to respect Worker time and SerpAPI rate limits.

**Optimize** (`src/server/optimize.ts`) reuses it once more: it pulls the live SERP for an article's keyword and feeds the real competitors + People-Also-Ask questions, alongside the article's current HTML, to the model — so every suggestion is a deterministic, apply-able edit (replace the meta, or append a missing section) grounded in what actually ranks. Without SerpAPI, suggestions are AI-only.

## Quickstart

```bash
git clone https://github.com/clawnify/OpenSEO.git
cd open-seo
pnpm install
pnpm dev
```

Open `http://localhost:5173`. The D1 schema is applied automatically on startup.

For local generation + publishing, fill `.dev.vars`:

```
OPENROUTER_API_KEY=sk-or-...
WORDPRESS_SITE_URL=https://your-site.com
WORDPRESS_USERNAME=your-wp-user
WORDPRESS_PASSWORD=xxxx xxxx xxxx xxxx   # WordPress → Users → Application Passwords
```

In production (deployed via Clawnify), all of these are injected automatically from your connected integrations — no keys in the app.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | Preact, TypeScript, Tailwind CSS v4, Vite |
| **Backend** | Hono (Cloudflare Worker) |
| **Database** | D1 (SQLite at the edge) |
| **Generation** | OpenRouter (`openai/gpt-4o-mini` by default; override via `SEO_MODEL`) |
| **Search data** | SerpAPI via Clawnify Integrations (`@clawnify/connections`), AI-estimated fallback |
| **Scheduling** | Clawnify managed queue |
| **Publishing** | WordPress REST API (Application Password) |
| **Icons** | Lucide |

Design follows the Clawnify Apps system — see `DESIGN.md`.

## Architecture

```
schema.sql          -- content_plans + posts
demo/seed.sql       -- fictional sample data for the Clawnify demo workspace
src/
  server/
    index.ts        -- Hono API: research, plans, posts, generate, publish, calendar, stats
    ai.ts           -- OpenRouter: article + idea generation + keyword classification
    research.ts     -- Keyword/competitor discovery seam (SerpAPI live + AI fallback)
    measure.ts      -- Live keyword rank tracking (reuses the SerpAPI seam)
    optimize.ts     -- SERP-grounded rewrite suggestions (reuses SerpAPI + OpenRouter)
    wordpress.ts    -- WordPress publish seam (credentials + REST)
    queue.ts        -- Clawnify managed-queue scheduling adapter
    db.ts           -- D1 adapter (@clawnify/db)
  client/
    app.tsx         -- Root component with router
    components/     -- sidebar, dashboard, pipeline, calendar, plans, composer
    hooks/          -- use-app (state + CRUD), use-router (pushState)
```

### API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/status` | WordPress + AI + live-research connection state |
| POST | `/api/research/keywords` | Seed → keyword ideas (`source: live \| ai`) |
| POST | `/api/research/competitors` | Seed → live ranking competitors + content gaps |
| POST | `/api/measure/rankings/refresh` | Check + persist live Google positions (bounded batch) |
| POST | `/api/optimize/suggest` | Article → apply-able, SERP-grounded improvements |
| GET/POST/PUT/DELETE | `/api/plans[/:id]` | Content plan CRUD |
| POST | `/api/ideas` | Article title ideas for a cluster |
| POST | `/api/generate` | Generate a full article draft |
| GET/POST/PUT/DELETE | `/api/posts[/:id]` | Article CRUD |
| GET | `/api/posts/calendar?month=YYYY-MM` | Articles grouped by day |
| POST | `/api/posts/:id/publish` | Publish now to WordPress |
| POST | `/api/internal/publish` | Scheduled delivery (queue → HMAC-verified) |
| GET | `/api/stats` | Pipeline stats |

## Deploy

```bash
npx clawnify deploy
```

## License

MIT

## Local-only review fixture (MVP work in progress)

This fork adds an approval gate and local WordPress draft staging. It requires
`ENABLE_LOCAL_PUBLISH=true` and a secret `LOCAL_WP_SITES` JSON array. Each entry
has `key`, `name`, `url`, `username`, and `password`. Only HTTP loopback hosts are
accepted; credentials are never returned by `/api/sites`. Example entries:

```json
[{"key":"site-a","name":"Site A","url":"http://127.0.0.1:8081","username":"editor","password":"application-password"},{"key":"site-b","name":"Site B","url":"http://127.0.0.1:8082","username":"editor","password":"application-password"}]
```

An editor selects a local site, saves the article, approves its current title,
body, and description, then stages it as a WordPress **draft**. A changed
revision needs new approval. Repeating a successful stage returns the saved URL;
retry after a failed stage updates the saved WordPress ID when one exists.

This remains a local-only workflow. Live SERP research requires the SerpAPI
broker; sourced AI synthesis requires `OPENROUTER_API_KEY`. No production
deployment is supported by this fixture plugin.

### Source and proxy workflow

Copy `.dev.vars.example` to `.dev.vars` for repeatable offline SERP and source
fixtures. The Research screen labels fixture results separately from live
provider results. Save an article, then add its URL as a fixture source; the
URL must match `CRAWL_FIXTURE` exactly. Live crawling requires an exact hostname
in `CRAWL_ALLOWED_HOSTS`, checks `robots.txt`, blocks redirects, caps response
size at 150 KB and rate limits each hostname to one request per minute. Do not
add a hostname unless its owner permits crawling. This is an operator allowlist;
The local proxy gateway re-resolves and pins public destination addresses for
each request. The default is no live crawl hosts.

Proxy URLs are encrypted in D1 using `PROXY_ENCRYPTION_KEY`, a base64-encoded
32-byte secret. The UI only displays the host and port. Live crawl requires
`PROXY_GATEWAY_URL`, `PROXY_GATEWAY_TOKEN`, and at least one healthy proxy;
failures cool down for ten minutes. There is no direct fallback.

`node --experimental-strip-types --test tests/*.test.mjs` runs the offline
source, proxy, and SEO heuristic tests. The SEO check is a local heuristic,
not a call to Rank Math. Approval requires a focus keyword in the title and at
least one stored source; schema and internal link findings are suggestions.

### Two real local WordPress sites

`tests/wordpress/compose.yml` defines two isolated WordPress databases and
loopback ports 8081 and 8082. Install WordPress in both containers and activate
`tests/wordpress/local-fixture.php` as a **must-use plugin** in each. This
fixture-only plugin enables Application Passwords on HTTP loopback and provides
an idempotent `/wp-json/open-seo/v1/schedule` endpoint. Do not install it on a
real site. Set each site application password in ignored `.dev.vars`, start
Wrangler, and run `node tests/wordpress/smoke.mjs`. The script verifies separate
URLs, future status, and repeat requests returning the same WordPress ID.
`tests/wordpress/start-local.sh` installs both disposable sites and places
application passwords in ignored `.dev.vars`. The multi-site test polls normal
page traffic so WP-Cron advances automatically without a manual cron command.

The disposable two-site integration result and UI captures are in
`artifacts/integration.md`. The local fixture plugin emits Article JSON-LD on
scheduled posts. The source-synthesis action sends up to five saved excerpts
and URLs to the configured OpenRouter model; it returns 503 when no AI key is
present, so no model output was verified in the offline test.


### Proxy gateway and multi-site local workflow

Live source requests now require an authenticated local gateway and an eligible
imported proxy. The Worker never falls back to direct fetch. The local gateway
in `tests/proxy/gateway.mjs` resolves every destination address, rejects any
private or reserved answer, pins an approved IP in the proxy CONNECT request,
validates TLS for the original hostname, and returns redirects for the Worker
to reject. It also validates proxy DNS before connecting. Its test-only proxy
map is passed by the integration test and is absent from the CLI server.
`node --experimental-strip-types --test tests/proxy/integration.test.mjs` uses
two controlled proxies and a controlled TLS origin to verify rotation, failure
cooldown, redirect rejection, mixed DNS answer rejection, and secret masking.
The gateway is a local fixture, not a production egress service.

A single article now has a `post_targets` row per selected site. Each row keeps
its own approval revision, WordPress ID and URL, schedule, delivery state and
error. The app shows per-site status and retries failed targets without
resubmitting a successful target. Use `tests/wordpress/start-local.sh` to start
two disposable sites and write ignored `.dev.vars`, then run Wrangler and
`node tests/wordpress/multi-site.test.mjs`. That test stops site B for the
first delivery, restarts it for retry, verifies a single WordPress post per
site and polls ordinary home-page requests after the due time. It never invokes
`wp cron event run`; WordPress WP-Cron is request-driven, so a site with no
traffic needs a system cron or platform scheduler in real operation.
