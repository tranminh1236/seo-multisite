# PR #1 second rereview fixes — 2026-12-18

- `node tests/wordpress/multi-site.test.mjs`: pass. A scheduled while B was offline; B recovered after restart, A reused post ID 17, B created post ID 13, both published after the due time with one keyed post per site.
- `node tests/wordpress/lost-response.mjs`: pass. Fixture saved a future post then returned an error. The local state became `schedule_failed`; retry looked up the external key, matched the approved fingerprint and due time, and adopted the same WP post ID 18. WordPress had one keyed post.
- `node tests/wordpress/bulk-browser.mjs`: pass in Chrome against the two local WordPress containers. With B offline, the Publish page showed errors for both approved articles. After B restarted, retry scheduled only B; A stayed approved and the unapproved article stayed draft. Reload showed distinct B due times. Screenshot: `artifacts/review-bulk-reload.png`.
- `node tests/wordpress/review-regression.mjs`: pass. An edit during B outage returned 409, retry cancelled both futures, reapproval reused A/B IDs 21/19, revocation left both WP posts draft through all due times.
- `node tests/wordpress/operation-race.mjs`: pass. Concurrent edit/schedule and delete/schedule left no future WP post.
- `node --test tests/crawl.test.mjs tests/proxies.test.mjs tests/seo.test.mjs tests/proxy/integration.test.mjs`: 10/10 pass.
- `node tests/browser-preview.mjs`, `npx tsc --noEmit`, `npm run build`, `git diff --check`: pass.

These were disposable local WordPress fixtures; no remote or production site was touched.
