# Proxy and one-article multisite evidence — 2026-12-18 UTC

All credentials and gateway tokens are omitted. These are disposable local fixtures.

## Proxy gateway

`node --experimental-strip-types --test tests/proxy/integration.test.mjs` passed.
Two controlled HTTP CONNECT proxies and one controlled TLS origin were used.
Proxy A failed its initial CONNECT, was marked unavailable, and proxy B served
robots.txt and the article. A subsequent request skipped A during cooldown.
After A was marked eligible again, round-robin selection used A. A redirect to
an internal URL was returned to the Worker and blocked. The gateway rejected an
IP-literal target and a mixed DNS answer containing a private address. An
unauthenticated gateway request returned 403. Stored proxy URLs are AES-GCM
encrypted; API/UI expose masked host and port only. Live Worker source fetch
calls the gateway for both robots.txt and HTML; it has no direct fallback.

## One article, two WordPress sites

`tests/wordpress/start-local.sh` provisioned two isolated WordPress containers
on 127.0.0.1:8081 and 127.0.0.1:8082 with separate MySQL databases.
`node tests/wordpress/multi-site.test.mjs` passed with **one app article ID 6**:

| Step | Site A | Site B |
| --- | --- | --- |
| First schedule | WP post 7, `future` | Container stopped; network error recorded |
| Retry | Existing WP post 7 reused | WP post 7 created, `future` |
| Due time | `published` | `published` |
| Final URL | `http://127.0.0.1:8081/wordpress-seo-shared-article-fixture-2/` | `http://127.0.0.1:8082/wordpress-seo-shared-article-fixture-2/` |

The test asserted one post with the external idempotency key on each site.
It polled ordinary home-page requests after the due time; it did not invoke
`wp cron event run`. The local plugin routes WP-Cron's internal loopback call
to port 80 inside each container; Apache logs confirmed `POST /wp-cron.php`.
WP-Cron remains request-driven, so an idle site requires a system scheduler for
strict timing. Screenshot: `artifacts/one-article-two-sites.png`.

## Offline provider behavior

`node tests/offline-adapters.mjs` passed: fixture SERP returned a labelled
fixture result, live SERP without broker returned `{live:false}`, and keyword
expansion without an AI key returned 502. Sourced synthesis without
`OPENROUTER_API_KEY` returns 503. No Claude, live provider, or production site
was used. Rank Math remains a reference for local SEO heuristics only.
