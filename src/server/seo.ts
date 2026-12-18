export type SeoIssue = { code: string; severity: "error" | "warning"; message: string };
export function auditSeo(post: {title:string; keyword:string; meta_description:string; content_html:string}, sourceUrls: string[] = [], siteUrl?: string): SeoIssue[] {
  const issues: SeoIssue[] = [];
  const add=(code:string,severity:"error"|"warning",message:string)=>issues.push({code,severity,message});
  const keyword=post.keyword.trim().toLowerCase();
  const title=post.title.trim();
  const meta=post.meta_description.trim();
  const text=post.content_html.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
  if (!keyword) add('keyword','error','Choose a focus keyword');
  if (title.length < 20 || title.length > 65) add('title-length','warning','Title should be 20–65 characters');
  if (keyword && !title.toLowerCase().includes(keyword)) add('title-keyword','error','Put the focus keyword in the title');
  if (meta.length < 100 || meta.length > 160) add('meta-length','warning','Meta description should be 100–160 characters');
  if (keyword && !meta.toLowerCase().includes(keyword)) add('meta-keyword','warning','Include the focus keyword in the meta description');
  if (keyword && !text.slice(0,700).toLowerCase().includes(keyword)) add('opening-keyword','warning','Mention the focus keyword near the opening');
  if (!/<h2\b/i.test(post.content_html)) add('headings','warning','Add descriptive H2 sections');
  if (text.split(/\s+/).length < 300) add('length','warning','Article is under 300 words');
  if (!sourceUrls.length) add('sources','error','Save at least one source');
  else if (!sourceUrls.some(url=>post.content_html.includes(url))) add('citations','warning','Link to a saved source in the article');
  if (siteUrl && !post.content_html.includes(siteUrl)) add('internal-link','warning','Add a relevant internal link');
  if (!/application\/ld\+json/i.test(post.content_html)) add('schema','warning','Add reviewed JSON-LD schema');
  return issues;
}
