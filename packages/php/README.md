# Composer SDK

Install from a local path repository in the consuming project's `composer.json`:

```json
{"repositories":[{"type":"path","url":"../seo-multisite/packages/php","options":{"symlink":false}}],"require":{"open-seo/multisite-sdk":"0.1.0"}}
```

Run `composer install`, then:

```php
$client = new OpenSeo\Client('http://localhost:8787', 'site-a', getenv('SEO_SITE_TOKEN'));
$draft = $client->createDraft(['title'=>'Example','content_html'=>'<p>Draft</p>'], 'unique-request-001');
var_dump($client->getPost($draft['id']));
```

Create site-specific tokens in `SDK_SITE_TOKENS` and retry with the same idempotency key. The API only creates drafts; approval and scheduling remain in the dashboard.
