# Video research

Run `npx wrangler d1 execute open-seo-db --local --file=schema.sql` **before tests or local dev**. The idempotent `video_references` table works on both a fresh D1 and a PR #2 database. For deployed D1, apply `schema.sql` to the intended database before opening this version; this task does not deploy.

Set `YOUTUBE_API_KEY` as a Worker secret after enabling YouTube Data API v3 in a Google Cloud project. `search.list` matches a keyword and optional `publishedAfter`; `videos.list` supplies view, like and comment counts. Search and statistics can each fail separately; the UI reports these errors. Results are ranked locally by view count among returned matches, breaking ties by publication date. This is **not** a YouTube-published trending chart, and the API can return incomplete results when combining orders and dates. Search uses the official API directly; the existing proxy pool is for crawling and is not used for authenticated platform APIs.

TikTok Research API requires an approved eligible non-commercial research project. Ordinary developer credentials and Display API `video.list` do not authorize arbitrary public keyword search. TikTok live search therefore reports unavailable. No TikTok content is scraped. The offline fixture mode has a prominent label and cannot be saved. No video bytes are downloaded, transformed, uploaded or published.

References retain canonical original URL, platform ID, title, channel, publish and fetch timestamps, counts, keyword, and scoring criterion. `(platform, external_id)` prevents duplicates; another save updates observations. Saved references load from D1 after page reload.

Official documentation: [YouTube search.list](https://developers.google.com/youtube/data/reference/rest/v3/search/list), [YouTube videos.list](https://developers.google.com/youtube/data/reference/rest/v3/videos/list), [TikTok Research API FAQ](https://developers.tiktok.com/docs/en/research-api-faq), [TikTok Display API scopes](https://developers.tiktok.com/docs/en/tiktok-api-scopes).

Local verification: initialize schema first, run `npx tsc --noEmit`, `npm run build`, and the API checks in `tests/videos.mjs`. Live results require the key and network access; fixture responses are for deterministic tests only.
