# Video research

Initialize the target D1 with `npx wrangler d1 execute open-seo-db --local --file=schema.sql` **before tests or local dev**. `schema.sql` is idempotent on a fresh database and a PR #2 database. The old `video_references` table is deliberately quarantined: its rows were saved from untrusted client metadata and cannot be retroactively verified. The new `video_verified_references` table is the only saved view. `/api/videos/status` reports the legacy row count so an operator can review it separately.

## Sources and ranking

Set `YOUTUBE_API_KEY` as a Worker secret after enabling YouTube Data API v3. The official `search.list` returns the first 25 relevance results for the keyword; `videos.list` supplies statistics. Each accepted result is checked for a valid YouTube ID, URL, timestamps and counts, then stored with a random one-hour server token. Saving accepts only that token and reads metadata from D1. Client-supplied `live` labels or metadata cannot be saved. The UI reports API failures separately. The ranking is local by views, then publication time, **within those 25 results**, never a global YouTube trend.

TikTok Research API is restricted to approved eligible non-commercial research projects, so this commercial SEO tool does not call it. Display API lists an authorized account's videos and does not offer arbitrary public keyword search. Users may import a JSON array of metadata they have permission to use. The server validates TikTok's original URL and numeric video ID, preserving the real `@handle` in the URL even if the display channel name differs. Imports are always labeled `user_import`; they can be searched, locally ranked and filtered by keyword, platform and publication window. They are not direct platform search or verified live statistics. No video media is downloaded, remade or published. The existing proxy pool is for crawling and is not used for official authenticated API requests or metadata import.

Every import record needs `platform`, `external_id`, `url`, `title`, `channel`, `published_at` (UTC ISO timestamp), `keyword`, `views`, `likes` and `comments`. Counts must be nonnegative safe integers. Search filters support 7, 30 and 90 days. Saved references show publication and fetch dates and deduplicate by platform, ID and source.

Official docs: [YouTube search.list](https://developers.google.com/youtube/data/reference/rest/v3/search/list), [YouTube videos.list](https://developers.google.com/youtube/data/reference/rest/v3/videos/list), [TikTok Research API FAQ](https://developers.tiktok.com/docs/en/research-api-faq), [TikTok Display API](https://developers.tiktok.com/docs/en/display-api-overview).

## Local verification

Run the schema command above first. Then `npx tsc --noEmit`, `npm run build`, and the mock upstream API and Chrome tests in `tests/videos.mjs`, `tests/videos-upstream.mjs` and `tests/videos-browser.mjs`. The isolated upstream URL override accepts only a loopback `/youtube/v3` endpoint. No paid platform call is made in tests. `artifacts/video/dashboard-review.png` records the saved view after Chrome search, save, reload and filter.
