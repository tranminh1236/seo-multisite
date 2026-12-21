import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {execFileSync} from 'node:child_process';
const base=process.env.OPEN_SEO_BASE || 'http://127.0.0.1:8787';
const ui=process.env.OPEN_SEO_UI || 'http://127.0.0.1:5173';
const call=async(method,path,body)=>{const response=await fetch(base+path,{method,headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});assert.ok(response.ok,`${path} ${response.status}`);return response.json()};
const make=async(title,approve)=>{const p=await call('POST','/api/posts',{title,keyword:'WordPress SEO',meta_description:'Bulk scheduling browser fixture with local WordPress and source attribution.',content_html:'<h2>WordPress SEO</h2><p>Bulk <a href="https://example.org/story">source</a>.</p>',site_keys:['a','b']});await call('POST',`/api/posts/${p.id}/sources`,{url:'https://example.org/story',mode:'fixture'});if(approve)await call('POST',`/api/posts/${p.id}/approve`);return p.id};
const a=await make('WordPress SEO Bulk approved A',true), b=await make('WordPress SEO Bulk approved B',true), draft=await make('WordPress SEO Bulk unapproved',false);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
 const page=await browser.newPage();await page.goto(`${ui}/publish`);await page.getByText('Schedule approved articles').waitFor();
 await page.getByLabel('WordPress site').selectOption('b');
 const start=new Date(Date.now()+3*86400000);const value=`${start.getFullYear()}-${String(start.getMonth()+1).padStart(2,'0')}-${String(start.getDate()).padStart(2,'0')}T10:00`;
 await page.getByLabel('Start date').fill(value);
 execFileSync('docker',['container','stop','haddock-wp-b'],{stdio:'ignore'});
 await page.getByRole('button',{name:'Schedule approved'}).evaluate(el=>el.click());
 await page.getByRole('alert').getByText(/Bulk approved A/).waitFor();
 const errors=await page.getByRole('alert').innerText();assert.match(errors,/Bulk approved A/);assert.match(errors,/Bulk approved B/);
 execFileSync('docker',['container','start','haddock-wp-b'],{stdio:'ignore'});
 await page.getByRole('button',{name:'Schedule approved'}).evaluate(el=>el.click());
 await page.waitForTimeout(1000);await page.reload();
 const pa=await call('GET',`/api/posts/${a}`),pb=await call('GET',`/api/posts/${b}`),pd=await call('GET',`/api/posts/${draft}`);
 assert.equal(pa.targets.find(t=>t.site_key==='b').delivery_state,'scheduled');assert.equal(pb.targets.find(t=>t.site_key==='b').delivery_state,'scheduled');
 assert.equal(pd.targets.find(t=>t.site_key==='b').delivery_state,'draft');
 assert.equal(pa.targets.find(t=>t.site_key==='a').delivery_state,'approved');
 await page.getByText('Bulk approved A · b').waitFor();
 await page.screenshot({path:'artifacts/review-bulk-reload.png',fullPage:true});
 console.log(JSON.stringify({approved:[a,b],unapproved:draft,firstErrors:errors,reloadedB:[pa.targets.find(t=>t.site_key==='b').scheduled_at,pb.targets.find(t=>t.site_key==='b').scheduled_at]}));
} finally {await browser.close();for(const id of [a,b,draft]){await call('POST',`/api/posts/${id}/revoke-approval`).catch(()=>{});await call('DELETE',`/api/posts/${id}`).catch(()=>{})}}
