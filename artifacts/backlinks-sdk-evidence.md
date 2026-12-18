# Backlinks and local SDK evidence

Base: PR #1 commit `559abbfd7ce8f92949935566a37e8fe05f152d53`; separate branch.

- `npx tsc --noEmit` and `npm run build`: pass.
- `node tests/seo.test.mjs`, `node tests/proxies.test.mjs`, `node tests/crawl.test.mjs`, `node tests/offline-adapters.mjs`, `node tests/proxy/integration.test.mjs`: pass.
- Local D1 schema applied; Worker on port 8799 with two isolated registered WordPress fixtures on ports 8081 and 8082. No site publishing endpoint was called.
- npm tarball installed from `npm pack ./packages/npm` into a separate local consumer. PHP package installed by Composer path repository with `symlink:false` into the same consumer.
- npm and PHP each created a draft for site A and site B. Repeating each idempotency key returned the same post ID. A different payload with the same key returned 409. Site B could not read site A's post; site A and B could use the same key without collision.
- Backlink API created, checked, edited and deleted a record. Duplicate returned 409; off-site source URL returned 400. Checking an absent link returned `missing` and made no write to either WordPress site.
- UI loaded `/backlinks` in headless Chrome; screenshot: `artifacts/backlinks-ui.png`.

Limits: SDK API handles draft creation and retrieval only. Approval and scheduling stay in the existing dashboard. Link checks read only the registered local source page and detect exact target URLs in anchor hrefs; they do not publish links or crawl external hosts. The full two-site scheduling fixture was not rerun because it requires AI synthesis credentials and waits for scheduled publication.
