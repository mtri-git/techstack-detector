import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { EXTRA_RULES } from '../src/rules.js';
import { compile, conclude, detect, match, queries } from '../src/engine.js';
import { buildMatcher } from '../src/matcher.js';
import { toSections } from '../src/sections.js';
import { parsePattern, requiredLiteral, resolveVersion } from '../src/pattern.js';

const data = JSON.parse(readFileSync(new URL('../src/data/fingerprints.json', import.meta.url), 'utf8'));
const db = compile(data, EXTRA_RULES);
const run = (signals) => Object.fromEntries(detect(signals, db).map((t) => [t.name, t]));

test('dữ liệu thật biên dịch được và mọi implies đều tồn tại', () => {
  assert.ok(db.techs.size > 7000);
  for (const t of db.techs.values()) for (const i of t.implies) assert.ok(db.techs.has(i.name), `${t.name} -> ${i.name}`);
  assert.equal(new Set(EXTRA_RULES.map((r) => r.name)).size, EXTRA_RULES.length);
  // Regex được tạo muộn, nên phải chủ động tạo hết ở đây để bắt regex hỏng khi cập nhật dữ liệu.
  for (const t of db.techs.values()) {
    const all = [...['js', 'headers', 'meta', 'dns', 'probe', 'cookies'].flatMap((k) => t[k].map(([, p]) => p)), ...t.dom.map((m) => m.pattern),
      ...['scriptSrc', 'scripts', 'html', 'css', 'text', 'url', 'xhr', 'robots', 'resource'].flatMap((k) => t[k])];
    for (const p of all) assert.ok(p.re instanceof RegExp, t.name);
  }
});

test('không có dấu vết thì không ra gì', () => {
  assert.deepEqual(detect({ headers: null }, db), []);
});

test('mọi loại dấu vết đều được so', () => {
  const custom = compile({ categories: { 1: { name: 'C', priority: 1 } }, technologies: Object.fromEntries(Object.entries({
    js: { 'a.b': '' }, headers: { 'X-Foo': 'bar' }, cookies: { 'sess_*': '' }, meta: { generator: 'foo' }, dom: { div: { attributes: { id: '^x$' } } },
    scriptSrc: ['foo\\.js'], scripts: ['fooInit'], html: ['<!-- foo'], css: ['\\.foo-x'], text: ['by foo'], url: ['foo\\.com'], xhr: ['api\\.foo'], robots: ['# foo'], dns: { TXT: ['foo-verify'] }, probe: { '/foo': 'ok' },
  }).map(([k, v]) => [k, { cats: [1], [k]: v }])) });
  const doc = (text) => [{ label: 'f', text }];
  const names = detect({
    globals: { 'a.b': 'true' }, headers: { 'x-foo': 'bar' }, cookies: [['sess_12', 'v']], meta: [['generator', 'Foo']], dom: { div: { text: [], attrs: { id: ['x'] } } },
    scriptUrls: ['https://a/foo.js'], scripts: doc('var a;fooInit()'), html: doc('<!-- FOO -->'), css: doc('.foo-x{}'), text: 'made by foo', pageUrl: 'https://foo.com', xhrUrls: ['https://api.foo/x'], robots: '# foo', dns: { TXT: ['foo-verify=1'] }, probe: { '/foo': 'ok' },
  }, custom).map((t) => t.name).sort();
  assert.deepEqual(names, Object.keys(Object.fromEntries(custom.techs)).sort());
});

test('phiên bản: tag version, điều kiện, đuôi alpha, giá trị rác', () => {
  const v = (p, s) => { const x = parsePattern(p); return resolveVersion(x.version, s.match(x.re)); };
  assert.equal(v('jquery-([\\d.]+)\\.js\\;version:\\1', 'jquery-3.7.1.js'), '3.7.1');
  assert.equal(v('a(b)?\\;version:\\1?GA4:UA', 'ab'), 'GA4');
  assert.equal(v('a(b)?\\;version:\\1?GA4:UA', 'a'), 'UA');
  assert.equal(v('^(.+)$\\;version:\\1', 'true'), null);
  assert.equal(run({ meta: [['generator', 'WordPress 7.3-alpha-66150']] }).WordPress.version, '7.3-alpha-66150');
});

