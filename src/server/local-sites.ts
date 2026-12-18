/** Local WordPress fixtures. Never accepts a remote hostname or a URL from a request. */
export interface LocalSite { key: string; name: string; url: string; username: string; password: string }

type SiteEnv = { LOCAL_WP_SITES?: string; ENABLE_LOCAL_PUBLISH?: string };

export function localSites(env: SiteEnv): LocalSite[] {
  if (env.ENABLE_LOCAL_PUBLISH !== "true") return [];
  let entries: unknown;
  try { entries = JSON.parse(env.LOCAL_WP_SITES || "[]"); } catch { return []; }
  if (!Array.isArray(entries)) return [];
  return entries.filter((s): s is LocalSite => {
    if (!s || typeof s !== "object") return false;
    const v = s as Record<string, unknown>;
    if (!["key", "name", "url", "username", "password"].every(k => typeof v[k] === "string" && !!v[k])) return false;
    if (!/^[a-z0-9_-]{1,40}$/.test(v.key as string)) return false;
    try {
      const url = new URL(v.url as string);
      return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
        && !url.username && !url.password && (url.pathname === "/" || url.pathname === "")
        && !url.search && !url.hash;
    } catch { return false; }
  });
}

export function publicSites(env: SiteEnv) {
  return localSites(env).map(({ key, name, url }) => ({ key, name, url }));
}

export async function upsertLocalPost(env: SiteEnv, siteKey: string, post: {
  title: string; content_html: string; meta_description: string; wp_post_id?: number | null;
}): Promise<{ id: number; url: string }> {
  const site = localSites(env).find(s => s.key === siteKey);
  if (!site) throw new Error("Local WordPress site is not configured");
  const endpoint = `${site.url.replace(/\/$/, "")}/wp-json/wp/v2/posts${post.wp_post_id ? `/${post.wp_post_id}` : ""}`;
  const response = await fetch(endpoint, {
    method: "POST", redirect: "error",
    headers: { Authorization: `Basic ${btoa(`${site.username}:${site.password}`)}`, "Content-Type": "application/json" },
    body: JSON.stringify({ title: post.title, content: post.content_html, excerpt: post.meta_description, status: "draft" }),
  });
  const result = await response.json().catch(() => ({})) as { id?: number; link?: string; message?: string };
  if (!response.ok || !result.id || !result.link) throw new Error(result.message || `WordPress responded ${response.status}`);
  return { id: result.id, url: result.link };
}
