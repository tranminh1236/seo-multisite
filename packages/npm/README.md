# npm SDK

Install a local tarball with `npm pack ./packages/npm` then `npm install ./open-seo-multisite-sdk-0.1.0.tgz`.

```js
import {OpenSeoClient} from '@open-seo/multisite-sdk';
const client = new OpenSeoClient({baseUrl:'http://localhost:8787',site:'site-a',token:process.env.SEO_SITE_TOKEN});
const draft = await client.createDraft({title:'Example',content_html:'<p>Draft</p>'},'unique-request-001');
console.log(await client.getPost(draft.id));
```

`SDK_SITE_TOKENS` maps registered site keys to distinct tokens (at least 24 characters). The SDK creates drafts only; approval and scheduling remain dashboard actions. Reuse the same idempotency key on retries.