test('requires: plugin WordPress chỉ được nhận khi có WordPress', () => {
  const custom = compile({ categories: { 1: { name: 'C', priority: 1 } }, technologies: {
    Plugin: { cats: [1], requires: ['WP'], js: { plugin: '' } }, WP: { cats: [1], js: { wp: '' }, implies: ['PHP\\;confidence:50'] }, PHP: { cats: [1] },
  } });
  assert.deepEqual(detect({ globals: { plugin: 'true' } }, custom), []);
  const both = detect({ globals: { plugin: 'true', wp: 'true' } }, custom);
  assert.deepEqual(both.map((t) => t.name).sort(), ['PHP', 'Plugin', 'WP']);
  assert.equal(both.find((t) => t.name === 'PHP').confidence, 50);
});

test('cookie HttpOnly như laravel_session dẫn tới Laravel và PHP', () => {
  const r = run({ cookies: [['laravel_session', 'x'], ['connect.sid', 'y']] });
  assert.ok(r.Laravel && r.PHP && r.Express);
});

const small = (technologies) => compile({ categories: { 1: { name: 'C', priority: 1 } }, technologies });

test('chỉ thấy trong mã JS thì độ tin cậy tối đa 50%, có thêm dấu vết khác thì 100%', () => {
  const custom = small({ Foo: { cats: [1], scripts: ['fooInit'], js: { foo: '' } } });
  const scripts = [{ label: 'a.js', text: 'fooInit()' }];
  assert.equal(detect({ scripts }, custom)[0].confidence, 50);
  assert.equal(detect({ scripts, globals: { foo: 'true' } }, custom)[0].confidence, 100);
});

test('loại trừ lẫn nhau: dấu vết yếu không xoá được dấu vết mạnh', () => {
  const custom = small({
    New: { cats: [1], excludes: ['Old'], js: { new: '' } },
    Old: { cats: [1], excludes: ['New'], js: { old: '' }, scripts: ['oldInit'] },
  });
  const names = (s) => detect(s, custom).map((t) => t.name).sort();
  assert.deepEqual(names({ globals: { new: 'true' }, scripts: [{ label: '', text: 'oldInit' }] }), ['New']);
  assert.deepEqual(names({ globals: { new: 'true', old: 'true' } }), ['New', 'Old']);
});

test('thư viện đã nén: chắc chắn khi nằm trong mã của trang, chưa chắc khi ở widget bên thứ ba', () => {
  const zustand = 'c=(t,i)=>{},u={setState:c,getState:i,getInitialState:()=>g,subscribe:o=>1}';
  const at = (label) => run({ pageHost: 'www.shop.com.vn', scripts: [{ label, text: zustand }] }).Zustand.confidence;
  assert.equal(at('https://www.shop.com.vn/assets/a.js'), 100);
  assert.equal(at('https://cdn.shop.com.vn/a.js'), 100);
  assert.equal(at('viết trong trang'), 100);
  assert.equal(at('https://widget.khac.com.vn/a.js'), 50);
});

test('TanStack Start nhận qua mã JS, Router nhận qua HTML gốc', () => {
  const r = run({ pageHost: 'a.com', scripts: [{ label: 'https://a.com/x.js', text: 's.set(`x-tsr-serverFn`,`true`)' }], html: [{ label: 'HTML gốc', text: '<script>$_TSR.e()</script>' }] });
  assert.ok(r['TanStack Start'].confidence === 100 && r['TanStack Router'].confidence === 100);
});

test('Vite nhận qua đoạn mã tải trước mà nó chèn vào gói', () => {
  const vite = (label) => run({ pageHost: 'a.com', scripts: [{ label, text: 'new Event("vite:preloadError",{cancelable:!0})' }] }).Vite.confidence;
  assert.equal(vite('https://a.com/assets/index-x.js'), 100);
  assert.equal(vite('https://widget.com/w.js'), 50);
});

test('Redux Toolkit kéo theo Redux; mã không liên quan thì không ra thư viện nào', () => {
  assert.ok(run({ scripts: [{ label: '', text: 'https://redux-toolkit.js.org/Errors?code=1' }] }).Redux);
  assert.deepEqual(run({ scripts: [{ label: '', text: 'this.setState({a:1});b.getState();x.subscribe(y)' }] }), {});
});

test('header server của github.com không bị nhầm thành GitHub Pages', () => {
  assert.ok(!run({ headers: { server: 'github.com' } })['GitHub Pages']);
});

