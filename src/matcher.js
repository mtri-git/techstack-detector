// Dò nhiều chuỗi cùng lúc, chỉ đi qua văn bản MỘT lượt (họ Rabin–Karp).
// Mỗi chuỗi được đại diện bằng một cụm 4 ký tự của nó. Tại mỗi vị trí, 4 ký tự gần nhất
// nằm gọn trong một số 32 bit; chỉ khi cụm đó có trong bảng thì mới so cả chuỗi.
const BITS = 18;
const slot = (gram) => Math.imul(gram, 0x9e3779b1) >>> (32 - BITS);
const gramAt = (s, i) => (s.charCodeAt(i) << 24) | (s.charCodeAt(i + 1) << 16) | (s.charCodeAt(i + 2) << 8) | s.charCodeAt(i + 3);

// Ký tự hiếm trong mã nguồn được điểm cao; chọn cụm hiếm nhất thì ít phải so kỹ hơn.
const COMMON = 'etnraiosc(),.=l{}pudm:f"hgbv;';
const RARITY = new Uint8Array(128).fill(COMMON.length);
[...COMMON].forEach((c, i) => { RARITY[c.charCodeAt(0)] = i; });

function rarestGram(text) {
  let best = 0, bestScore = -1, score = 0;
  for (let i = 0; i < text.length; i++) {
    score += RARITY[text.charCodeAt(i)];
    if (i >= 4) score -= RARITY[text.charCodeAt(i - 4)];
    if (i >= 3 && score > bestScore) { bestScore = score; best = i - 3; }
  }
  return best;
}

// literals: chuỗi ASCII chữ thường, dài từ 4 ký tự. Trả về hàm nhận văn bản chữ thường
// và cho ra chỉ số của những chuỗi có mặt.
export function buildMatcher(literals) {
  const flags = new Uint8Array(1 << BITS);
  const byGram = new Map();
  literals.forEach((text, id) => {
    const offset = rarestGram(text);
    const gram = gramAt(text, offset);
    flags[slot(gram)] = 1;
    if (!byGram.has(gram)) byGram.set(gram, []);
    byGram.get(gram).push({ id, text, offset });
  });

  return (lower) => {
    const found = new Set();
    if (!literals.length) return found;
    let gram = 0;
    for (let i = 0; i < lower.length; i++) {
      gram = (gram << 8) | (lower.charCodeAt(i) & 255);
      if (!flags[slot(gram)]) continue;
      const candidates = byGram.get(gram);
      if (!candidates) continue;
      for (const c of candidates) if (!found.has(c.id) && lower.startsWith(c.text, i - 3 - c.offset)) found.add(c.id);
    }
    return found;
  };
}
