import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';

const pages = new Map();
const startSite = port => new Promise(resolve => {
  const server = http.createServer((req,res) => {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(pages.get(`${port}${req.url}`) || '<html><body>Empty</body></html>');
  }).listen(port,'127.0.0.1',()=>resolve(server));
});
const sites = [
  {key:'a',name:'A',url:'http://127.0.0.1:18081',username:'fixture',password:'fixture'},
  {key:'b',name:'B',url:'http://127.0.0.1:18082',username:'fixture',password:'fixture'},
];
const a = await startSite(18081), b = await startSite(18082);
const worker = spawn('npx',['wrangler','dev','--port','8800','--var','ENABLE_LOCAL_PUBLISH:true','--var',`LOCAL_WP_SITES:${JSON.stringify(sites)}`],{stdio:'pipe'});
let log = '';
worker.stdout.on('data',d=>log+=d);
worker.stderr.on('data',d=>log+=d);
const base = 'http://127.0.0.1:8800';
async function call(method,path,body) {
  const response = await fetch(base+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  return {status:response.status,data:await response.json()};
}
try {
  let ready = false;
  for (let i=0;i<80;i++) {
    if (worker.exitCode !== null) throw new Error(log);
    try { const r=await fetch(base+'/api/sites'); if(r.ok){ready=true;break;} } catch {}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  if (!ready) throw new Error(`Worker did not start: ${log}`);
  const target='http://127.0.0.1:18082/target';
  const cases = [
    ['comment','<!-- <a href="'+target+'">fake</a> -->','missing'],
    ['script','<script>const x=\'<a href="'+target+'">fake</a>\'</script>','missing'],
    ['protocol-relative','<a href="//127.0.0.1:18082/target">real</a>','verified'],
    ['absolute','<a href="'+target+'">real</a>','verified'],
    ['relative','<a href="../target">same site</a>','missing'],
    ['absent','<a href="/elsewhere">other</a>','missing'],
  ];
  for (const [name,html,expected] of cases) {
    const path=`/cases/${name}/page`;
    pages.set(`18081${path}`,`<html><body>${html}</body></html>`);
    const created=await call('POST','/api/backlinks',{source_site:'a',source_url:`http://127.0.0.1:18081${path}`,target_site:'b',target_url:target,anchor:'fixture'});
    assert.equal(created.status,201,JSON.stringify(created));
    const result=await call('POST',`/api/backlinks/${created.data.id}/check`);
    assert.equal(result.status,200,JSON.stringify(result));
    assert.equal(result.data.status,expected,`${name}: ${JSON.stringify(result.data)}`);
    await call('DELETE',`/api/backlinks/${created.data.id}`);
  }
  const forbidden=await call('POST','/api/backlinks',{source_site:'a',source_url:'http://example.com/',target_site:'b',target_url:target,anchor:'bad'});
  assert.equal(forbidden.status,400);
  console.log('Backlink HTML parser API regression passed');
} finally {
  worker.kill(); a.close(); b.close();
}
