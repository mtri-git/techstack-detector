// Các hàm dưới được chrome.scripting tuần tự hoá rồi chạy TRONG trang,
// nên phải tự chứa hoàn toàn: không dùng biến/hàm nào bên ngoài.

// Chạy ở world MAIN: đọc biến JS của trang và thuộc tính framework gắn lên DOM node.
export function collectMain(paths) {
  const globals = {};
  for (const path of paths) {
    try {
      let v = window;
      for (const key of path.trim().replace(/\[([^\]]+)\]/g, '.$1').split('.')) v = v?.[key];
      // <div id="Vue"> hay <iframe name="Vue"> cũng tạo ra window.Vue, không tính.
      if (v == null || v === false || v === '') continue;
      if (v instanceof Node || v instanceof HTMLCollection || v.window === v) continue;
      globals[path] = typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 300) : 'true';
    } catch { /* getter của trang ném lỗi: coi như không có */ }
  }

  const runtime = {};
  const nodes = [document, ...[...document.querySelectorAll('*')].slice(0, 5000)];
  for (const node of nodes) {
    try {
      if (!runtime.react && (node._reactRootContainer || Object.keys(node).some((k) => /^__react(Container|Fiber|InternalInstance)\$/.test(k)))) runtime.react = true;
      if (!runtime.preact && node.__k && typeof node.__k === 'object') runtime.preact = true;
      if (node.__vue_app__) runtime.vue = node.__vue_app__.version || true;
      else if (!runtime.vue && node.__vue__) runtime.vue = node.__vue__.$root?.constructor?.version || true;
    } catch { /* bỏ qua node lạ */ }
  }

  // Thư viện nằm trong gói mã đã nén không để lại biến toàn cục, nhưng thường đưa đối tượng của mình
  // vào cây component: <Provider store>, <QueryClientProvider client>, <RouterProvider router>...
  const fn = (o, ...names) => o && typeof o === 'object' && names.every((n) => typeof o[n] === 'function');
  const inspect = (props) => {
    for (const v of [props.store, props.client, props.router, props.value, props.value?.store, props.value?.client]) {
      if (!v || typeof v !== 'object') continue;
      if (fn(v, 'dispatch', 'getState', 'subscribe')) runtime.redux = true;
      if (fn(v, 'getQueryCache', 'getMutationCache')) runtime.tanstackQuery = true;
      if (fn(v, 'navigate', 'buildLocation', 'matchRoutes')) runtime.tanstackRouter = true;
      if (fn(v, 'watchQuery', 'readQuery')) runtime.apollo = true;
    }
  };
  let budget = 20000;
  for (const node of nodes) {
    try {
      const key = Object.keys(node).find((k) => k.startsWith('__reactContainer$'));
      const root = key ? node[key] : node._reactRootContainer?._internalRoot?.current;
      const stack = root ? [root.stateNode?.current ?? root] : [];
      while (stack.length && budget-- > 0) {
        const fiber = stack.pop();
        try { if (fiber.memoizedProps && typeof fiber.memoizedProps === 'object') inspect(fiber.memoizedProps); } catch { /* proxy hoặc getter lạ */ }
        if (fiber.sibling) stack.push(fiber.sibling);
        if (fiber.child) stack.push(fiber.child);
      }
      const vue = node.__vue_app__?.config.globalProperties ?? node.__vue__?.$root;
      if (vue?.$pinia) runtime.pinia = true;
      if (fn(vue?.$store, 'commit', 'dispatch')) runtime.vuex = true;
      if (fn(vue?.$router, 'push', 'resolve')) runtime.vueRouter = true;
    } catch { /* bỏ qua node lạ */ }
  }
  if (Object.keys(window).some((k) => /^webpack(Chunk|Jsonp)/.test(k))) runtime.webpack = true;
  return { globals, runtime };
}

