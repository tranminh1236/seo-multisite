import { Hono } from 'hono';
import { query, get, run } from './db';
type Env = { Bindings: { YOUTUBE_API_KEY?: string; VIDEO_YOUTUBE_API_BASE?: string } };
type Video = { platform:'youtube'|'tiktok'; external_id:string; url:string; title:string; channel:string; published_at:string; views:number; likes:number; comments:number; fetched_at:string; keyword:string; source:'youtube_api'|'user_import'|'fixture'; token?:string };
export const videos = new Hono<Env>();
const criteria='Local ranking by views, then publication time, only within returned matches (first 25 YouTube relevance results or imported records). Not a platform-published trend.';
const periods=['all','7d','30d','90d'];
export function cutoffFor(period:string, now=Date.now()) { const n=period==='7d'?7:period==='30d'?30:period==='90d'?90:0; return n?new Date(now-n*86400000).toISOString():null; }
export function filterAndRank(items:Video[], period:string, now=Date.now()) { const cutoff=cutoffFor(period,now); return items.filter(v=>!cutoff||v.published_at>=cutoff).sort((a,b)=>b.views-a.views||b.published_at.localeCompare(a.published_at)); }
const validDate=(x:unknown)=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x.slice(0,10)&&Date.parse(x)<=Date.now()+60000;
const count=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
function validVideo(v:any):v is Video {
 if (!v||!['youtube','tiktok'].includes(v.platform)||typeof v.external_id!=='string'||typeof v.url!=='string') return false;
 if (v.platform==='youtube'&&!/^[A-Za-z0-9_-]{11}$/.test(v.external_id)) return false;
 if (v.platform==='tiktok'&&!/^\d{10,25}$/.test(v.external_id)) return false;
 try { const u=new URL(v.url); if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash) return false;
  if(v.platform==='youtube'&&!(u.hostname==='www.youtube.com'&&u.pathname==='/watch'&&u.searchParams.get('v')===v.external_id)) return false;
  if(v.platform==='tiktok'&&!(u.hostname==='www.tiktok.com'&&/^\/@[A-Za-z0-9._]+\/video\/\d{10,25}$/.test(u.pathname)&&u.pathname.endsWith('/'+v.external_id)&&!u.search)) return false;
 } catch {return false}
 return typeof v.title==='string'&&v.title.trim().length>0&&v.title.length<=500&&typeof v.channel==='string'&&v.channel.trim().length>0&&v.channel.length<=200&&typeof v.keyword==='string'&&v.keyword.trim().length>0&&v.keyword.length<=200&&validDate(v.published_at)&&validDate(v.fetched_at)&&count(v.views)&&count(v.likes)&&count(v.comments);
}
export const fixtureVideos=(keyword:string, now=Date.now()):Video[]=>[7,30,90].map((d,i)=>({platform:i===1?'tiktok':'youtube',external_id:i===1?'1234567890123456789':'abcdefghijk',url:i===1?'https://www.tiktok.com/@actual.handle/video/1234567890123456789':'https://www.youtube.com/watch?v=abcdefghijk',title:`Fixture ${d} day boundary: ${keyword}`,channel:'Fixture display name',published_at:new Date(now-d*86400000).toISOString(),views:1200-i*100,likes:80,comments:10,fetched_at:new Date(now).toISOString(),keyword,source:'fixture'}));
videos.get('/status',async c=>c.json({youtube:c.env.YOUTUBE_API_KEY?'ready':'YOUTUBE_API_KEY missing',tiktok:'Direct keyword search unavailable for this commercial use; import authorized metadata.',quarantined_legacy:(await get<{n:number}>('SELECT COUNT(*) n FROM video_references'))?.n||0}));
videos.get('/keywords',async c=>c.json(await query<{keyword:string}>("SELECT keyword FROM content_plans WHERE trim(keyword) <> '' UNION SELECT keyword FROM posts WHERE trim(keyword) <> '' ORDER BY keyword")));
videos.get('/search',async c=>{
 const keyword=(c.req.query('keyword')||'').trim(),platform=c.req.query('platform')||'all',period=c.req.query('period')||'all',mode=c.req.query('mode')||'live';
 if(!keyword||keyword.length>200||!['all','youtube','tiktok'].includes(platform)||!periods.includes(period)||!['live','fixture','imported'].includes(mode))return c.json({error:'Invalid search parameters'},400);
 if(mode==='fixture')return c.json({source:'fixture',criteria,items:filterAndRank(fixtureVideos(keyword).filter(v=>platform==='all'||v.platform===platform),period),errors:[]});
 if(mode==='imported'){const rows=await query<Video>("SELECT * FROM video_verified_references WHERE source='user_import' AND keyword LIKE ? ESCAPE '\\'",['%'+keyword.replace(/[\\%_]/g,'\\$&')+'%']);return c.json({source:'user_import',criteria,items:filterAndRank(rows.filter(v=>platform==='all'||v.platform===platform),period),errors:[]});}
 const errors:string[]=[],items:Video[]=[];
 if(platform!=='youtube')errors.push('TikTok direct keyword search unavailable for commercial SEO: Research API requires eligible approved research; use authorized metadata import.');
 if(platform!=='tiktok'){
  if(!c.env.YOUTUBE_API_KEY)errors.push('YouTube live search unavailable: YOUTUBE_API_KEY missing.');
  else try {
   const base=c.env.VIDEO_YOUTUBE_API_BASE||'https://www.googleapis.com/youtube/v3';
   if(c.env.VIDEO_YOUTUBE_API_BASE&&!/^http:\/\/(127\.0\.0\.1|localhost):\d+\/youtube\/v3$/.test(base))throw Error('Invalid test upstream');
   const p=new URLSearchParams({part:'snippet',q:keyword,type:'video',maxResults:'25',key:c.env.YOUTUBE_API_KEY});const cutoff=cutoffFor(period);if(cutoff)p.set('publishedAfter',cutoff);
   const res=await fetch(`${base}/search?${p}`);if(!res.ok)throw Error(`YouTube search HTTP ${res.status}`);const data=await res.json() as any;
   const ids=(data.items||[]).map((x:any)=>x.id?.videoId).filter((x:any)=>typeof x==='string'&&/^[A-Za-z0-9_-]{11}$/.test(x));
   if(ids.length){const detail=await fetch(`${base}/videos?${new URLSearchParams({part:'statistics',id:ids.join(','),key:c.env.YOUTUBE_API_KEY})}`);if(!detail.ok)throw Error(`YouTube statistics HTTP ${detail.status}`);
    const stats=new Map(((await detail.json() as any).items||[]).map((x:any)=>[x.id,x.statistics]));
    for(const x of data.items||[]){const id=x.id?.videoId,s:any=stats.get(id);if(!s)continue;
     const v:Video={platform:'youtube',external_id:id,url:`https://www.youtube.com/watch?v=${id}`,title:x.snippet?.title,channel:x.snippet?.channelTitle,published_at:x.snippet?.publishedAt,views:Number(s.viewCount),likes:Number(s.likeCount||0),comments:Number(s.commentCount||0),fetched_at:new Date().toISOString(),keyword,source:'youtube_api'};
     if(!validVideo(v))continue;v.token=crypto.randomUUID();await run('INSERT INTO video_search_tokens VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',[v.token,v.platform,v.external_id,v.url,v.title,v.channel,v.published_at,v.views,v.likes,v.comments,v.fetched_at,v.keyword,new Date(Date.now()+3600000).toISOString()]);items.push(v);
    }
   }
  }catch(e){errors.push(e instanceof Error?e.message:'YouTube search failed')}
 }
 return c.json({source:'youtube_api',criteria,items:filterAndRank(items,period),errors});
});
videos.get('/saved',async c=>{
 const keyword=(c.req.query('keyword')||'').trim(),platform=c.req.query('platform')||'all',period=c.req.query('period')||'all';
 if(keyword.length>200||!['all','youtube','tiktok'].includes(platform)||!periods.includes(period))return c.json({error:'Invalid filters'},400);
 const where:string[]=[],args:unknown[]=[];if(keyword){where.push('keyword LIKE ? ESCAPE \'\\\'');args.push('%'+keyword.replace(/[\\%_]/g,'\\$&')+'%')}if(platform!=='all'){where.push('platform=?');args.push(platform)}const cutoff=cutoffFor(period);if(cutoff){where.push('published_at>=?');args.push(cutoff)}
 return c.json(await query<Video>(`SELECT * FROM video_verified_references ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY saved_at DESC`,args));
});
videos.post('/saved',async c=>{
 const body=await c.req.json<any>().catch(()=>null);if(!body||typeof body.token!=='string'||Object.keys(body).some(x=>x!=='token'))return c.json({error:'Only a server-issued search token is accepted'},400);
 const row=await get<any>('SELECT * FROM video_search_tokens WHERE token=? AND expires_at>?',[body.token,new Date().toISOString()]);if(!row||!validVideo(row))return c.json({error:'Unknown or expired search token'},400);
 await run('INSERT INTO video_verified_references (platform,external_id,url,title,channel,published_at,views,likes,comments,fetched_at,keyword,criteria,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(platform,external_id,source) DO UPDATE SET views=excluded.views,likes=excluded.likes,comments=excluded.comments,fetched_at=excluded.fetched_at,keyword=excluded.keyword,criteria=excluded.criteria',[row.platform,row.external_id,row.url,row.title,row.channel,row.published_at,row.views,row.likes,row.comments,row.fetched_at,row.keyword,criteria,'youtube_api']);
 return c.json({ok:true});
});
videos.post('/import',async c=>{
 const body=await c.req.json<any>().catch(()=>null);if(!body||!Array.isArray(body.items)||body.items.length>50||body.items.length===0)return c.json({error:'Import 1 to 50 metadata records'},400);
 const items=body.items.map((x:any)=>({...x,source:'user_import',fetched_at:new Date().toISOString()}));if(items.some((v:any)=>!validVideo(v)))return c.json({error:'Invalid metadata, platform URL, ID, date or counts'},400);
 for(const v of items)await run('INSERT INTO video_verified_references (platform,external_id,url,title,channel,published_at,views,likes,comments,fetched_at,keyword,criteria,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(platform,external_id,source) DO UPDATE SET views=excluded.views,likes=excluded.likes,comments=excluded.comments,fetched_at=excluded.fetched_at,keyword=excluded.keyword,criteria=excluded.criteria',[v.platform,v.external_id,v.url,v.title,v.channel,v.published_at,v.views,v.likes,v.comments,v.fetched_at,v.keyword,criteria,'user_import']);
 return c.json({ok:true,count:items.length,source:'user_import'});
});
