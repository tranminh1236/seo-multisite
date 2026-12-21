/** Narrow, browser-side HTML allowlist for untrusted editor/model previews. */
const ALLOWED = new Set(['P','H2','H3','H4','UL','OL','LI','STRONG','EM','B','I','BLOCKQUOTE','A','BR','CODE','PRE','HR','TABLE','THEAD','TBODY','TR','TH','TD']);
const DROP = new Set(['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','FORM','INPUT','BUTTON','LINK','META','BASE','VIDEO','AUDIO']);
export function sanitizeHtml(input: string): string {
  const doc = new DOMParser().parseFromString(input, 'text/html');
  const clean = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.COMMENT_NODE) { child.remove(); continue; }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      if (DROP.has(el.tagName)) { el.remove(); continue; }
      clean(el);
      if (!ALLOWED.has(el.tagName)) { el.replaceWith(...Array.from(el.childNodes)); continue; }
      const href = el.tagName === 'A' ? el.getAttribute('href') : null;
      for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
      if (href) {
        try {
          const url = new URL(href, window.location.origin);
          if (['http:','https:'].includes(url.protocol)) {
            el.setAttribute('href', url.href);
            el.setAttribute('target', '_blank');
            el.setAttribute('rel', 'noopener noreferrer');
          }
        } catch { /* strip unsafe link */ }
      }
    }
  };
  clean(doc.body);
  return doc.body.innerHTML;
}
