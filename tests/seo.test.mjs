import test from 'node:test';
import assert from 'node:assert/strict';
import { auditSeo } from '../src/server/seo.ts';
test('SEO audit blocks missing focus keyword and source, then reports suggestions',()=>{
  const post={title:'A useful guide to WordPress SEO for beginners',keyword:'WordPress SEO',meta_description:'Learn WordPress SEO with a practical guide covering setup, content, technical checks, and common questions for beginners.',content_html:'<h2>WordPress SEO setup</h2><p>WordPress SEO basics help beginners plan useful pages.</p>'};
  assert.ok(auditSeo(post).some(i=>i.code==='sources'&&i.severity==='error'));
  const issues=auditSeo(post,['https://example.org/story']);
  assert.ok(!issues.some(i=>i.severity==='error'));
  assert.ok(issues.some(i=>i.code==='schema'));
});
