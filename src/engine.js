// Logic so khớp thuần, không đụng tới Chrome API, để test được bằng node.
import { buildMatcher } from './matcher.js';
import { parsePattern, resolveVersion } from './pattern.js';

// Đa số công nghệ chỉ có 1-2 loại dấu hiệu; dùng chung một mảng rỗng cho các trường còn lại
// để khỏi tạo hơn trăm nghìn mảng. Vì dùng chung nên không được push thẳng vào các trường này.
const NONE = Object.freeze([]);
const list = (v) => (v === undefined ? NONE : Array.isArray(v) ? v : [v]);
const patterns = (v) => (v === undefined ? NONE : list(v).map(parsePattern));
const pairs = (o) => (o === undefined ? NONE : Object.entries(o).flatMap(([k, v]) => list(v).map((p) => [k, parsePattern(p)])));
const ref = (s) => { const [name, tag] = s.split('\\;'); return { name, confidence: Number(tag?.split(':')[1]) || 100 }; };

// Tên cookie trong dữ liệu có ba dạng: thường, wildcard "_ga_*", và regex "connect\.sid".
function cookieMatcher(key) {
  if (key instanceof RegExp) return key;
  if (key.includes('\\')) return new RegExp(`^${key}$`);
  return new RegExp(`^${key.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`);
}

function domMatchers(dom) {
  if (!dom) return NONE;
  if (Array.isArray(dom)) return dom.map((selector) => ({ selector, kind: 'exists', pattern: parsePattern('') }));
  return Object.entries(dom).flatMap(([selector, checks]) => [
    ...(checks.exists !== undefined ? [{ selector, kind: 'exists', pattern: parsePattern(checks.exists) }] : []),
    ...(checks.text !== undefined ? [{ selector, kind: 'text', pattern: parsePattern(checks.text) }] : []),
    ...pairs(checks.attributes).map(([attr, pattern]) => ({ selector, kind: 'attr', attr, pattern })),
    // checks.properties chỉ có ở React và Preact, đã được dò trong collectMain.
  ]);
}

const CONTENT = ['scriptSrc', 'scripts', 'html', 'css', 'text', 'url', 'xhr', 'robots'];
const NAMED = ['js', 'headers', 'meta', 'dns', 'probe'];

export function compile(data, extraRules = []) {
  const techs = new Map();
  for (const [name, t] of Object.entries(data.technologies)) {
    const tech = {
      name, cats: t.cats, website: t.website, icon: t.icon && `data/logos/${encodeURIComponent(t.icon)}`,
      implies: t.implies ? list(t.implies).map(ref) : NONE, requires: t.requires ? list(t.requires).map((s) => ref(s).name) : NONE,
      requiresCategory: list(t.requiresCategory), excludes: t.excludes ? list(t.excludes).map((s) => ref(s).name) : NONE,
      js: pairs(t.js), headers: pairs(t.headers), meta: pairs(t.meta), dns: pairs(t.dns), probe: pairs(t.probe),
      cookies: t.cookies ? pairs(t.cookies).map(([k, p]) => [cookieMatcher(k), p]) : NONE,
      dom: domMatchers(t.dom), resource: NONE, runtime: null,
    };
    for (const k of CONTENT) tech[k] = patterns(t[k]);
    techs.set(name, tech);
  }
  for (const r of extraRules) {
    if (!techs.has(r.name)) {
      if (!r.cats) throw new Error(`Rule mới "${r.name}" thiếu cats`);
      const empty = Object.fromEntries(['implies', 'requires', 'requiresCategory', 'excludes', 'cookies', 'dom', 'resource', ...NAMED, ...CONTENT].map((k) => [k, NONE]));
      techs.set(r.name, { ...empty, name: r.name, cats: r.cats, runtime: null });
    }
    const t = techs.get(r.name);
    const add = (field, items) => { if (items.length) t[field] = [...t[field], ...items]; };
    for (const field of list(r.replace)) t[field] = NONE;
    add('js', list(r.js).map((p) => [p, parsePattern('')]));
    add('js', list(r.ver).map((p) => [p, parsePattern(/^(\d.*)?/)]));
    add('headers', pairs(r.headers));
    add('meta', pairs(r.meta));
    add('cookies', list(r.cookies).map((re) => [re, parsePattern('')]));
    add('dom', domMatchers(r.dom));
    add('resource', patterns(r.resource));
    add('html', patterns(r.html));
    add('scripts', list(r.code).map((re) => Object.assign(parsePattern(re), { strong: true })));
    t.runtime = r.runtime ?? null;
    if (r.icon) t.icon = r.icon[0] === '=' ? techs.get(r.icon.slice(1))?.icon : `logos/${r.icon}`;
    // Bằng chứng của rule bổ sung là đủ chắc, nên implies của nó cũng chắc.
    add('implies', list(r.implies).filter((name) => !t.implies.some((i) => i.name === name)).map((name) => ({ name, confidence: 100 })));
  }
  return { techs, categories: data.categories, index: buildIndex(techs) };
}

