import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { CardTitle } from "./ui";
type ProxyRow = { id: number; masked_url: string; failures: number; cooldown_until: string | null; last_checked_at: string | null; last_error: string | null };
export function Proxies() {
  const [lines, setLines] = useState("");
  const [rows, setRows] = useState<ProxyRow[]>([]);
  const [message, setMessage] = useState("");
  const refresh = () => api<ProxyRow[]>("GET", "/api/proxies").then(setRows).catch(e => setMessage(e.message));
  useEffect(() => { refresh(); }, []);
  const add = async () => { try { const result = await api<{imported:number}>("POST", "/api/proxies/import", { lines }); setMessage(`${result.imported} proxies imported`); setLines(""); await refresh(); } catch(e) { setMessage(e instanceof Error ? e.message : "Import failed"); } };
  const check = async (id: number) => { try { await api("POST", `/api/proxies/${id}/check`); setMessage("Proxy check passed"); } catch(e) { setMessage(e instanceof Error ? e.message : "Check failed"); } await refresh(); };
  return <div class="card"><div class="card-zone space-y-3"><CardTitle>Proxy pool</CardTitle><p class="text-xs text-muted">Paste one HTTP(S) proxy URL per line. Credentials are encrypted and never shown after import. Checks require a configured local gateway.</p><textarea class="input font-mono" rows={3} value={lines} onInput={e => setLines((e.target as HTMLTextAreaElement).value)} placeholder="https://user:password@proxy.example:8080" /><button class="btn btn-secondary" onClick={add} disabled={!lines.trim()}>Import proxies</button>{message && <p class="text-xs text-muted">{message}</p>}</div>{rows.map(row => <div class="card-zone flex flex-wrap items-center justify-between gap-2 text-sm" key={row.id}><div><strong>{row.masked_url}</strong><span class="ml-2 text-muted">{row.cooldown_until ? `Cooling until ${row.cooldown_until}` : row.last_checked_at ? "Checked" : "Unchecked"}</span>{row.last_error && <p class="text-xs text-warning">{row.last_error}</p>}</div><button class="btn btn-secondary" onClick={() => check(row.id)}>Check</button></div>)}</div>;
}
