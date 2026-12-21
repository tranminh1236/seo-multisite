/** Encrypted proxy inventory. Cloudflare fetch has no forward-proxy setting;
 * a separate local gateway must be supplied before an entry can be tested/used. */
export type ProxyEnv = { PROXY_ENCRYPTION_KEY?: string; PROXY_GATEWAY_URL?: string };
export function parseProxyLines(raw: string): string[] {
  const lines = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (lines.length > 100) throw new Error("Maximum 100 proxies per import");
  return [...new Set(lines.map(line => {
    const url = new URL(line);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || !url.port || url.pathname !== "/" || url.search || url.hash) throw new Error("Use http(s)://user:pass@host:port");
    if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)) throw new Error("Private proxy host is blocked");
    return url.href;
  }))];
}
function keyBytes(env: ProxyEnv): Uint8Array {
  const raw = env.PROXY_ENCRYPTION_KEY || "";
  const bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
  if (bytes.length !== 32) throw new Error("PROXY_ENCRYPTION_KEY must be 32 base64-encoded bytes");
  return bytes;
}
export async function encryptProxy(env: ProxyEnv, value: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", keyBytes(env) as BufferSource, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...iv, ...cipher));
}
export async function decryptProxy(env: ProxyEnv, value: string): Promise<string> {
  const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", keyBytes(env) as BufferSource, "AES-GCM", false, ["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, key, bytes.slice(12)));
}
export function maskedProxy(value: string): string {
  const url = new URL(value);
  return `${url.protocol}//${url.hostname}:${url.port}`;
}
export function gatewayUrl(env: ProxyEnv): string | null {
  if (!env.PROXY_GATEWAY_URL) return null;
  const url = new URL(env.PROXY_GATEWAY_URL);
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password) throw new Error("Gateway must be loopback HTTP");
  return url.href;
}
