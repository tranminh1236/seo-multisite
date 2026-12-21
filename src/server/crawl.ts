/** Permissioned source ingestion. Live hosts require an operator allowlist. */
export type CrawlEnv = { CRAWL_ALLOWED_HOSTS?: string; CRAWL_FIXTURE?: string };
export type Source = { url: string; title: string; excerpt: string; mode: "fixture" | "live" };

export function robotsPolicy(text: string, path: string): { allowed: boolean; delaySeconds: number } {
  const groups = text.split(/\n\s*\n/);
  let matching: string[] = [];
  for (const group of groups) if (/^\s*User-agent:\s*\*/im.test(group)) matching.push(group);
  const rules = matching.join("\n");
  const disallowed = [...rules.matchAll(/^\s*Disallow:\s*([^#\r\n]*)/gim)].map(m => m[1].trim()).filter(Boolean);
  const allowed = [...rules.matchAll(/^\s*Allow:\s*([^#\r\n]*)/gim)].map(m => m[1].trim()).filter(Boolean);
  const bestDeny = Math.max(0, ...disallowed.filter(p => path.startsWith(p)).map(p => p.length));
  const bestAllow = Math.max(0, ...allowed.filter(p => path.startsWith(p)).map(p => p.length));
  const delay = Number(/^\s*Crawl-delay:\s*(\d+)/im.exec(rules)?.[1] || 0);
  return { allowed: bestDeny === 0 || bestAllow >= bestDeny, delaySeconds: Math.min(60, Math.max(0, delay)) };
}


export function safeUrl(raw: string, env: CrawlEnv, mode: "fixture" | "live"): URL {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || url.href.length > 2048) throw new Error("Only plain HTTPS source URLs are accepted");
  const host = url.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host) || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || /^\d+(\.\d+){3}$/.test(host)) throw new Error("Source hostname is blocked");
  if (mode === "live" && !(env.CRAWL_ALLOWED_HOSTS || "").split(",").map(s => s.trim().toLowerCase()).includes(host)) throw new Error("Host is not in CRAWL_ALLOWED_HOSTS");
  return url;
}

function fixture(env: CrawlEnv, url: string): { title: string; html: string } | null {
  try {
    const entries = JSON.parse(env.CRAWL_FIXTURE || "{}") as Record<string, { title: string; html: string }>;
    return entries[url] || null;
  } catch { return null; }
}

export function extract(html: string): string {
  return html.replace(/<(script|style|nav|footer|header)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim().slice(0, 12000);
}

async function boundedText(response: Response): Promise<string> {
  if (!response.ok) throw new Error(`Source responded ${response.status}`);
  if (response.status >= 300 && response.status < 400) throw new Error("Redirect blocked");
  const length = Number(response.headers.get("content-length") || 0);
  if (length > 150_000) throw new Error("Source is too large");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty response");
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 150_000) { await reader.cancel(); throw new Error("Source is too large"); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(bytes);
}

export async function crawlSource(env: CrawlEnv, raw: string, mode: "fixture" | "live", fetcher: typeof fetch = fetch): Promise<Source> {
  const url = safeUrl(raw, env, mode);
  let title = "", html = "";
  if (mode === "fixture") {
    const entry = fixture(env, url.href);
    if (!entry) throw new Error("URL is absent from offline fixture");
    title = entry.title; html = entry.html;
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const robots = await fetcher(`${url.origin}/robots.txt`, { redirect: "manual", signal: controller.signal });
      const rules = robots.status === 404 ? "" : await boundedText(robots);
      if (robots.status !== 404 && !robots.ok) throw new Error("Cannot verify robots.txt");
      if (!robotsPolicy(rules, url.pathname).allowed) throw new Error("robots.txt disallows crawling");
      const response = await fetcher(url.href, { redirect: "manual", signal: controller.signal, headers: { "User-Agent": "OpenSEO-Research/1.0" } });
      if (response.status >= 300 && response.status < 400) throw new Error("Redirect blocked");
      if (!(response.headers.get("content-type") || "").includes("text/html")) throw new Error("Only HTML sources are accepted");
      html = await boundedText(response);
      title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim() || url.hostname;
    } finally { clearTimeout(timer); }
  }
  const excerpt = extract(html);
  if (excerpt.length < 30) throw new Error("Source has too little readable text");
  return { url: url.href, title: title.slice(0, 300), excerpt, mode };
}
