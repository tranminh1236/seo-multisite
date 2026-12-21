-- Topical content plans (clusters) — the SEO strategy layer. A plan groups
-- articles around a pillar topic + target audience so Produce can expand it
-- into many people-first articles that build topical authority.
CREATE TABLE IF NOT EXISTS content_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,               -- cluster / pillar topic
  keyword TEXT NOT NULL DEFAULT '', -- primary target keyword
  audience TEXT NOT NULL DEFAULT '',-- who it's for (intent / tone steer)
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

-- Articles (core entity). Drafted by AI (Produce), scheduled and then
-- auto-published to the connected WordPress site (Publish). One row → one
-- WordPress post.
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER REFERENCES content_plans(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  keyword TEXT NOT NULL DEFAULT '',        -- target keyword for this article
  meta_description TEXT NOT NULL DEFAULT '',
  content_html TEXT NOT NULL DEFAULT '',   -- article body as semantic HTML
  status TEXT NOT NULL DEFAULT 'draft',    -- draft | scheduled | published | failed
  scheduled_at TEXT,
  published_at TEXT,
  -- Clawnify queue job that will fire this article at scheduled_at (if any),
  -- stored so we can cancel/replace it on reschedule or unschedule.
  queue_job_id TEXT,
  -- WordPress publish result.
  wp_post_id INTEGER,
  published_url TEXT,
  error TEXT,
  -- Measure: latest live Google position of the connected site for this
  -- article's keyword (1-10 = page 1; NULL after a check = not in top 10).
  -- rank_checked_at NULL = never checked; non-NULL = last live SerpAPI lookup.
  rank INTEGER,
  rank_checked_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_posts_status ON posts(status);
CREATE INDEX IF NOT EXISTS idx_posts_scheduled ON posts(scheduled_at);
CREATE INDEX IF NOT EXISTS idx_posts_plan ON posts(plan_id);

-- Local-only multisite review workflow. Credentials stay in Worker secrets.
CREATE TABLE IF NOT EXISTS site_posts (
  post_id INTEGER PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  site_key TEXT NOT NULL,
  approved_at TEXT,
  content_fingerprint TEXT NOT NULL,
  wp_post_id INTEGER,
  published_url TEXT,
  delivery_state TEXT NOT NULL DEFAULT 'draft',
  last_error TEXT,
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_site_posts_site ON site_posts(site_key);
CREATE TABLE IF NOT EXISTS article_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  excerpt TEXT NOT NULL DEFAULT '',
  fetched_at TEXT DEFAULT (datetime('now')),
  UNIQUE(post_id, url)
);

CREATE TABLE IF NOT EXISTS crawl_hosts (
  hostname TEXT PRIMARY KEY,
  last_fetched_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_article_sources_url ON article_sources(post_id, url);
CREATE TABLE IF NOT EXISTS proxy_pool (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  encrypted_url TEXT NOT NULL,
  masked_url TEXT NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  cooldown_until TEXT,
  last_checked_at TEXT,
  last_error TEXT
);
CREATE TABLE IF NOT EXISTS source_fingerprints (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  PRIMARY KEY(post_id, content_hash)
);

CREATE TABLE IF NOT EXISTS proxy_cursor (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  last_id INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO proxy_cursor (id, last_id) VALUES (1, 0);
-- One approved article revision can be delivered independently to many sites.
CREATE TABLE IF NOT EXISTS post_targets (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  site_key TEXT NOT NULL,
  approved_at TEXT,
  content_fingerprint TEXT NOT NULL DEFAULT '',
  wp_post_id INTEGER,
  published_url TEXT,
  delivery_state TEXT NOT NULL DEFAULT 'draft',
  scheduled_at TEXT,
  last_error TEXT,
  updated_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (post_id, site_key)
);
INSERT OR IGNORE INTO post_targets (post_id, site_key, approved_at, content_fingerprint, wp_post_id, published_url, delivery_state, last_error, updated_at)
SELECT post_id, site_key, approved_at, content_fingerprint, wp_post_id, published_url, delivery_state, last_error, updated_at FROM site_posts;
CREATE TABLE IF NOT EXISTS post_operation_locks (
  post_id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backlinks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_site TEXT NOT NULL,
  source_url TEXT NOT NULL,
  target_site TEXT NOT NULL,
  target_url TEXT NOT NULL,
  anchor TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned',
  checked_at TEXT,
  last_error TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  UNIQUE(source_site, source_url, target_site, target_url)
);
CREATE TABLE IF NOT EXISTS sdk_requests (
  site_key TEXT NOT NULL,
  request_key TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  PRIMARY KEY(site_key,request_key)
);

-- Video references are metadata and original links only. Safe to run again on PR #2 D1 or a fresh D1.
CREATE TABLE IF NOT EXISTS video_references (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL CHECK(platform IN ('youtube','tiktok')),
  external_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  channel TEXT NOT NULL,
  published_at TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  fetched_at TEXT NOT NULL,
  keyword TEXT NOT NULL,
  score REAL NOT NULL,
  criteria TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source='live'),
  saved_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(platform,external_id)
);

-- Server issued search references. Old video_references remain quarantined because client-supplied "live" rows cannot be verified.
CREATE TABLE IF NOT EXISTS video_search_tokens (
 token TEXT PRIMARY KEY, platform TEXT NOT NULL, external_id TEXT NOT NULL, url TEXT NOT NULL,
 title TEXT NOT NULL, channel TEXT NOT NULL, published_at TEXT NOT NULL,
 views INTEGER NOT NULL, likes INTEGER NOT NULL, comments INTEGER NOT NULL,
 fetched_at TEXT NOT NULL, keyword TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS video_verified_references (
 id INTEGER PRIMARY KEY AUTOINCREMENT, platform TEXT NOT NULL, external_id TEXT NOT NULL,
 url TEXT NOT NULL, title TEXT NOT NULL, channel TEXT NOT NULL, published_at TEXT NOT NULL,
 views INTEGER NOT NULL, likes INTEGER NOT NULL, comments INTEGER NOT NULL,
 fetched_at TEXT NOT NULL, keyword TEXT NOT NULL, criteria TEXT NOT NULL,
 source TEXT NOT NULL CHECK(source IN ('youtube_api','user_import')),
 saved_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(platform,external_id,source)
);
