import { sanitizeHtml } from "../sanitize";
import { useState, useEffect } from "preact/hooks";
import { Sparkles, Save, Send, Loader2 } from "lucide-preact";
import { api } from "../api";
import { useApp } from "../context";
import { Toolbar, CardTitle, SubHeading, StatusBadge, toLocalInput, fromLocalInput } from "./ui";
import type { Post, PostStatus } from "../types";

interface Form {
  plan_id: number | null;
  keyword: string;
  title: string;
  meta_description: string;
  content_html: string;
  schedule_by_site: Record<string,string>;
  site_keys: string[];
}

const EMPTY: Form = { plan_id: null, keyword: "", title: "", meta_description: "", content_html: "", schedule_by_site: {}, site_keys: [] };

export function Composer({ editId, navigate }: { editId: number | null; navigate: (p: string) => void }) {
  const { plans, createPost, updatePost, generateArticle, status } = useApp();
  const [form, setForm] = useState<Form>(EMPTY);
  const [existing, setExisting] = useState<Post | null>(null);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [approving, setApproving] = useState(false);
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceMode, setSourceMode] = useState<"fixture" | "live">("fixture");
  const [sources, setSources] = useState<Array<{ url: string; title: string; excerpt: string }>>([]);
  const [sourceError, setSourceError] = useState("");
  const [seoIssues, setSeoIssues] = useState<Array<{code:string;severity:string;message:string}>>([]);
  const [synthesizing, setSynthesizing] = useState(false);

  useEffect(() => {
    if (editId == null) { setExisting(null); setForm(EMPTY); return; }
    api<Array<{url:string;title:string;excerpt:string}>>("GET", `/api/posts/${editId}/sources`).then(setSources).catch(() => {});
    api<Post>("GET", `/api/posts/${editId}`).then((p) => {
      setExisting(p);
      setForm({
        plan_id: p.plan_id,
        keyword: p.keyword,
        title: p.title,
        meta_description: p.meta_description,
        content_html: p.content_html,
        schedule_by_site: Object.fromEntries((p.targets || []).map(t=>[t.site_key,toLocalInput(t.scheduled_at)])),
        site_keys: p.site_keys || (p.site_key ? [p.site_key] : []),
      });
    }).catch(() => {});
  }, [editId]);

  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  const generate = async () => {
    if (!form.keyword.trim()) return;
    setGenerating(true);
    const post = await generateArticle({ keyword: form.keyword.trim(), title: form.title.trim() || undefined, plan_id: form.plan_id ?? undefined });
    setGenerating(false);
    if (post) navigate(`/compose/${post.id}`);
  };

  // Persist the current form; returns the post id (creating on first save).
  const persist = async (): Promise<number | null> => {
    const scheduledIso = null;
    const nextStatus: PostStatus = "draft";
    const payload = {
      plan_id: form.plan_id,
      keyword: form.keyword,
      title: form.title,
      meta_description: form.meta_description,
      content_html: form.content_html,
      status: nextStatus,
      scheduled_at: scheduledIso,
      site_keys: form.site_keys,
    };
    if (existing) { const p = await updatePost(existing.id, payload); if (!p) setExisting(await api<Post>("GET", `/api/posts/${existing.id}`)); return p?.id ?? null; }
    const p = await createPost(payload); return p?.id ?? null;
  };

  const save = async () => { setSaving(true); const id = await persist(); setSaving(false); if (id) navigate("/produce"); };

  const publishNow = async () => {
    setPublishing(true);
    const id = await persist();
    if (id) {
      try {
        const result = await api<{results:Array<{site_key:string;ok:boolean;error?:string}>}>("POST", `/api/posts/${id}/publish`);
        setSourceError(result.results.filter(r=>!r.ok).map(r=>`${r.site_key}: ${r.error}`).join("; "));
        setExisting(await api<Post>("GET", `/api/posts/${id}`));
      } catch(e) { setSourceError(e instanceof Error?e.message:"Không thể lưu cục bộ"); }
    }
    setPublishing(false);
  };

  const approve = async () => {
    setApproving(true);
    try {
      const id = await persist();
      if (id) { await api("POST", `/api/posts/${id}/approve`); setExisting(await api<Post>("GET", `/api/posts/${id}`)); navigate(`/compose/${id}`); }
    } finally { setApproving(false); }
  };
  const revokeApproval = async () => {
    if (!existing) return;
    try { await api("POST", `/api/posts/${existing.id}/revoke-approval`); setExisting(await api<Post>("GET", `/api/posts/${existing.id}`)); }
    catch(e) { setSourceError(e instanceof Error ? e.message : "Không thể thu hồi duyệt"); setExisting(await api<Post>("GET", `/api/posts/${existing.id}`)); }
  };
  const synthesize = async () => {
    if (!existing) return;
    setSynthesizing(true);
    try {
      const article = await api<Post>("POST", `/api/posts/${existing.id}/synthesize`);
      setExisting(article);
      setForm(f => ({...f,title:article.title,meta_description:article.meta_description,content_html:article.content_html}));
    } catch(e) { setSourceError(e instanceof Error ? e.message : "Không thể tổng hợp"); }
    finally { setSynthesizing(false); }
  };
  const addSource = async () => {
    if (!existing || !sourceUrl.trim()) return;
    setSourceError("");
    try {
      await api("POST", `/api/posts/${existing.id}/sources`, { url: sourceUrl.trim(), mode: sourceMode });
      setSources(await api("GET", `/api/posts/${existing.id}/sources`));
      setSourceUrl("");
    } catch (e) { setSourceError(e instanceof Error ? e.message : "Không thể lưu nguồn"); }
  };
  const checkSeo = async () => {
    if (!existing) return;
    try { const result = await api<{issues:Array<{code:string;severity:string;message:string}>}>("GET", `/api/posts/${existing.id}/seo`); setSeoIssues(result.issues); }
    catch(e) { setSourceError(e instanceof Error ? e.message : "Không thể kiểm tra SEO"); }
  };
  const scheduleLocal = async (siteKey: string) => {
    const time = form.schedule_by_site[siteKey];
    if (!existing || !time) return;
    setScheduling(true);
    try {
      const result = await api<{results:Array<{site_key:string;ok:boolean;error?:string}>}>("POST", `/api/posts/${existing.id}/schedule-local`, { scheduled_at: fromLocalInput(time), site_keys: [siteKey] });
      setSourceError(result.results.filter(r=>!r.ok).map(r=>`${r.site_key}: ${r.error}`).join("; "));
      setExisting(await api<Post>("GET", `/api/posts/${existing.id}`));
    } catch(e) { setSourceError(e instanceof Error ? e.message : "Không thể lên lịch"); }
    finally { setScheduling(false); }
  };
  const refreshWpStatus = async () => {
    if (!existing) return;
    try { await api("POST", `/api/posts/${existing.id}/refresh-wp-status`); setExisting(await api<Post>("GET", `/api/posts/${existing.id}`)); }
    catch(e) { setSourceError(e instanceof Error ? e.message : "Không thể cập nhật trạng thái"); }
  };
  const hasContent = form.content_html.trim().length > 0;
  const wpConnected = !!status?.wordpress_connected;

  return (
    <>
      <Toolbar title={existing ? "Sửa bài viết" : "Bài viết mới"}
        count={existing ? <StatusBadge status={existing.status} /> : undefined}
        back={{ label: "Quay lại Soạn bài", onClick: () => navigate("/produce") }} />

      <div class="max-w-[900px] space-y-4 px-4 py-5">
        {/* Produce: generate a fresh draft (new articles only) */}
        {!existing && (
          <div class="card">
            <div class="card-zone space-y-3">
              <CardTitle>Soạn bài</CardTitle>
              <div class="grid gap-3 sm:grid-cols-2">
                <label class="field"><span>Từ khóa mục tiêu</span>
                  <input class="input" value={form.keyword} placeholder="wordpress seo tips"
                    onInput={(e) => set({ keyword: (e.target as HTMLInputElement).value })} />
                </label>
                <label class="field"><span>Kế hoạch nội dung (tùy chọn)</span>
                  <select class="input" value={form.plan_id ?? ""}
                    onChange={(e) => set({ plan_id: (e.target as HTMLSelectElement).value ? Number((e.target as HTMLSelectElement).value) : null })}>
                    <option value="">Không có kế hoạch</option>
                    {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
              </div>
              <label class="field"><span>Tiêu đề tạm hoặc góc tiếp cận (tùy chọn)</span>
                <input class="input" value={form.title} placeholder="Để trống để AI chọn"
                  onInput={(e) => set({ title: (e.target as HTMLInputElement).value })} />
              </label>
              <div class="flex flex-wrap items-center justify-between gap-3">
                <p class="text-xs text-muted">Tạo bản nháp dành cho người đọc để bạn chỉnh sửa bên dưới.</p>
                <button class="btn btn-secondary" onClick={generate} disabled={generating || !form.keyword.trim()}>
                  {generating ? <Loader2 size={16} class="animate-spin" /> : <Sparkles size={16} />} Generate article
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Article fields */}
        <div class="card">
          <div class="card-zone space-y-3">
            <CardTitle>Bài viết</CardTitle>
            <label class="field"><span>Tiêu đề</span>
              <input class="input" value={form.title}
                onInput={(e) => set({ title: (e.target as HTMLInputElement).value })} />
            </label>
            <label class="field"><span>Mô tả meta</span>
              <textarea class="input" rows={2} value={form.meta_description}
                onInput={(e) => set({ meta_description: (e.target as HTMLTextAreaElement).value })} />
            </label>
            <label class="field"><span>Nội dung (HTML)</span>
              <textarea class="input font-mono text-[0.8125rem]" rows={12} value={form.content_html}
                placeholder="Tạo ở trên hoặc viết HTML có cấu trúc tại đây."
                onInput={(e) => set({ content_html: (e.target as HTMLTextAreaElement).value })} />
            </label>
          </div>

          <div class="card-zone space-y-3">
            <SubHeading>Nguồn</SubHeading>
            <button class="btn btn-secondary" onClick={synthesize} disabled={!existing || !sources.length || synthesizing}>Tổng hợp từ nguồn đã lưu</button>
            <p class="text-xs text-muted">Hãy lưu bài viết trước. URL dữ liệu mẫu ngoại tuyến tách biệt với máy chủ trực tiếp được phép.</p>
            <div class="flex flex-wrap gap-2">
              <input class="input min-w-[250px] flex-1" aria-label="URL nguồn" placeholder="https://example.org/article" value={sourceUrl} onInput={(e) => setSourceUrl((e.target as HTMLInputElement).value)} />
              <select class="input w-auto" aria-label="Chế độ nguồn" value={sourceMode} onChange={(e) => setSourceMode((e.target as HTMLSelectElement).value as "fixture" | "live")}><option value="fixture">Dữ liệu mẫu ngoại tuyến</option><option value="live">Danh sách nguồn trực tiếp</option></select>
              <button class="btn btn-secondary" disabled={!existing || !sourceUrl} onClick={addSource}>Lưu nguồn</button>
            </div>
            {sourceError && <p class="text-xs text-warning">{sourceError}</p>}
            {sources.map((source) => <div class="text-sm" key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title || source.url}</a><p class="text-xs text-muted">{source.excerpt.slice(0, 240)}…</p></div>)}
          </div>

          {hasContent && (
            <div class="card-zone">
              <SubHeading>Xem trước</SubHeading>
              <div class="article-prose mt-2" dangerouslySetInnerHTML={{ __html: sanitizeHtml(form.content_html) }} />
            </div>
          )}

          <div class="card-zone">
            <SubHeading>Duyệt và lưu cục bộ</SubHeading>
            <button class="btn btn-secondary mt-3" disabled={!existing} onClick={checkSeo}>Kiểm tra SEO</button>
            <p class="text-xs text-muted">Kiểm tra cục bộ dựa trên các tiêu chí Rank Math thông dụng; không gọi plugin Rank Math.</p>
            {seoIssues.map(issue => <p class="text-xs" key={issue.code}>{issue.severity === "error" ? "Bắt buộc" : "Đề xuất"}: {issue.message}</p>)}
            <div class="field mt-3"><span>Các trang WordPress cục bộ</span>
              <div class="mt-2 flex flex-wrap gap-3">
                {(status?.local_sites || []).map(site => <label class="flex items-center gap-2 text-sm" key={site.key}>
                  <input type="checkbox" checked={form.site_keys.includes(site.key)} onChange={e => set({site_keys:(e.target as HTMLInputElement).checked ? [...form.site_keys,site.key] : form.site_keys.filter(k=>k!==site.key)})} />
                  {site.name} — {site.url}
                </label>)}
              </div>
            </div>
            {(existing?.targets || []).map(target => <p class="text-xs" key={target.site_key}>
              {target.site_key}: {target.delivery_state}{target.scheduled_at && ` · ${new Date(target.scheduled_at).toLocaleString()}`}{target.published_url && <> · <a href={target.published_url} target="_blank" rel="noreferrer">{target.published_url}</a></>}{target.last_error && ` · ${target.last_error}`}
            </p>)}
            <div class="mt-3 flex flex-wrap items-end justify-between gap-3">
              <div class="w-full space-y-2">
                <span class="text-xs text-muted">Lên lịch từng trang qua plugin WordPress cục bộ</span>
                {form.site_keys.map(key => <div class="flex flex-wrap items-end gap-2" key={key}>
                  <label class="field"><span>{key} · {existing?.targets?.find(t=>t.site_key===key)?.delivery_state || "draft"}</span>
                    <input type="datetime-local" class="input" value={form.schedule_by_site[key] || ""} onInput={e=>set({schedule_by_site:{...form.schedule_by_site,[key]:(e.target as HTMLInputElement).value}})} />
                  </label>
                  <button class="btn btn-secondary" onClick={()=>scheduleLocal(key)} disabled={scheduling || !existing || !form.schedule_by_site[key] || !existing.targets?.some(t=>t.site_key===key && ["approved","failed","scheduled","schedule_failed"].includes(t.delivery_state))}>{existing?.targets?.some(t=>t.site_key===key && t.delivery_state==="schedule_failed") ? `Retry ${key}` : `Schedule ${key}`}</button>
                </div>)}
              </div>
              <div class="mb-0.5 flex items-center gap-2">
                <button class="btn btn-secondary" onClick={refreshWpStatus} disabled={!existing?.targets?.some(t=>t.wp_post_id)}>Cập nhật trạng thái WP</button>
                <button class="btn btn-secondary" onClick={revokeApproval} disabled={!existing}>Thu hồi duyệt</button>
                <button class="btn btn-secondary" onClick={approve} disabled={approving || !hasContent || !form.site_keys.length}>Duyệt bản sửa</button>
                <button class="btn btn-secondary" onClick={publishNow} disabled={publishing || saving || !hasContent || !wpConnected || !existing || !existing.targets?.some(t=>["approved","failed","staged"].includes(t.delivery_state))}>
                  {publishing ? <Loader2 size={16} class="animate-spin" /> : <Send size={16} />} Stage draft
                </button>
                <button class="btn btn-primary" onClick={save} disabled={saving || publishing}>
                  {saving ? <Loader2 size={16} class="animate-spin" /> : <Save size={16} />}
                  Save draft
                </button>
              </div>
            </div>
            {!wpConnected && <p class="mt-2 text-xs text-muted">Cấu hình ENABLE_LOCAL_PUBLISH và LOCAL_WP_SITES để lưu bản nháp cục bộ.</p>}
          </div>
        </div>
      </div>
    </>
  );
}
