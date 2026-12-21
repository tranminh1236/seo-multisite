import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';
import { useApp } from '../context';
type Link = {id:number;source_site:string;source_url:string;target_site:string;target_url:string;anchor:string;status:string;checked_at:string|null;last_error:string|null};
const blank = {source_site:'',source_url:'',target_site:'',target_url:'',anchor:''};
export function Backlinks() {
  const {status} = useApp();
  const sites = status?.local_sites || [];
  const [links,setLinks] = useState<Link[]>([]);
  const [form,setForm] = useState(blank);
  const [editing,setEditing] = useState<number|null>(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const reload = () => api<Link[]>('GET','/api/backlinks').then(setLinks).catch(e=>setError(e.message));
  useEffect(()=>{reload();},[]);
  const save = async () => {
    setBusy(true);setError('');
    try { await api(editing?'PUT':'POST',editing?`/api/backlinks/${editing}`:'/api/backlinks',form);setForm(blank);setEditing(null);await reload(); }
    catch(e:any){setError(e.message);} finally{setBusy(false);}
  };
  const act = async (method:string,id:number) => {setBusy(true);setError('');try{await api(method,`/api/backlinks/${id}${method==='POST'?'/check':''}`);await reload();}catch(e:any){setError(e.message);}finally{setBusy(false);}};
  return <div class="mx-auto max-w-5xl p-6 space-y-6"><div><h1 class="text-2xl font-semibold">Liên kết ngược</h1><p class="text-sm text-muted">Ghi lại liên kết giữa các trang đã đăng ký. Kiểm tra chỉ đọc trang nguồn, không thêm liên kết.</p></div>
    {error&&<p role="alert" class="text-red-600">{error}</p>}
    <div class="rounded-lg border p-4 space-y-3"><h2 class="font-semibold">{editing?'Edit backlink':'Add backlink'}</h2>
      <div class="grid gap-3 md:grid-cols-2"><label>Trang nguồn<select class="input" value={form.source_site} onChange={e=>setForm({...form,source_site:(e.target as HTMLSelectElement).value})}><option value="">Chọn trang</option>{sites.map(s=><option value={s.key}>{s.name}</option>)}</select></label><label>Trang đích<select class="input" value={form.target_site} onChange={e=>setForm({...form,target_site:(e.target as HTMLSelectElement).value})}><option value="">Chọn trang</option>{sites.map(s=><option value={s.key}>{s.name}</option>)}</select></label>
      {(['source_url','target_url','anchor'] as const).map(key=><label class={key==='anchor'?'md:col-span-2':''}>{key.replace('_',' ')}<input class="input" value={form[key]} onInput={e=>setForm({...form,[key]:(e.target as HTMLInputElement).value})}/></label>)}</div>
      <button class="btn btn-primary" disabled={busy} onClick={save}>Lưu</button> {editing&&<button class="btn btn-secondary" onClick={()=>{setEditing(null);setForm(blank);}}>Hủy</button>}
    </div><div class="space-y-3">{links.map(link=><div class="rounded-lg border p-4" key={link.id}><div class="font-medium">{link.source_site} → {link.target_site} · {link.anchor}</div><div class="break-all text-sm">{link.source_url}<br/>{link.target_url}</div><div class="text-sm">{link.status}{link.checked_at&&` · kiểm tra lúc ${link.checked_at}`}{link.last_error&&` · ${link.last_error}`}</div><div class="mt-2 flex gap-2"><button class="btn btn-secondary" disabled={busy} onClick={()=>act('POST',link.id)}>Kiểm tra</button><button class="btn btn-secondary" disabled={busy} onClick={()=>{setEditing(link.id);setForm({source_site:link.source_site,source_url:link.source_url,target_site:link.target_site,target_url:link.target_url,anchor:link.anchor});}}>Sửa</button><button class="btn btn-secondary" disabled={busy} onClick={()=>act('DELETE',link.id)}>Xóa</button></div></div>)}{!links.length&&<p class="text-muted">Chưa có liên kết ngược nào.</p>}</div></div>;
}
