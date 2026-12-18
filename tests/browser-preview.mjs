import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const api=process.env.OPEN_SEO_BASE || 'http://127.0.0.1:8787';
const ui=process.env.OPEN_SEO_UI || 'http://127.0.0.1:5173';
const malicious='<p>Safe text</p><script>window.__xss=1</script><img src=x onerror="window.__xss=2"><a href="javascript:alert(1)" onclick="window.__xss=3">unsafe</a>';
const response=await fetch(`${api}/api/posts`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:'Preview fixture',keyword:'preview',content_html:malicious})});
assert.equal(response.status,201);const post=await response.json();
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
  const page=await browser.newPage();
  await page.goto(`${ui}/compose/${post.id}`);
  await page.getByRole('button',{name:'Continue to SEO'}).click().catch(()=>{});
  await page.locator('.article-prose').waitFor();
  const result=await page.evaluate(async()=>{
    const {sanitizeHtml}=await import('/src/client/sanitize.ts');
    return { flag:window.__xss||0, preview:document.querySelector('.article-prose')?.innerHTML, extra:sanitizeHtml('<svg onload="alert(1)"></svg><a href="javascript:alert(1)">unsafe</a>'), csp:document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content };
  });
  assert.equal(result.flag,0);assert.equal(result.preview,'<p>Safe text</p><a>unsafe</a>');assert.equal(result.extra,'<a>unsafe</a>');assert.match(result.csp,/script-src 'self'/);
  console.log('Browser preview sanitizer and CSP passed');
} finally {await browser.close();await fetch(`${api}/api/posts/${post.id}`,{method:'DELETE'});}
