// Cú pháp pattern của bộ fingerprint: "regex\;version:\1\;confidence:50"

// Regex và chuỗi bắt buộc chỉ được tạo khi cần: mỗi lần quét chỉ đụng tới một phần nhỏ bộ mẫu.
class Pattern {
  #re; #literal;
  constructor(source, re) {
    this.source = source;
    this.#re = re;
    this.version = '';
    this.confidence = 100;
  }
  get re() { return this.#re ??= new RegExp(this.source, 'i'); }
  get literal() { return this.#literal === undefined ? (this.#literal = requiredLiteral(this.source)) : this.#literal; }
}

export function parsePattern(input) {
  if (input instanceof RegExp) {
    const pattern = new Pattern(input.source, input);
    pattern.version = '\\1';
    return pattern;
  }
  const [source, ...tags] = input.split('\\;');
  const pattern = new Pattern(source);
  for (const tag of tags) {
    const i = tag.indexOf(':');
    const key = tag.slice(0, i);
    if (key === 'version') pattern.version = tag.slice(i + 1);
    if (key === 'confidence') pattern.confidence = Number(tag.slice(i + 1)) || 100;
  }
  return pattern;
}

// "\1?a:b" nghĩa là: nhóm 1 khớp thì "a", không thì "b".
export function resolveVersion(template, match) {
  if (!template) return null;
  let v = template;
  for (let i = 1; i <= 9; i++) {
    const ternary = v.match(new RegExp(`\\\\${i}\\?([^:]*):(.*)$`));
    if (ternary) v = v.replace(ternary[0], () => (match[i] ? ternary[1] : ternary[2]));
    v = v.replaceAll(`\\${i}`, () => match[i] ?? '');
  }
  v = v.trim().replace(/^v(?=\d)/i, '').replace(/[.\-]+$/, '');
  if (!v || v.length > 30 || !/^[\w .+()~-]+$/.test(v)) return null;
  // Giá trị bắt được từ trang phải có chữ số; nhãn viết sẵn trong pattern (vd. "opt-in") thì cho qua.
  return /\d/.test(v) || template.includes('?') ? v : null;
}

// Chuỗi con mà MỌI kết quả khớp chắc chắn phải chứa (chữ thường), hoặc null nếu không chắc.
// Dùng để loại nhanh hàng nghìn regex trước khi chạy trên vài MB mã JS.
export function requiredLiteral(source) {
  const runs = [];
  let run = '';
  const flush = () => { runs.push(run); run = ''; };
  let i = 0;
  const skipClass = () => { for (i++; i < source.length && source[i] !== ']'; i++) if (source[i] === '\\') i++; i++; };
  while (i < source.length) {
    const c = source[i];
    const quantifier = c === '{' && source.slice(i).match(/^\{\d+(?:,\d*)?\}/);
    if (c === '|') return null;
    if (c === '\\') {
      const n = source[i + 1];
      if (n === 'k' || n === 'p' || n === 'P') return null;
      if (/[a-z0-9]/i.test(n ?? '')) { flush(); i += { x: 4, u: 6, c: 3 }[n] ?? 2; } else { run += n; i += 2; }
    } else if (c === '[') { flush(); skipClass(); }
    else if (c === '(') {
      flush();
      let depth = 0;
      do {
        if (source[i] === '\\') i += 2;
        else if (source[i] === '[') skipClass();
        else { if (source[i] === '(') depth++; if (source[i] === ')') depth--; i++; }
      } while (depth && i < source.length);
    } else if (c === '*' || c === '?' || quantifier) {
      run = run.slice(0, -1);
      flush();
      i += quantifier ? quantifier[0].length : 1;
      if (source[i] === '?') i++;
    } else if (c === '+') { flush(); i++; if (source[i] === '?') i++; }
    else if (c === '.' || c === '^' || c === '$' || c.charCodeAt(0) > 127) { flush(); i++; }
    else { run += c; i++; }
  }
  flush();
  const best = runs.reduce((a, b) => (b.length > a.length ? b : a), '');
  return best.length >= 4 ? best.toLowerCase() : null;
}
