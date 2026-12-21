import { useState, useEffect } from "preact/hooks";
import { ChevronLeft, ChevronRight, CalendarClock, Send, ExternalLink, Loader2 } from "lucide-preact";
import { useApp } from "../context";
import { api } from "../api";
import { CardTitle, EmptyState, formatDateTime, fromLocalInput, Page } from "./ui";
import type { Post } from "../types";

const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function Publish({ navigate }: { navigate: (p: string) => void }) {
  const { posts, calendarData, calendarMonth, setCalendarMonth, loadCalendar, loadPosts, publishPost, status } = useApp();
  const drafts = posts.filter((p) => p.targets?.some(t => ["approved","schedule_failed"].includes(t.delivery_state)));
  const scheduled = posts.flatMap(p => (p.targets || []).filter(t => t.delivery_state === "scheduled").map(t => ({...p, site_key:t.site_key, scheduled_at:t.scheduled_at})));
  const sites = [...new Set(posts.flatMap(p => p.targets?.map(t => t.site_key) || []))];
  const published = posts.filter((p) => p.status === "published");
  const wp = !!status?.wordpress_connected;

  const [start, setStart] = useState("");
  const [cadence, setCadence] = useState<"1" | "2" | "7">("1");
  const [busy, setBusy] = useState(false);
  const [selectedSite, setSelectedSite] = useState("");
  const [scheduleErrors, setScheduleErrors] = useState<string[]>([]);

  useEffect(() => { loadCalendar(calendarMonth); }, [calendarMonth, posts]);

  // Distribute every draft across future dates at 09:00, one per cadence step.
  const scheduleDrafts = async () => {
    const startMs = start ? Date.parse(start) : Date.now() + 86400000;
    const step = Number(cadence) * 86400000;
    setBusy(true);
    const errors: string[] = [];
    const eligible = drafts.filter(p => p.targets?.some(t => t.site_key === selectedSite && ["approved","schedule_failed"].includes(t.delivery_state)));
    for (let i = 0; i < eligible.length; i++) {
      const d = new Date(startMs + i * step);
      d.setHours(9, 0, 0, 0);
      const p = eligible[i];
      try {
        const result = await api<{results:Array<{site_key:string;ok:boolean;error?:string}>}>("POST", `/api/posts/${p.id}/schedule-local`, {site_keys:[selectedSite],scheduled_at:fromLocalInput(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T09:00`)});
        for (const item of result.results) if (!item.ok) errors.push(`${p.title || p.id} · ${item.site_key}: ${item.error || "Scheduling failed"}`);
      } catch(e) { errors.push(`${p.title || p.id} · ${selectedSite}: ${e instanceof Error ? e.message : "Scheduling failed"}`); }
    }
    setScheduleErrors(errors);
    await loadPosts();
    await loadCalendar(calendarMonth);
    setBusy(false);
  };

  const [y, m] = calendarMonth.split("-").map(Number);
  const firstDow = new Date(y, m - 1, 1).getDay();
  const daysInMonth = new Date(y, m, 0).getDate();
  const cells: Array<number | null> = [...Array(firstDow).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7 !== 0) cells.push(null);
  const monthLabel = new Date(y, m - 1, 1).toLocaleDateString("vi-VN", { month: "long", year: "numeric" });

  return (
    <Page title="Đăng bài">
      {/* Schedule control */}
      <div class="card">
        <div class="card-zone">
          <CardTitle count={`${drafts.length} eligible`}>Lên lịch bài đã duyệt</CardTitle>
          <div class="mt-3 flex flex-wrap items-end gap-3">
            <label class="field"><span>Ngày bắt đầu</span>
              <input type="datetime-local" class="input w-auto" value={start}
                onInput={(e) => setStart((e.target as HTMLInputElement).value)} />
            </label>
            <label class="field w-40"><span>Tần suất</span>
              <select class="input" value={cadence} onChange={(e) => setCadence((e.target as HTMLSelectElement).value as any)}>
                <option value="1">Hằng ngày</option>
                <option value="2">Mỗi 2 ngày</option>
                <option value="7">Hằng tuần</option>
              </select>
            </label>
            <label class="field w-40"><span>Trang WordPress</span><select class="input" value={selectedSite} onChange={e=>setSelectedSite((e.target as HTMLSelectElement).value)}><option value="">Chọn trang</option>{sites.map(s=><option value={s}>{s}</option>)}</select></label>
            <button class="btn btn-primary mb-0.5" onClick={scheduleDrafts} disabled={busy || !selectedSite || !drafts.some(p=>p.targets?.some(t=>t.site_key===selectedSite && ["approved","schedule_failed"].includes(t.delivery_state)))}>
              {busy ? <Loader2 size={16} class="animate-spin" /> : <CalendarClock size={16} />}
              Lên lịch bài đã duyệt
            </button>
          </div>
          {scheduleErrors.length > 0 && <div role="alert" class="mt-2 text-xs text-warning">{scheduleErrors.map(error=><p>{error}</p>)}</div>}
          {!wp && <p class="mt-2 text-xs text-warning">Kết nối WordPress trong Clawnify → Tích hợp để đăng bài theo lịch.</p>}
        </div>
      </div>

      {/* Calendar */}
      <div class="card">
        <div class="card-zone pb-3">
          <CardTitle actions={
            <>
              <button class="icon-btn" onClick={() => setCalendarMonth(shiftMonth(calendarMonth, -1))} aria-label="Tháng trước"><ChevronLeft size={16} /></button>
              <span class="min-w-[8.5rem] text-center text-sm font-medium">{monthLabel}</span>
              <button class="icon-btn" onClick={() => setCalendarMonth(shiftMonth(calendarMonth, 1))} aria-label="Tháng sau"><ChevronRight size={16} /></button>
            </>
          }>Lịch</CardTitle>
        </div>
        <div class="px-5 pb-5">
          <div class="mb-1 grid grid-cols-7 gap-px">
            {WEEKDAYS.map((d) => <div key={d} class="section-label px-2 py-1 text-center">{d}</div>)}
          </div>
          <div class="calendar-grid">
            {cells.map((day, i) => {
              const key = day ? `${calendarMonth}-${String(day).padStart(2, "0")}` : `e-${i}`;
              const dayPosts = day ? calendarData[key] || [] : [];
              return (
                <div key={key} class="min-h-[92px] min-w-0 bg-surface p-1.5">
                  {day && <div class="tnum mb-1 px-1 text-xs text-muted">{day}</div>}
                  <div class="space-y-1">
                    {dayPosts.map((p) => (
                      <button key={`${p.id}:${p.site_key}`} onClick={() => navigate(`/compose/${p.id}`)} title={`${p.site_key || "site"} · ${p.scheduled_at || ""} · ${p.title}`}
                        class="block w-full truncate rounded-xs bg-surface-sunken px-1.5 py-0.5 text-left text-xs transition-colors hover:bg-border">
                        {p.site_key || "site"} · {p.scheduled_at ? new Date(p.scheduled_at).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}) : ""} · {p.title || p.keyword || "Untitled"}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <ArticleTable title="Đã lên lịch" rows={scheduled} navigate={navigate} whenLabel="Lên lịch lúc" whenField="scheduled_at"
        action={(p) => <button class="btn btn-secondary" onClick={() => publishPost(p.id)} disabled={!wp}><Send size={16} /> Publish now</button>} />
      <ArticleTable title="Đã đăng" rows={published} navigate={navigate} whenLabel="Đã đăng" whenField="published_at"
        action={(p) => p.published_url ? <a class="icon-btn" href={p.published_url} target="_blank" rel="noreferrer" aria-label={`View ${p.title || "article"} live`}><ExternalLink size={16} /></a> : null} />
    </Page>
  );
}

// The title row sits on the page, so an empty list is never an empty card.
function ArticleTable({ title, rows, navigate, whenLabel, whenField, action }: {
  title: string; rows: Post[]; navigate: (p: string) => void;
  whenLabel: string; whenField: "scheduled_at" | "published_at"; action: (p: Post) => any;
}) {
  return (
    <section class="space-y-2 pt-2">
      <CardTitle count={rows.length}>{title}</CardTitle>
      {rows.length === 0 ? (
        <EmptyState title={`Nothing ${title.toLowerCase()}`} hint={title === "Scheduled" ? "Schedule your drafts above to queue them for auto-publishing." : "Published articles will appear here with a link to the live post."} />
      ) : (
        <div class="card overflow-x-auto">
          <table class="tbl min-w-[50rem]">
            <thead><tr><th>Tiêu đề</th><th>Từ khóa</th><th class="num">{whenLabel}</th><th class="w-32"></th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td class="cursor-pointer font-medium" onClick={() => navigate(`/compose/${p.id}`)}>{p.title || "Untitled"}{p.site_key && ` · ${p.site_key}`}</td>
                  <td>{p.keyword ? <span class="chip">{p.keyword}</span> : <span class="text-muted">—</span>}</td>
                  <td class="num whitespace-nowrap text-muted">{formatDateTime(p[whenField])}</td>
                  <td class="text-right">{action(p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
