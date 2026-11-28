import { marked } from 'marked';

/** 把 agent 产出的 Markdown 渲染为安全的 HTML（去掉脚本、内联事件、危险链接） */
export function renderMarkdown(md: string): string {
  const raw = marked.parse(md || '', { async: false, gfm: true, breaks: true }) as string;
  const doc = new DOMParser().parseFromString(`<div>${raw}</div>`, 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta,form').forEach((el) => el.remove());
  doc.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) el.removeAttribute(attr.name);
      if ((name === 'href' || name === 'src') && val.startsWith('javascript:')) el.removeAttribute(attr.name);
    }
    if (el.tagName === 'A') { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noreferrer'); }
  });
  return doc.body.firstElementChild?.innerHTML ?? '';
}
