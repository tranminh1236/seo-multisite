import { decryptProxy, gatewayUrl, type ProxyEnv } from "./proxies.ts";

export type ProxyRow = { id: number; encrypted_url: string; masked_url: string };
export type ProxyStore = {
  eligible(): Promise<ProxyRow[]>;
  cursor(): Promise<number>;
  used(id: number): Promise<void>;
  failed(id: number, reason: string): Promise<void>;
};
export type GatewayEnv = ProxyEnv & { PROXY_GATEWAY_TOKEN?: string };

/** One request through a selected proxy. Never falls back to direct fetch. */
export async function proxyRequest(env: GatewayEnv, target: string, store: ProxyStore, gatewayFetch: typeof fetch = fetch): Promise<Response> {
  const gateway = gatewayUrl(env);
  if (!gateway || !env.PROXY_GATEWAY_TOKEN) throw new Error("Authenticated local proxy gateway is required for live crawling");
  const rows = await store.eligible();
  if (!rows.length) throw new Error("No healthy proxy available");
  const cursor = await store.cursor();
  const ordered = [...rows.filter(r => r.id > cursor), ...rows.filter(r => r.id <= cursor)];
  const errors: string[] = [];
  for (const row of ordered) {
    await store.used(row.id);
    try {
      const proxy = await decryptProxy(env, row.encrypted_url);
      const response = await gatewayFetch(gateway, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
        headers: { "Authorization": `Bearer ${env.PROXY_GATEWAY_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ proxy, target }),
      });
      if (!response.ok && response.headers.get("x-gateway-error") === "1") throw new Error(`Gateway rejected request ${response.status}`);
      return response;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Gateway request failed";
      await store.failed(row.id, reason);
      errors.push(`${row.masked_url}: ${reason}`);
    }
  }
  throw new Error(`All proxies failed: ${errors.join("; ")}`);
}
