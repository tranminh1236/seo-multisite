# PR #1 review fix evidence (2026-12-18)

- `npx tsc --noEmit`: pass.
- `npm run build`: pass.
- `node --test tests/crawl.test.mjs tests/proxies.test.mjs tests/seo.test.mjs tests/proxy/integration.test.mjs`: 10/10 pass.
- `node tests/browser-preview.mjs`: preview sanitizer and CSP passed.
- `node tests/wordpress/operation-race.mjs`: simultaneous schedule/edit returned 200/409; WordPress remained draft; simultaneous schedule/delete returned 404/200; no future post remained.
- `node tests/wordpress/review-regression.mjs`: two disposable WordPress sites. Site B stopped during revision cancellation; edit returned 409 and original article stayed intact. After restart, retry cancelled both future posts and saved revision. Reapproval and reschedule reused site A post 14 and site B post 10. Revocation cancelled both. Polling both sites through all four due times showed both WordPress posts still draft. Local article was then deleted.
- Reloaded editor and calendar screenshots showing separate site times: `artifacts/review-editor-times.png`, `artifacts/review-calendar-times.png`.

No production or remote WordPress was used.
