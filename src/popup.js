import { html, render, useEffect, useMemo, useRef, useState } from './vendor/preact-htm.js';
import { startScan } from './scan.js';
import { toSections, toText } from './sections.js';

// Preact tự thoát ký tự cho mọi chuỗi, nên dữ liệu lấy từ trang không thể chèn HTML vào popup.
const MAX_EVIDENCE = 8;

function Logo({ tech }) {
  const [broken, setBroken] = useState(false);
  if (!tech.icon || broken) return html`<span class="logo letter" aria-hidden="true">${tech.name[0].toUpperCase()}</span>`;
  return html`<span class="logo"><img src=${tech.icon} alt="" loading="lazy" onError=${() => setBroken(true)} /></span>`;
}

function Evidence({ tech, id }) {
  const shown = tech.evidence.slice(0, MAX_EVIDENCE);
  const rest = tech.evidence.length - shown.length;
  return html`<div class="evidence" id=${id}>
    <p><strong>${tech.name}</strong>, ${tech.cat}${tech.confidence < 100 ? `, độ chắc chắn ${tech.confidence}%` : ''}
      ${/^https?:/.test(tech.website ?? '') && html`<a href=${tech.website} target="_blank" rel="noreferrer">Trang chủ</a>`}</p>
    <dl>${shown.map((e) => {
      const i = e.indexOf(': ');
      const [kind, value] = [e.slice(0, i), e.slice(i + 2)];
      return html`<dt>${kind}</dt><dd>${/^(Runtime|Suy ra)$/.test(kind) ? value : html`<code>${value}</code>`}</dd>`;
    })}</dl>
    ${rest > 0 && html`<p>và ${rest} dấu vết khác</p>`}
  </div>`;
}

function Tech({ tech, open, onToggle }) {
  const id = `e-${tech.name}`;
  return html`
    <button class="tech" aria-expanded=${open} aria-controls=${id} onClick=${onToggle} title=${[tech.name, tech.version].filter(Boolean).join(' ')}>
      <${Logo} key=${tech.icon} tech=${tech} />
      <span class="name">${tech.name}</span>
      ${tech.version && html`<span class="version">${tech.version}</span>`}
    </button>
    ${open && html`<${Evidence} tech=${tech} id=${id} />`}`;
}

function Grid({ items, open, setOpen }) {
  return html`<div class="grid">${items.map((t) => html`<${Tech} key=${t.name} tech=${t} open=${open === t.name} onToggle=${() => setOpen(open === t.name ? null : t.name)} />`)}</div>`;
}

function CopyButton({ text }) {
  const [state, setState] = useState('Sao chép');
  const timer = useRef();
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); setState('Đã chép'); } catch { setState('Lỗi sao chép'); }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('Sao chép'), 1500);
  };
  return html`<button class="copy" onClick=${copy}>${state}</button>`;
}

function App() {
  const [s, setS] = useState({ host: '', items: null, step: 'Đọc trang', progress: null, notes: [], error: null });
  const [extra, setExtra] = useState(localStorage.extra === '1');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(null);
  const scan = useRef();
  useEffect(() => { scan.current = startScan({ extra, onChange: (part) => setS((old) => ({ ...old, ...part })) }); }, []);

  const items = s.items ?? [];
  const { sections, maybe } = useMemo(() => {
    const word = query.trim().toLowerCase();
    const list = word ? items.filter((t) => `${t.name} ${t.cat}`.toLowerCase().includes(word)) : items;
    return { sections: toSections(list.filter((t) => t.confidence === 100)), maybe: list.filter((t) => t.confidence < 100) };
  }, [s.items, query]);
  const nothing = !sections.length && !maybe.length;
  const sure = items.filter((t) => t.confidence === 100).length;

  const toggleExtra = (e) => {
    const on = e.currentTarget.checked;
    localStorage.extra = on ? '1' : '0';
    setExtra(on);
    scan.current.setExtra(on);
  };

  return html`
    <header>
      <div class="top">
        <h1>${s.host || 'Techstack Detector'}</h1>
        ${items.length > 0 && html`<${CopyButton} text=${() => toText(s.url, items)} />`}
      </div>
      <p id="status" role="status">${s.step ? `${s.step}…` : s.error ? 'Không quét được' : `${sure} công nghệ${items.length > sure ? `, ${items.length - sure} chưa chắc` : ''}`}</p>
      <div class=${`bar ${s.step ? (s.progress == null ? 'busy' : '') : 'done'}`}><i style=${{ transform: `scaleX(${s.progress ?? 1})` }}></i></div>
    </header>
    <main>
      ${items.length > 12 && html`<input class="filter" type="search" placeholder="Lọc theo tên hoặc loại" aria-label="Lọc theo tên hoặc loại" value=${query} onInput=${(e) => setQuery(e.currentTarget.value)} />`}
      ${s.error && html`<p class="message">${s.error}</p>`}
      ${!s.items && !s.error && html`<div class="grid" aria-hidden="true">${Array.from({ length: 8 }, () => html`<div class="tech ghost"><span class="logo"></span><span class="name"></span></div>`)}</div>`}
      ${s.items && nothing && !s.step && html`<p class="message">${query ? `Không có công nghệ nào khớp “${query}”.` : 'Trang này không để lộ dấu vết công nghệ nào.'}</p>`}
      ${sections.map(([title, list]) => html`<section key=${title}><h2>${title}</h2><${Grid} items=${list} open=${open} setOpen=${setOpen} /></section>`)}
      ${maybe.length > 0 && html`<details class="maybe" key="maybe" open=${Boolean(query)}><summary>Chưa chắc (${maybe.length})</summary>
        <p>Dấu vết yếu, thường là một chuỗi nằm trong mã JS.</p>
        <${Grid} items=${maybe} open=${open} setOpen=${setOpen} /></details>`}
      ${s.notes.map((n) => html`<p class="note" key=${n}>${n}</p>`)}
    </main>
    <footer>
      <label><input type="checkbox" role="switch" id="extra" checked=${extra} onChange=${toggleExtra} />
        <span>Tra thêm DNS và đường dẫn<small>Gửi tên miền này tới dns.google</small></span></label>
    </footer>`;
}

render(html`<${App} />`, document.getElementById('app'));
