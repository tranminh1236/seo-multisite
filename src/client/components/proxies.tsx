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
  const add = async () => { try { const result = await api<{imported:number}>("POST", "/api/proxies/import", { lines }); setMessage(`${result.imported} proxy đã nhập`); setLines(""); await refresh(); } catch(e) { setMessage(e instanceof Error ? e.message : "Không thể nhập"); } };
  const check = async (id: number) => { try { await api("POST", `/api/proxies/${id}/check`); setMessage("Đã kiểm tra proxy"); } catch(e) { setMessage(e instanceof Error ? e.message : "Kiểm tra thất bại"); } await refresh(); };
  return <div class="card"><div class="card-zone space-y-3"><CardTitle>Danh sách proxy</CardTitle><p class="text-xs text-muted">Dán mỗi URL proxy HTTP(S) trên một dòng. Thông tin đăng nhập được mã hóa và không hiện lại sau khi nhập. Cần cấu hình cổng cục bộ để kiểm tra.</p><textarea class="input font-mono" rows={3} value={lines} onInput={e => setLines((e.target as HTMLTextAreaElement).value)} placeholder="https://user:password@proxy.example:8080" /><button class="btn btn-secondary" onClick={add} disabled={!lines.trim()}>Nhập proxy</button>{message && <p class="text-xs text-muted">{message}</p>}</div>{rows.map(row => <div class="card-zone flex flex-wrap items-center justify-between gap-2 text-sm" key={row.id}><div><strong>{row.masked_url}</strong><span class="ml-2 text-muted">{row.cooldown_until ? `Tạm nghỉ đến ${row.cooldown_until}` : row.last_checked_at ? "Đã kiểm tra" : "Chưa kiểm tra"}</span>{row.last_error && <p class="text-xs text-warning">{row.last_error}</p>}</div><button class="btn btn-secondary" onClick={() => check(row.id)}>Kiểm tra</button></div>)}</div>;
}
