import { useEffect, useState } from "preact/hooks";
import { TileIcon } from "@clawnify/app/client";

type Item = { id: string; label: string; icon: string; href: string; home?: boolean };
const SEEN = "clawnify_clone_notice_seen";
const DISMISSED = "clawnify_clone_card_dismissed";
const links = [
  { title: "Tôi cung cấp công cụ AI cho khách hàng", detail: "Cấp không gian làm việc riêng cho từng khách hàng và cung cấp ứng dụng dưới thương hiệu của bạn.", cta: "Clawnify cho đại lý", href: "https://www.clawnify.com/for-agencies" },
  { title: "Tôi đang xây dựng doanh nghiệp ứng dụng AI", detail: "Bắt đầu với ứng dụng và tác nhân có sẵn, rồi điều chỉnh theo cách doanh nghiệp vận hành.", cta: "Đặt lịch trao đổi", href: "https://calendar.google.com/calendar/appointments/schedules/AcZssZ0BULys3wL9WXgaMyeJPTE96AoOr9W2jTc4X4tVCyrIlB0UPURy5l8jyjyARrvDBTi3-TyT17EI?gv=true" },
  { title: "Tôi muốn dùng cho công ty", detail: "Dùng Clawnify với tài khoản nhóm, các công cụ đã kết nối và tác nhân AI làm việc trong ứng dụng.", cta: "Dùng thử Clawnify", href: "https://www.clawnify.com/open-source" },
];
function sourceUrl(href: string) {
  const url = new URL(href);
  url.searchParams.set("utm_source", "self-hosted-app");
  url.searchParams.set("utm_medium", "app");
  url.searchParams.set("utm_campaign", "clone-notice");
  url.searchParams.set("utm_content", "SEO");
  return url.toString();
}
export function StandaloneNav({ items, active, navigate }: { items: Item[]; active: string; navigate: (href: string) => void }) {
  const [selfHosted, setSelfHosted] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [cardVisible, setCardVisible] = useState(false);
  useEffect(() => {
    const host = location.hostname.toLowerCase();
    if (["clawnify.com", "clawnify.app", "myclawnify.com"].some(domain => host === domain || host.endsWith(`.${domain}`))) return;
    let live = true;
    fetch("/__clawnify/presence.js", { credentials: "omit", cache: "no-store" }).then(res => {
      if (!live || (res.ok && (res.headers.get("content-type") || "").includes("javascript"))) return;
      setSelfHosted(true);
      setCardVisible(localStorage.getItem(DISMISSED) !== "1");
      setDialogOpen(localStorage.getItem(SEEN) !== "1");
    }).catch(() => {});
    return () => { live = false; };
  }, []);
  const close = () => { localStorage.setItem(SEEN, "1"); setDialogOpen(false); };
  const go = (event: MouseEvent, href: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault(); navigate(href);
  };
  return <>
    <aside class="seo-nav">
      <a class="seo-nav-brand" href="/produce" onClick={e => go(e, "/produce")}>⌕ <span>SEO</span></a>
      <nav class="seo-nav-items" aria-label="Điều hướng chính">{items.map(item =>
        <a key={item.id} class="seo-nav-item" href={item.href} aria-current={active === item.id ? "page" : undefined} onClick={e => go(e, item.href)}>
          <TileIcon icon={item.icon} seed={item.id} /><span>{item.label}</span>
        </a>)}</nav>
      {selfHosted && cardVisible && <div class="seo-clone-card">
        <button class="seo-clone-close" aria-label="Ẩn giới thiệu" onClick={() => { localStorage.setItem(DISMISSED, "1"); setCardVisible(false); }}>×</button>
        <strong>Được xây dựng trên Clawnify</strong>
        <p>Bạn cung cấp công cụ AI cho khách hàng hoặc đang xây dựng doanh nghiệp ứng dụng AI?</p>
        <button class="btn btn-secondary" onClick={() => setDialogOpen(true)}>Xem Clawnify có thể hỗ trợ gì</button>
      </div>}
    </aside>
    {selfHosted && dialogOpen && <div class="seo-clone-backdrop" role="presentation" onClick={close}>
      <section class="seo-clone-dialog" role="dialog" aria-modal="true" aria-labelledby="seo-clone-title" onClick={e => e.stopPropagation()}>
        <button class="seo-clone-close" aria-label="Đóng" onClick={close}>×</button>
        <h2 id="seo-clone-title">Bạn đang chạy bản SEO của riêng mình</h2>
        <p>SEO là ứng dụng mã nguồn mở của Clawnify. Bạn có thể sử dụng và tùy chỉnh ứng dụng này.</p>
        <div class="seo-clone-links">{links.map(link => <a href={sourceUrl(link.href)} target="_blank" rel="noopener noreferrer">
          <strong>{link.title}</strong><span>{link.detail}</span><em>{link.cta} ↗</em>
        </a>)}</div>
        <button class="btn btn-primary" onClick={close}>Tiếp tục vào SEO</button>
      </section>
    </div>}
  </>;
}
