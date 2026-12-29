// Tải bộ fingerprint cộng đồng (GPL-3.0) thành src/data/fingerprints.json, và logo vào src/data/logos/.
// Dùng: npm run update-data            (bản mới nhất)
//       npm run update-data -- <sha>   (một commit cụ thể)
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const REPO = 'enthec/webappanalyzer';
const MAX_LOGO = 8000; // byte; logo lớn hơn thì thu nhỏ thành WebP 48px
const OUT = new URL('../src/data/', import.meta.url);
const KEEP = ['cats', 'website', 'implies', 'requires', 'requiresCategory', 'excludes', 'js', 'headers', 'cookies', 'meta', 'dom', 'scriptSrc', 'scripts', 'html', 'css', 'text', 'url', 'xhr', 'robots', 'dns', 'probe'];

async function get(url, as = 'json') {
  const res = await fetch(url, { signal: AbortSignal.timeout(40000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res[as]();
}

const sha = process.argv[2] ?? (await get(`https://api.github.com/repos/${REPO}/commits/main`)).sha;
const raw = (path, as) => get(`https://raw.githubusercontent.com/${REPO}/${sha}/${path}`, as);
const letters = ['_', ...'abcdefghijklmnopqrstuvwxyz'];
const [categories, license, ...files] = await Promise.all([
  raw('src/categories.json'), raw('LICENSE', 'text'), ...letters.map((l) => raw(`src/technologies/${l}.json`)),
]);

const technologies = {};
for (const [name, t] of Object.entries(Object.assign({}, ...files))) {
  technologies[name] = Object.fromEntries(KEEP.filter((k) => t[k] !== undefined).map((k) => [k, t[k]]));
}

// Logo: tải cả kho một lần rồi chỉ chép những file nhỏ, tên hợp lệ.
const tmp = await mkdtemp(join(tmpdir(), 'techstack-'));
const logoDir = fileURLToPath(new URL('logos/', OUT));
let logos = 0;
try {
  const cached = process.env.TARBALL; // dùng lại file đã tải, để khỏi tải lại khi sửa script
  const res = cached ? null : await fetch(`https://codeload.github.com/${REPO}/tar.gz/${sha}`, { signal: AbortSignal.timeout(180000) });
  if (res && !res.ok) throw new Error(`${res.status} tải logo`);
  if (cached) await copyFile(cached, join(tmp, 'repo.tgz')); else await writeFile(join(tmp, 'repo.tgz'), Buffer.from(await res.arrayBuffer()));
  // Chạy trong thư mục tạm với đường dẫn tương đối, để mọi bản tar trên Windows đều hiểu.
  await promisify(execFile)('tar', ['-xzf', 'repo.tgz', '--strip-components=4', `${REPO.split('/')[1]}-${sha}/src/images/icons`], { cwd: tmp });
  await rm(logoDir, { recursive: true, force: true });
  await mkdir(logoDir, { recursive: true });
  const large = new Map(); // tên file -> các công nghệ dùng nó
  for (const [name, { icon }] of Object.entries(Object.assign({}, ...files))) {
    if (!/^[\w .+&'()!,-]+\.(svg|png)$/i.test(icon ?? '')) continue;
    const size = (await stat(join(tmp, icon)).catch(() => null))?.size;
    if (!size) continue;
    if (size > MAX_LOGO) { large.set(icon, [...(large.get(icon) ?? []), name]); continue; }
    await copyFile(join(tmp, icon), join(logoDir, icon));
    technologies[name].icon = icon;
    logos++;
  }
  for (const [icon, webp] of await shrink([...large.keys()], tmp)) {
    const file = icon.replace(/\.\w+$/, '.webp');
    await writeFile(join(logoDir, file), webp);
    for (const name of large.get(icon)) { technologies[name].icon = file; logos++; }
  }
} finally {
  await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}

// Thu nhỏ bằng Chrome chạy ẩn (máy phát triển extension thì chắc chắn có Chrome).
// Đặt biến môi trường CHROME nếu Chrome không nằm ở chỗ mặc định.
async function shrink(icons, dir) {
  const chrome = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const batches = [];
  for (let i = 0; i < icons.length; i += 100) batches.push(icons.slice(i, i + 100));
  const out = [];
  const work = async (n) => {
    for (let batch; (batch = batches.shift());) {
      const page = join(dir, `shrink-${n}.html`);
      const sources = await Promise.all(batch.map(async (f) => `data:image/${/svg$/i.test(f) ? 'svg+xml' : 'png'};base64,${await readFile(join(dir, f), 'base64')}`));
      await writeFile(page, `<body><script>(async()=>{const out=[];for(const src of ${JSON.stringify(sources)}){try{const i=new Image();i.src=src;await i.decode();const w=i.naturalWidth||48,h=i.naturalHeight||48,k=48/Math.max(w,h),c=document.createElement('canvas');c.width=c.height=48;const g=c.getContext('2d');g.imageSmoothingQuality='high';g.drawImage(i,(48-w*k)/2,(48-h*k)/2,w*k,h*k);out.push(c.toDataURL('image/webp',.9).split(',')[1])}catch{out.push('')}}document.body.innerHTML='<p>'+out.join('|')+'</p>'})()</script>`);
      const args = ['--headless=new', '--no-first-run', `--user-data-dir=${join(dir, `profile-${n}`)}`, '--virtual-time-budget=20000', '--dump-dom', pathToFileURL(page).href];
      const { stdout } = await promisify(execFile)(chrome, args, { maxBuffer: 1e8, timeout: 60000 });
      const result = stdout.match(/<p>([^<]*)<\/p>/)?.[1].split('|') ?? [];
      batch.forEach((f, i) => { if (result[i]) out.push([f, Buffer.from(result[i], 'base64')]); });
    }
  };
  try { await Promise.all([1, 2].map(work)); } catch (err) { console.warn('Bỏ qua logo lớn:', err.message.slice(0, 200)); }
  return out;
}

const cats = Object.fromEntries(Object.entries(categories).map(([id, c]) => [id, { name: c.name, priority: c.priority }]));

await writeFile(new URL('fingerprints.json', OUT), JSON.stringify({ source: `https://github.com/${REPO}`, commit: sha, license: 'GPL-3.0', categories: cats, technologies }));
await writeFile(new URL('LICENSE', OUT), license);
console.log(`${Object.keys(technologies).length} công nghệ, ${logos} có logo, commit ${sha}`);