// Chạy ở world ISOLATED: DOM, URL tài nguyên, meta và HTML hiện tại.
// domQueries: [[selector, cần text?, [thuộc tính cần đọc]]]
export function collectIsolated(domQueries) {
  const dom = {};
  for (const [selector, text, attrs] of domQueries) {
    try {
      if (!document.querySelector(selector)) continue;
      const hit = { text: [], attrs: {} };
      if (text || attrs.length) {
        const nodes = [...document.querySelectorAll(selector)].slice(0, 100);
        if (text) hit.text = nodes.map((n) => n.textContent.slice(0, 50000));
        for (const a of attrs) hit.attrs[a] = nodes.filter((n) => n.hasAttribute(a)).map((n) => n.getAttribute(a).slice(0, 2000));
      }
      dom[selector] = hit;
    } catch { /* selector không hợp lệ với bản Chrome này */ }
  }

  const web = (u) => /^https?:/.test(u);
  const scripts = [...document.scripts];
  const entries = performance.getEntriesByType('resource');
  const byType = (...types) => entries.filter((e) => types.includes(e.initiatorType)).map((e) => e.name);
  const links = (rel) => [...document.querySelectorAll(`link[rel~="${rel}"]`)].map((l) => l.href);
  const uniq = (l) => [...new Set(l.filter(web))];
  // Bỏ request fetch/XHR: /cart/update.js của Shopify là API giỏ hàng, không phải file để tải lại.
  const byName = (re) => entries.filter((e) => !['xmlhttprequest', 'fetch', 'beacon'].includes(e.initiatorType) && re.test(e.name)).map((e) => e.name);
  const scriptUrls = uniq([...scripts.map((s) => s.src), ...links('modulepreload'), ...byType('script'), ...byName(/\.m?js(\?|$)/)]);
  const styleUrls = uniq([...links('stylesheet'), ...byName(/\.css(\?|$)/)]);

  const meta = [...document.querySelectorAll('meta[content]')].flatMap((m) => ['name', 'property', 'http-equiv'].filter((a) => m.hasAttribute(a)).map((a) => [m.getAttribute(a).toLowerCase(), m.content.slice(0, 500)]));

  const runtime = {};
  const angular = document.querySelector('[ng-version]');
  if (angular) runtime.angular = angular.getAttribute('ng-version') || true;
  if (document.body) {
    const css = getComputedStyle(document.body);
    if (['--tw-ring-shadow', '--tw-shadow', '--tw-translate-x', '--tw-border-style'].some((p) => css.getPropertyValue(p).trim())) runtime.tailwind = true;
  }

  return {
    dom, meta, runtime, scriptUrls, styleUrls,
    ready: document.readyState !== 'loading',
    pageUrl: location.href,
    resources: uniq([...scriptUrls, ...styleUrls, ...links('preload'), ...entries.map((e) => e.name)]).map((u) => u.slice(0, 1000)),
    xhrUrls: uniq(byType('xmlhttprequest', 'fetch')),
    html: [{ label: 'sau khi chạy JS', text: document.documentElement.outerHTML.slice(0, 3e6) }],
    text: (document.body?.innerText ?? '').slice(0, 300000),
    inlineScripts: scripts.filter((s) => !s.src).map((s) => s.textContent.slice(0, 500000)),
    inlineStyles: [...document.querySelectorAll('style')].map((s) => s.textContent.slice(0, 500000)),
  };
}

// Chạy ở world ISOLATED: tải lại chính trang này để lấy header, và HTML gốc trước khi JS sửa nó.
// Tách riêng vì có thể mất vài giây, không để kết quả đầu tiên phải chờ.
export async function refetchPage() {
  try {
    const res = await fetch(location.href, { signal: AbortSignal.timeout(8000) });
    const isHtml = /html/.test(res.headers.get('content-type') ?? '');
    return { headers: Object.fromEntries(res.headers), html: isHtml ? [{ label: 'HTML gốc', text: (await res.text()).slice(0, 3e6) }] : [] };
  } catch { return null; /* hết giờ hoặc bị chặn */ }
}
