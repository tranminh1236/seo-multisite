import { Hono } from 'hono';
import { query, run } from './db';

type Env = { Bindings: { YOUTUBE_API_KEY?: string } };
type Video = { platform: 'youtube' | 'tiktok'; external_id: string; url: string; title: string; channel: string; published_at: string; views: number; likes: number; comments: number; fetched_at: string; keyword: string; score: number; criteria: string; source: 'live' | 'fixture' };
export const videos = new Hono<Env>();
const criteria = 'Local ranking: views descending among returned keyword matches; ties by publication time. This is not a platform-published trend.';
export const fixtureVideos = (keyword: string): Video[] => [
  { platform:'youtube', external_id:'fixture-youtube-1', url:'https://www.youtube.com/watch?v=fixture-youtube-1', title:`Fixture example: ${keyword}`, channel:'Fixture channel', published_at:'2026-01-01T00:00:00Z', views:1200, likes:80, comments:10, fetched_at:new Date().toISOString(), keyword, score:1200, criteria, source:'fixture' },
  { platform:'tiktok', external_id:'fixture-tiktok-1', url:'https://www.tiktok.com/@fixture/video/fixture-tiktok-1', title:`Fixture example: ${keyword}`, channel:'Fixture creator', published_at:'2026-01-02T00:00:00Z', views:900, likes:90, comments:20, fetched_at:new Date().toISOString(), keyword, score:900, criteria, source:'fixture' },
];
function days(value: string) { return value === '7d' ? 7 : value === '30d' ? 30 : value === '90d' ? 90 : 0; }
function filterAndRank(items: Video[], period: string) {
  const cutoff = days(period) ? Date.now() - days(period)*86400000 : 0;
  return items.filter(v => !cutoff || Date.parse(v.published_at) >= cutoff).sort((a,b) => b.views-a.views || Date.parse(b.published_at)-Date.parse(a.published_at));
}
videos.get('/status', c => c.json({ youtube: c.env.YOUTUBE_API_KEY ? 'ready' : 'YOUTUBE_API_KEY missing', tiktok:'TikTok Research API requires an approved non-commercial research project; no authorized access configured.' }));
videos.get('/keywords', async c => c.json(await query<{keyword:string}>("SELECT keyword FROM content_plans WHERE trim(keyword) <> '' UNION SELECT keyword FROM posts WHERE trim(keyword) <> '' ORDER BY keyword")));
videos.get('/search', async c => {
  const keyword = (c.req.query('keyword') || '').trim();
  const platform = c.req.query('platform') || 'all';
  const period = c.req.query('period') || 'all';
  const mode = c.req.query('mode') || 'live';
  if (!keyword || keyword.length > 200 || !['all','youtube','tiktok'].includes(platform) || !['all','7d','30d','90d'].includes(period) || !['live','fixture'].includes(mode)) return c.json({error:'Invalid search parameters'},400);
  if (mode === 'fixture') return c.json({ source:'fixture', ranking:'local', criteria, items:filterAndRank(fixtureVideos(keyword).filter(v=>platform==='all'||v.platform===platform),period), errors:[] });
  const errors: string[] = [];
  const items: Video[] = [];
  if (platform === 'all' || platform === 'tiktok') errors.push('TikTok live search unavailable: Research API approval for a qualifying non-commercial research project is required. Display API only lists authorized account videos.');
  if (platform === 'all' || platform === 'youtube') {
    if (!c.env.YOUTUBE_API_KEY) errors.push('YouTube live search unavailable: YOUTUBE_API_KEY missing.');
    else try {
      const p = new URLSearchParams({part:'snippet',q:keyword,type:'video',maxResults:'25',key:c.env.YOUTUBE_API_KEY});
      if (days(period)) p.set('publishedAfter',new Date(Date.now()-days(period)*86400000).toISOString());
      const response = await fetch(`https://www.googleapis.com/youtube/v3/search?${p}`);
      if (!response.ok) throw new Error(`YouTube API HTTP ${response.status}`);
      const data = await response.json() as any;
      const ids = (data.items || []).map((x:any)=>x.id?.videoId).filter(Boolean);
      if (ids.length) {
        const detail = await fetch(`https://www.googleapis.com/youtube/v3/videos?${new URLSearchParams({part:'statistics',id:ids.join(','),key:c.env.YOUTUBE_API_KEY})}`);
        if (!detail.ok) throw new Error(`YouTube statistics HTTP ${detail.status}`);
        const stats = new Map(((await detail.json() as any).items || []).map((x:any)=>[x.id,x.statistics]));
        for (const x of data.items || []) {
          const id = x.id?.videoId; if (!id) continue;
          const s:any = stats.get(id) || {};
          items.push({platform:'youtube',external_id:id,url:`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`,title:x.snippet?.title || '',channel:x.snippet?.channelTitle || '',published_at:x.snippet?.publishedAt || '',views:Number(s.viewCount || 0),likes:Number(s.likeCount || 0),comments:Number(s.commentCount || 0),fetched_at:new Date().toISOString(),keyword,score:Number(s.viewCount || 0),criteria,source:'live'});
        }
      }
    } catch(e) { errors.push(e instanceof Error ? e.message : 'YouTube search failed'); }
  }
  return c.json({source:'live',ranking:'local',criteria,items:filterAndRank(items,period),errors});
});
videos.get('/saved', async c => c.json(await query<Video>('SELECT * FROM video_references ORDER BY saved_at DESC')));
videos.post('/saved', async c => {
  const body = await c.req.json<Video>();
  if (!['youtube','tiktok'].includes(body.platform) || !body.external_id || !body.url || !body.keyword || !['live','fixture'].includes(body.source)) return c.json({error:'Invalid reference'},400);
  if (body.source === 'fixture') return c.json({error:'Fixture results cannot be saved as references'},400);
  const canonical = body.platform === 'youtube' ? `https://www.youtube.com/watch?v=${encodeURIComponent(body.external_id)}` : `https://www.tiktok.com/@${encodeURIComponent(body.channel)}/video/${encodeURIComponent(body.external_id)}`;
  await run('INSERT INTO video_references (platform,external_id,url,title,channel,published_at,views,likes,comments,fetched_at,keyword,score,criteria,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(platform,external_id) DO UPDATE SET views=excluded.views,likes=excluded.likes,comments=excluded.comments,fetched_at=excluded.fetched_at,score=excluded.score,criteria=excluded.criteria,keyword=excluded.keyword',[body.platform,body.external_id,canonical,body.title,body.channel,body.published_at,body.views,body.likes,body.comments,body.fetched_at,body.keyword,body.score,criteria,body.source]);
  return c.json({ok:true});
});