test('requiredLiteral chỉ trả về chuỗi chắc chắn có mặt', () => {
  assert.equal(requiredLiteral('webpackJsonp'), 'webpackjsonp');
  assert.equal(requiredLiteral('foobar|bazqux'), null);
  assert.equal(requiredLiteral('abcde?fghij'), 'fghij');
  assert.equal(requiredLiteral('(?:optional)?required'), 'required');
  assert.equal(requiredLiteral('abcdx{0,2}yz'), 'abcd');
  assert.equal(requiredLiteral('fn\\(data\\) {'), 'fn(data) {');
});

test('dò một lượt cho ra đúng như dò từng chuỗi', () => {
  // Dùng chính nguồn của các pattern làm văn bản, để có nhiều chuỗi khớp thật.
  const patterns = [...db.techs.values()].flatMap((t) => [...t.scripts, ...t.html, ...t.css, ...t.text, ...t.scriptSrc]);
  const literals = [...new Set(patterns.map((p) => p.literal).filter(Boolean))];
  const plain = patterns.map((p) => p.re.source.replace(/\\(.)/g, '$1').replace(/\(\?:|[()?^$]/g, ''));
  const find = buildMatcher(literals);
  for (const text of [plain.filter((_, i) => i % 3 === 0).join('\n'), `é中${plain.slice(0, 500).join('é')}`, literals[0], '']) {
    const lower = text.toLowerCase();
    assert.deepEqual([...find(lower)].sort(), literals.flatMap((l, i) => (lower.includes(l) ? [i] : [])).sort());
  }
});

test('chuỗi bắt buộc luôn có mặt trong mọi kết quả khớp', () => {
  const patterns = [...db.techs.values()].flatMap((t) => [...t.scripts, ...t.html, ...t.css, ...t.text, ...t.scriptSrc]);
  let matched = 0;
  for (const p of patterns) {
    const text = p.re.source.replace(/\\(.)/g, '$1').replace(/\(\?:|[()?^$]/g, '');
    if (!p.literal || !p.re.test(text)) continue;
    matched++;
    assert.ok(text.match(p.re)[0].toLowerCase().includes(p.literal), p.re.source);
  }
  assert.ok(matched > 2000, String(matched));
});

test('so từng lô cho kết quả như so một lần', () => {
  const page = { globals: { 'jQuery.fn.jquery': '3.7.1' }, scripts: [{ label: 'a', text: 'webpackJsonp' }] };
  const files = { scripts: [{ label: 'b', text: 'x.js.stripe.com/v3;firebaseConfig' }], robots: '# Powered by Shoporama' };
  const all = { ...page, ...files, scripts: [...page.scripts, ...files.scripts] };
  assert.deepEqual(conclude([match(page, db), match(files, db)], db), detect(all, db));
});

test('tên miền của trang không làm mẫu tên file khớp nhầm', () => {
  const at = (pageUrl, ...scriptUrls) => run({ pageUrl, scriptUrls });
  assert.ok(!at('https://angular.dev/', 'https://angular.dev/main-6S2EXADB.js').AngularJS);
  assert.ok(at('https://angular.dev/', 'https://angular.dev/lib/angular.min.js').AngularJS);
  assert.ok(at('https://example.com/', 'https://example.com/angular.min.js').AngularJS);
});

test('nhóm hiển thị: không mất công nghệ nào, không lặp', () => {
  const items = Object.keys(data.categories).map((id) => ({ name: `c${id}`, catId: Number(id), confidence: 100 }));
  const shown = toSections(items).flatMap(([, list]) => list.map((t) => t.name));
  assert.deepEqual(shown.sort(), items.map((t) => t.name).sort());
});

test('mọi logo được nhắc tới đều có file', () => {
  const icons = [...db.techs.values()].map((t) => t.icon).filter(Boolean);
  const files = new Set(['data/logos/', 'logos/'].flatMap((d) => readdirSync(new URL(`../src/${d}`, import.meta.url)).map((f) => (d + f).toLowerCase())));
  assert.ok(icons.length > 5000, String(icons.length));
  assert.deepEqual(icons.filter((i) => !files.has(decodeURIComponent(i).toLowerCase())), []);
  assert.deepEqual(EXTRA_RULES.filter((r) => r.icon && !db.techs.get(r.name).icon).map((r) => r.name), []);
});

test('queries gom đủ biến JS và selector', () => {
  const q = queries(db);
  assert.ok(q.js.includes('jQuery.fn.jquery') && q.dom.length > 1000 && q.probe.length >= 4);
});
