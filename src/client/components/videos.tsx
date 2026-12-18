import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';
import { Page } from './ui';
type Video = { platform:string; external_id:string; url:string; title:string; channel:string; published_at:string; views:number; likes:number; comments:number; fetched_at:string; keyword:string; source:string };
type Result = {source:string;criteria:string;items:Video[];errors:string[]};
export function Videos() {
  const [keywords,setKeywords]=useState<string[]>([]);
  const [keyword,setKeyword]=useState('');
  const [platform,setPlatform]=useState('all');
  const [period,setPeriod]=useState('all');
  const [mode,setMode]=useState('live');
  const [result,setResult]=useState<Result|null>(null);
  const [saved,setSaved]=useState<Video[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const refresh=()=>api<Video[]>('GET','/api/videos/saved').then(setSaved).catch(e=>setError(e.message));
  useEffect(()=>{api<{keyword:string}[]>('GET','/api/videos/keywords').then(rows=>setKeywords(rows.map(r=>r.keyword))).catch(e=>setError(e.message));refresh()},[]);
  const search=async()=>{setBusy(true);setError('');try{setResult(await api<Result>('GET',`/api/videos/search?${new URLSearchParams({keyword,platform,period,mode})}`))}catch(e){setError((e as Error).message)}finally{setBusy(false)}};
  const save=async(v:Video)=>{try{await api('POST','/api/videos/saved',v);await refresh()}catch(e){setError((e as Error).message)}};
  return <Page title="Video research"><div class="card p-5 space-y-4">
    <p class="text-sm text-muted">Search references only. Ranking is calculated locally by views among keyword matches; it is not a TikTok or YouTube published trend.</p>
    <div class="flex flex-wrap gap-3 items-end"><label class="field flex-1 min-w-48"><span>Shared keyword</span><input class="input" list="video-keywords" value={keyword} onInput={e=>setKeyword((e.target as HTMLInputElement).value)} /></label><datalist id="video-keywords">{keywords.map(k=><option value={k}/>)}</datalist>
    <label class="field"><span>Platform</span><select class="input" value={platform} onChange={e=>setPlatform((e.target as HTMLSelectElement).value)}><option value="all">All</option><option value="youtube">YouTube</option><option value="tiktok">TikTok</option></select></label>
    <label class="field"><span>Published</span><select class="input" value={period} onChange={e=>setPeriod((e.target as HTMLSelectElement).value)}><option value="all">Any time</option><option value="7d">7 days</option><option value="30d">30 days</option><option value="90d">90 days</option></select></label>
    <label class="field"><span>Source</span><select class="input" value={mode} onChange={e=>setMode((e.target as HTMLSelectElement).value)}><option value="live">Live API</option><option value="fixture">Offline fixture</option></select></label>
    <button class="btn btn-primary" disabled={!keyword.trim()||busy} onClick={search}>Search</button></div>
    {error&&<p role="alert" class="text-sm text-danger">{error}</p>}
    {result&&<><p class="text-sm">{result.source==='fixture'?'OFFLINE FIXTURE — sample data, not live':'Live API'} · {result.criteria}</p>{result.errors.map(x=><p role="alert" class="text-sm text-warning">{x}</p>)}<div class="overflow-x-auto"><table class="tbl"><thead><tr><th>#</th><th>Video</th><th>Platform</th><th>Channel</th><th>Published</th><th>Views</th><th>Likes</th><th>Comments</th><th></th></tr></thead><tbody>{result.items.map((v,i)=><tr key={v.platform+v.external_id}><td>{i+1}</td><td><a href={v.url} target="_blank" rel="noreferrer">{v.title}</a></td><td>{v.platform}</td><td>{v.channel}</td><td>{v.published_at.slice(0,10)}</td><td>{v.views.toLocaleString()}</td><td>{v.likes.toLocaleString()}</td><td>{v.comments.toLocaleString()}</td><td>{v.source==='live'&&<button class="btn btn-secondary" onClick={()=>save(v)}>Save reference</button>}</td></tr>)}</tbody></table></div></>}
  </div><section class="mt-5"><h2 class="text-lg font-semibold">Saved references ({saved.length})</h2><div class="card overflow-x-auto"><table class="tbl"><thead><tr><th>Video</th><th>Platform</th><th>Keyword</th><th>Channel</th><th>Views</th><th>Fetched</th><th>Ranking criteria</th></tr></thead><tbody>{saved.map(v=><tr key={v.platform+v.external_id}><td><a href={v.url} target="_blank" rel="noreferrer">{v.title}</a></td><td>{v.platform}</td><td>{v.keyword}</td><td>{v.channel}</td><td>{v.views.toLocaleString()}</td><td>{v.fetched_at}</td><td>Views descending, local</td></tr>)}</tbody></table></div></section></Page>;
}
