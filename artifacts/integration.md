# Local integration evidence — 2026-12-18 UTC

Origin: `tranminh1236/seo-multisite`; all WordPress traffic was HTTP loopback.
Disposable Docker containers: `haddock-wp-a` on 127.0.0.1:8081, `haddock-wp-b`
on 127.0.0.1:8082, separate MySQL databases `wp_a` and `wp_b`.

- Offline SERP fixture for `wordpress seo` returned one labelled fixture result.
- Article 1 saved `https://example.org/story` fixture source, passed approval,
  scheduled on site a as WordPress post 8; retry returned post 8.
- Article 2 did the same on site b as WordPress post 8; retry returned post 8.
  IDs are per-site; URLs have distinct ports.
- At 2026-12-18T02:55:03Z, both posts were `future`. After the due time,
  `wp cron event run --due-now` yielded `publish_future_post`; both became
  `publish` per WP-CLI. `/api/posts/1/refresh-wp-status` returned
  `http://127.0.0.1:8081/wordpress-seo-local-fixture-a/` and `/api/posts/2/...`
  returned `http://127.0.0.1:8082/wordpress-seo-local-fixture-b/`, both
  `published`.
- Published site a page rendered Article JSON-LD from the local fixture plugin.
- Repeatable `node tests/wordpress/smoke.mjs` passed on both sites with new
  article and WP IDs, future status and idempotent retries.
- `node --experimental-strip-types --test tests/*.test.mjs`: 9 passed.
- `npx tsc --noEmit`, `npm run build`, `git diff --check`: passed.
- Duplicate URL returned 409; missing `OPENROUTER_API_KEY` returned 503 for
  sourced synthesis. Live SERP and AI output were not exercised.

UI screenshots: `artifacts/research-ui.png`, `artifacts/composer-ui.png`,
`artifacts/review-ui.png`.

Remaining gaps: crawler uses exact host allowlist but DNS rebinding requires a
trusted egress layer; robots handling covers basic wildcard rules; proxy pool is
not wired to crawler egress; Rank Math plugin itself is not called. Fixture
WordPress scheduling is local only. No production deployment or real-site post.
