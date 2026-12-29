// Thu dấu vết từ phía extension: nội dung file JS/CSS, robots.txt, và (nếu bật) DNS + đường dẫn đặc trưng.
const MAX_FILES = 500;
const MAX_FILE = 5e6;
const MAX_TOTAL = 60e6;

async function text(url, options = {}) {
  const res = await fetch(url, { credentials: 'omit', cache: 'force-cache', signal: AbortSignal.timeout(10000), ...options });
  if (!res.ok) throw new Error(String(res.status));
  return { body: await res.text(), type: res.headers.get('content-type') ?? '' };
}

// Tải nội dung các file; skipped là số file không đọc được hoặc vượt giới hạn.
export async function loadFiles(scriptUrls, styleUrls, onProgress = () => {}) {
  const all = [...scriptUrls.map((url) => ['scripts', url]), ...styleUrls.map((url) => ['css', url])];
  const out = { scripts: [], css: [], skipped: Math.max(0, all.length - MAX_FILES) };
  let total = 0, done = 0;
  const queue = all.slice(0, MAX_FILES);
  const next = async () => {
    for (let job; (job = queue.shift());) {
      const [kind, url] = job;
      try {
        if (total > MAX_TOTAL) throw new Error('quá giới hạn');
        const { body } = await text(url);
        if (body.length > MAX_FILE) out.skipped++;
        total += Math.min(body.length, MAX_FILE);
        out[kind].push({ label: url, text: body.slice(0, MAX_FILE) });
      } catch { out.skipped++; }
      onProgress(++done);
    }
  };
  await Promise.all(Array.from({ length: 24 }, next));
  return out;
}

export async function loadRobots(origin) {
  try {
    const { body, type } = await text(`${origin}/robots.txt`);
    return /html/.test(type) ? '' : body.slice(0, 100000);
  } catch { return ''; }
}

export async function loadProbes(origin, paths) {
  const found = await Promise.all(paths.map(async (path) => {
    try {
      const { body, type } = await text(origin + path);
      // Nhiều site trả trang HTML 200 cho mọi đường dẫn; khi đó không tính là dấu vết.
      return /text\/html/.test(type) && /<html/i.test(body) ? [] : [[path, body.slice(0, 100000)]];
    } catch { return []; }
  }));
  return Object.fromEntries(found.flat());
}

export async function loadDns(host) {
  // IP, localhost và tên máy nội bộ không có DNS công khai: không gửi ra ngoài.
  if (!host.includes('.') || /^[\d.]+$|:|\.(local|internal|lan|test|localhost)$/.test(host)) return {};
  const ask = async (name, type) => {
    try { return JSON.parse((await text(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`)).body); } catch { return {}; }
  };
  const data = (r) => (r.Answer ?? []).map((a) => String(a.data).replace(/^"|"$/g, ''));
  const [soa, cname] = await Promise.all([ask(host, 'SOA'), ask(host, 'CNAME')]);
  // Bản ghi SOA (trong Answer hoặc Authority) cho biết tên miền gốc: shop.example.com -> example.com
  const record = [...(soa.Answer ?? []), ...(soa.Authority ?? [])].find((r) => r.type === 6);
  if (!record) return { CNAME: data(cname) };
  const apex = record.name.replace(/\.$/, '');
  const [txt, ns, mx] = await Promise.all(['TXT', 'NS', 'MX'].map((t) => ask(apex, t)));
  return { SOA: [String(record.data)], CNAME: data(cname), TXT: data(txt), NS: data(ns), MX: data(mx) };
}
