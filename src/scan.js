// Điều phối một lần quét: thu dấu vết theo từng lô, gửi worker so khớp, báo kết quả dần cho giao diện.
import { collectMain, collectIsolated, refetchPage } from './collect.js';
import { loadFiles, loadRobots, loadProbes, loadDns } from './gather.js';

const worker = new Worker('worker.js', { type: 'module' });
let nextId = 0;
function ask(message, timeout = 30000) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { worker.terminate(); reject(new Error('worker timeout')); }, timeout);
    const onMessage = ({ data }) => {
      if (data.id !== id) return;
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      data.error ? reject(new Error(data.error)) : resolve(data.result);
    };
    worker.addEventListener('message', onMessage);
    worker.postMessage({ id, ...message });
  });
}

export function explain(err) {
  if (/error page/i.test(err.message)) return 'Trang này đang tải lỗi. Tải lại trang rồi mở lại extension.';
  if (/cannot (access|be scripted)|chrome:\/\/|gallery|must request permission/i.test(err.message)) return 'Chrome không cho extension đọc trang này. Hãy thử trên một website thông thường.';
  return `Quét lỗi: ${err.message}`;
}

// onChange nhận từng phần trạng thái: { host, url, items, step, progress, notes, error }.
// step = null nghĩa là đã xong. Trả về { setExtra(bật?) }.
export function startScan({ extra, onChange }) {
  let q, context;

  // Gửi thêm một lô dấu vết; signals = null là bỏ lô đó đi.
  const match = async (batch, signals) => onChange({ items: await ask({ type: 'match', batch, signals }) });

  const loadExtra = async () => {
    const [dns, probe] = await Promise.all([loadDns(context.hostname), loadProbes(context.origin, q.probe)]);
    return { dns, probe };
  };

  async function run() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    onChange({ url: tab.url, host: tab.url ? new URL(tab.url).host : '' });
    q = await ask({ type: 'queries' });

    const inPage = (world, func, arg, now) => chrome.scripting.executeScript({ target: { tabId: tab.id }, world, func, args: [arg], injectImmediately: now }).then(([r]) => r.result);
    const collect = async (now) => {
      const [main, isolated, cookies] = await Promise.all([
        inPage('MAIN', collectMain, q.js, now),
        inPage('ISOLATED', collectIsolated, q.dom, now),
        chrome.cookies.getAll({ url: tab.url }).then((l) => l.map((c) => [c.name, c.value])),
      ]);
      if (!isolated) throw new Error('trang không trả về dữ liệu');
      const { inlineScripts, inlineStyles, ready, ...rest } = isolated;
      const label = (l) => l.map((text) => ({ label: 'viết trong trang', text }));
      const signals = { ...main, ...rest, runtime: { ...main?.runtime, ...isolated.runtime }, cookies, scripts: label(inlineScripts), css: label(inlineStyles) };
      await match('page', signals);
      return { signals, ready };
    };

    // Trang chưa tải xong thì cứ hiện những gì đã có, rồi đọc lại khi trang sẵn sàng.
    let page = await collect(true);
    if (!page.ready) {
      onChange({ step: 'Chờ trang tải xong' });
      page = await collect(false);
    }
    const { signals } = page;
    const { origin, hostname } = new URL(signals.pageUrl);
    const isWeb = /^https?:/.test(origin);
    context = { origin, hostname, isWeb };

    const total = signals.scriptUrls.length + signals.styleUrls.length;
    onChange(total ? { step: `Đọc ${total} file JS và CSS`, progress: 0 } : { step: 'Đọc header' });
    const notes = [];
    const [files, robots] = await Promise.all([
      loadFiles(signals.scriptUrls, signals.styleUrls, (done) => onChange({ progress: done / total })),
      isWeb ? loadRobots(origin) : '',
      isWeb && inPage('ISOLATED', refetchPage, null, true).then((raw) => (raw ? match('refetch', raw) : notes.push('Không đọc được response header, nên có thể thiếu server và hosting.'))),
      isWeb && extra && loadExtra().then((s) => match('extra', s)),
    ]);
    if (files.skipped) notes.push(`${files.skipped} file JS/CSS không đọc hết được.`);
    onChange({ step: 'So khớp nội dung file', progress: 1 });
    try {
      await match('files', { scripts: files.scripts, css: files.css, robots, pageHost: new URL(signals.pageUrl).host });
    } catch {
      notes.push('File JS/CSS của trang quá nặng nên chưa so hết.');
    }
    onChange({ step: null, notes });
  }

  const finished = run().catch((err) => {
    console.error(err);
    onChange({ step: null, error: explain(err) });
  });

  return {
    async setExtra(on) {
      extra = on;
      await finished;
      // Người dùng có thể đã bấm lại trong lúc chờ: chỉ làm theo lựa chọn cuối.
      if (!context?.isWeb || extra !== on) return;
      onChange({ step: on ? 'Tra DNS và đường dẫn' : 'Cập nhật', progress: null });
      try { await match('extra', on ? await loadExtra() : null); } catch (err) { onChange({ notes: [explain(err)] }); }
      onChange({ step: null });
    },
  };
}