// Chỉ mục ngược: dấu hiệu -> [công nghệ, pattern]. Nhờ vậy chỉ xét những công nghệ
// có liên quan tới dấu vết đang có, thay vì duyệt cả bộ mẫu.
function buildIndex(techs) {
  const push = (map, key, entry) => { if (map.has(key)) map.get(key).push(entry); else map.set(key, [entry]); };
  const index = { cookies: [], dom: new Map(), runtime: new Map(), content: {} };
  for (const field of NAMED) index[field] = new Map();
  const content = Object.fromEntries([...CONTENT, 'resource'].map((k) => [k, { literals: new Map(), always: [] }]));

  for (const [name, t] of techs) {
    for (const [path, p] of t.js) push(index.js, path, [name, p]);
    for (const field of ['headers', 'meta']) for (const [key, p] of t[field]) push(index[field], key.toLowerCase(), [name, p]);
    for (const field of ['dns', 'probe']) for (const [key, p] of t[field]) push(index[field], key, [name, p]);
    for (const [re, p] of t.cookies) index.cookies.push([re, name, p]);
    for (const m of t.dom) push(index.dom, m.selector, [name, m]);
    if (t.runtime) push(index.runtime, t.runtime, name);
    for (const k in content) for (const p of t[k]) p.literal ? push(content[k].literals, p.literal, [name, p]) : content[k].always.push([name, p]);
  }
  for (const [k, { literals, always }] of Object.entries(content)) {
    index.content[k] = { find: buildMatcher([...literals.keys()]), entries: [...literals.values()], always };
  }
  return index;
}

// Những gì cần hỏi trang: đường dẫn biến JS và selector kèm thuộc tính cần đọc.
export function queries({ techs }) {
  const js = new Set(), dom = new Map(), probe = new Set();
  for (const t of techs.values()) {
    for (const [path] of t.js) js.add(path);
    for (const [path] of t.probe) probe.add(path);
    for (const m of t.dom) {
      const q = dom.get(m.selector) ?? { text: false, attrs: new Set() };
      if (m.kind === 'text') q.text = true;
      if (m.kind === 'attr') q.attrs.add(m.attr);
      dom.set(m.selector, q);
    }
  }
  return { js: [...js], dom: [...dom].map(([s, q]) => [s, q.text, [...q.attrs]]), probe: [...probe] };
}

const clip = (s, n = 140) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const RUNTIME_VERSION = parsePattern(/^(\d.*)?/);

