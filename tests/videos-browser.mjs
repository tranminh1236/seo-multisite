import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';

const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try {
  // Each run gets fresh browser storage. Delay the entry module to exercise slow startup.
  const page=await browser.newPage({viewport:{width:1440,height:900}});
  await page.route('**/src/client/main.tsx*',async route=>{
    await new Promise(resolve=>setTimeout(resolve,1200));
    await route.continue();
  });
  await page.route('**/api/**',async route=>{
    const u=new URL(route.request().url());
    await route.continue({url:'http://127.0.0.1:8798'+u.pathname+u.search});
  });
  await page.goto('http://localhost:5174/videos');
  const continueButton=page.getByRole('button',{name:'Continue to SEO'});
  await continueButton.waitFor({state:'visible'});
  await continueButton.click();
  await continueButton.waitFor({state:'hidden'});

  const keyword=page.locator('input[list="video-keywords"]');
  const search=page.getByRole('button',{name:'Search',exact:true});
  await keyword.waitFor({state:'visible'});
  await keyword.fill('chrome');
  await search.waitFor({state:'visible'});
  await page.waitForFunction(()=>{
    const input=document.querySelector('input[list="video-keywords"]');
    const button=[...document.querySelectorAll('button')].find(x=>x.textContent?.trim()==='Search');
    return input?.value==='chrome' && button && !button.disabled;
  });
  assert.equal(await keyword.inputValue(),'chrome');
  assert.equal(await search.isEnabled(),true);
  await search.click();
  await page.getByRole('button',{name:'Save reference'}).waitFor();
  await page.getByRole('button',{name:'Save reference'}).click();
  await page.getByText('Mock SEO video').last().waitFor();
  await page.reload();
  if(await continueButton.isVisible()) {
    await continueButton.click();
    await continueButton.waitFor({state:'hidden'});
  }
  await page.getByText('Mock SEO video').last().waitFor();
  await page.getByRole('textbox',{name:'Keyword filter'}).fill('chrome');
  await page.getByText('Mock SEO video').last().waitFor();
  await page.getByRole('combobox',{name:'Platform filter'}).selectOption('tiktok');
  await page.getByText('Mock SEO video').waitFor({state:'hidden'});
  await page.getByRole('combobox',{name:'Platform filter'}).selectOption('youtube');
  await page.getByText('Mock SEO video').last().waitFor();
  await page.screenshot({path:'artifacts/video/dashboard-review.png',fullPage:true});
  assert.match(await page.locator('body').innerText(),/YouTube API/);
  console.log('Chrome slow startup, search, save, reload, filters and source label passed');
} finally {
  await browser.close();
}