// Mẫu tên file như /angular.*\.js/ không được khớp nhờ tên miền của chính trang đó
// (https://angular.dev/main.js). Khi kết quả bắt đầu trong tên miền rồi lấn sang đường dẫn
// thì so lại, chỉ với phần đường dẫn.
function matchScriptUrl(url, re, pageHost) {
  const m = url.match(re);
  if (!m) return null;
  const host = url.match(/^https?:\/\/([^/?#]+)/);
  if (!host || host[1] !== pageHost || m.index === 0 || m.index >= host[0].length || m.index + m[0].length <= host[0].length) return m;
  return url.slice(host[0].length).match(re);
}

// Tên miền gốc, đủ dùng để biết hai host có cùng chủ: cdn.shop.com.vn và www.shop.com.vn -> shop.com.vn
const site = (host) => { const p = host.split('.'); return p.slice(p.length > 2 && p.at(-1).length === 2 && p.at(-2).length <= 3 ? -3 : -2).join('.'); };
const hostOf = (url) => url?.match(/^https?:\/\/([^/?#]+)/)?.[1];

// So một lô dấu vết. Trả về Map<công nghệ, { evidence, versions, confidence, onlyInCode }>.
// signals: xem collect.js và gather.js. Trường nào thiếu thì coi như không có dấu vết.
export function match(signals, { index }) {
  const hits = new Map();
  const hit = (name, text, pattern, m, inCode = false) => {
    let h = hits.get(name);
    if (!h) hits.set(name, h = { evidence: new Set(), versions: [], confidence: 0, onlyInCode: true });
    h.onlyInCode &&= inCode;
    h.evidence.add(text);
    h.confidence += pattern.confidence;
    const v = resolveVersion(pattern.version, m);
    if (v) h.versions.push(v);
  };
  const test = (name, label, value, pattern) => {
    const m = String(value).match(pattern.re);
    if (m) hit(name, label, pattern, m);
  };

  for (const [path, v] of Object.entries(signals.globals ?? {})) for (const [name, p] of index.js.get(path) ?? []) test(name, `JS: window.${path}`, v, p);
  for (const [key, v] of Object.entries(signals.runtime ?? {})) if (v) for (const name of index.runtime.get(key) ?? []) hit(name, 'Runtime: framework để lại dấu trên trang', RUNTIME_VERSION, String(v).match(RUNTIME_VERSION.re));
  for (const [key, v] of Object.entries(signals.headers ?? {})) for (const [name, p] of index.headers.get(key) ?? []) test(name, `Header ${key}: ${clip(v)}`, v, p);
  for (const [key, v] of signals.meta ?? []) for (const [name, p] of index.meta.get(key) ?? []) test(name, `Meta ${key}: ${clip(v)}`, v, p);
  for (const [cookie, v] of signals.cookies ?? []) {
    for (const [re, name, p] of index.cookies) if (re.test(cookie)) test(name, `Cookie: ${cookie}`, v, p);
    // fetch không cho đọc Set-Cookie, nên dựng lại từ cookie đang có.
    for (const [name, p] of index.headers.get('set-cookie') ?? []) test(name, `Header set-cookie: ${cookie}`, `${cookie}=${v}`, p);
  }
  for (const [selector, found] of Object.entries(signals.dom ?? {})) {
    for (const [name, m] of index.dom.get(selector) ?? []) {
      const label = `DOM: ${selector}${m.kind === 'attr' ? ` [${m.attr}]` : ''}`;
      const values = m.kind === 'exists' ? [''] : m.kind === 'text' ? found.text : found.attrs[m.attr] ?? [];
      for (const v of values) test(name, label, v, m.pattern);
    }
  }
  for (const [type, values] of Object.entries(signals.dns ?? {})) for (const v of values) for (const [name, p] of index.dns.get(type) ?? []) test(name, `DNS ${type}: ${clip(v)}`, v, p);
  for (const [path, v] of Object.entries(signals.probe ?? {})) for (const [name, p] of index.probe.get(path) ?? []) test(name, `Đường dẫn: ${path}`, v, p);

  const pageHost = signals.pageHost ?? hostOf(signals.pageUrl);
  // Thư viện nằm trong widget của bên thứ ba thì chưa chắc là của trang này.
  const ownCode = (doc) => { const host = hostOf(doc.label); return !host || (pageHost && site(host) === site(pageHost)); };
  const scan = (kind, title, docs, describe) => {
    const { find, entries, always } = index.content[kind];
    for (const doc of docs ?? []) {
      if (!doc.text) continue;
      const check = ([name, p]) => {
        const m = kind === 'scriptSrc' ? matchScriptUrl(doc.text, p.re, pageHost) : doc.text.match(p.re);
        if (m) hit(name, `${title}: ${describe(doc, m)}`, p, m, kind === 'scripts' && !(p.strong && ownCode(doc)));
      };
      always.forEach(check);
      for (const id of find(doc.text.toLowerCase())) entries[id].forEach(check);
    }
  };
  const urls = (l) => l?.map((text) => ({ text }));
  const byUrl = (doc) => clip(doc.text);
  const byFile = (doc, m) => (doc.label ? `${clip(doc.label, 100)} → ${clip(m[0], 80)}` : clip(m[0]));
  scan('scriptSrc', 'URL script', urls(signals.scriptUrls), byUrl);
  scan('scripts', 'Mã JS', signals.scripts, byFile);
  scan('html', 'HTML', signals.html, byFile);
  scan('css', 'CSS', signals.css, byFile);
  scan('text', 'Nội dung', [{ text: signals.text }], byFile);
  scan('url', 'URL trang', [{ text: signals.pageUrl }], byUrl);
  scan('xhr', 'Gọi API', urls(signals.xhrUrls), byUrl);
  scan('robots', 'robots.txt', [{ text: signals.robots }], byFile);
  scan('resource', 'URL', urls(signals.resources), byUrl);
  return hits;
}

// Gộp kết quả của nhiều lô rồi suy luận.
// Trả về [{ name, catId, cat, website, icon, version, confidence, evidence }], xếp theo độ ưu tiên của category.
export function conclude(batches, { techs, categories }) {
  const direct = new Map();
  for (const name of techs.keys()) {
    const parts = batches.map((b) => b.get(name)).filter(Boolean);
    if (!parts.length) continue;
    // Bản dài nhất thường là đầy đủ nhất: "3.5.45" thay vì "3".
    const version = parts.flatMap((p) => p.versions).reduce((a, b) => (b.length > (a?.length ?? 0) ? b : a), null);
    const total = parts.reduce((n, p) => n + p.confidence, 0);
    // Một chuỗi nằm trong mã JS chưa chứng minh trang thật sự dùng công nghệ đó (trừ các mẫu code, xem rules.js).
    const limit = parts.every((p) => p.onlyInCode) ? 50 : 100;
    direct.set(name, { version, confidence: Math.min(limit, total), evidence: [...new Set(parts.flatMap((p) => [...p.evidence]))] });
  }
  return settle(direct, techs).map(([name, r]) => {
    const t = techs.get(name);
    return { name, catId: t.cats[0], cat: categories[t.cats[0]]?.name ?? 'Khác', website: t.website, icon: t.icon, ...r };
  }).sort((a, b) => priority(techs, categories, a) - priority(techs, categories, b) || a.cat.localeCompare(b.cat) || b.confidence - a.confidence || a.name.localeCompare(b.name));
}

export const detect = (signals, db) => conclude([match(signals, db)], db);

const priority = (techs, categories, r) => categories[techs.get(r.name).cats[0]]?.priority ?? 99;

// Áp requires / implies / excludes tới khi ổn định. Plugin WordPress chỉ được nhận khi đã có WordPress.
function settle(direct, techs) {
  // A loại B khi bằng chứng của A không yếu hơn. Nếu hai bên loại lẫn nhau
  // (Angular / AngularJS) thì chỉ bên yếu hơn bị loại; ngang nhau thì giữ cả hai.
  const banned = new Set();
  for (const [name, { confidence }] of direct) {
    const t = techs.get(name);
    if (t.requires.length || t.requiresCategory.length) continue;
    for (const other of t.excludes) {
      const rival = direct.get(other)?.confidence ?? 0;
      const mutual = techs.get(other)?.excludes.includes(name);
      if (mutual ? confidence > rival : confidence >= rival) banned.add(other);
    }
  }
  const accepted = new Map();
  const cats = new Set();
  let changed = true;
  const accept = (name, result) => {
    accepted.set(name, result);
    for (const c of techs.get(name).cats) cats.add(c);
    changed = true;
  };
  while (changed) {
    changed = false;
    for (const [name, result] of direct) {
      if (accepted.has(name) || banned.has(name)) continue;
      const t = techs.get(name);
      const free = !t.requires.length && !t.requiresCategory.length;
      if (free || t.requires.some((r) => accepted.has(r)) || t.requiresCategory.some((c) => cats.has(c))) accept(name, result);
    }
    for (const [name, result] of [...accepted]) {
      for (const i of techs.get(name).implies) {
        if (!techs.has(i.name) || banned.has(i.name) || accepted.has(i.name)) continue;
        const own = direct.get(i.name);
        accept(i.name, {
          version: own?.version ?? null,
          confidence: Math.max(own?.confidence ?? 0, Math.min(result.confidence, i.confidence)),
          evidence: [...(own?.evidence ?? []), `Suy ra: từ ${name}`],
        });
      }
    }
  }
  return [...accepted];
}
