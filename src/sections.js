// Gom hơn 100 category của bộ mẫu thành vài nhóm lớn cho dễ đọc.
// Thứ tự ở đây là thứ tự hiển thị, cả giữa các nhóm lẫn trong một nhóm.
const SECTIONS = [
  ['Nền tảng', [1, 6, 11, 2, 8, 4, 21, 50, 51, 57, 108, 109]],
  ['Frontend', [12, 66, 59, 25, 26, 17, 20, 24, 47, 68]],
  ['Backend', [18, 27, 22, 33, 34, 3, 28, 29, 112]],
  ['Hạ tầng', [31, 62, 63, 88, 64, 65, 23, 60, 9, 7, 37, 38, 44, 45, 46, 48, 85]],
  ['Bán hàng và thanh toán', [41, 91, 84, 98, 99, 102, 106, 107, 72, 93, 104, 111]],
  ['Phân tích và quảng cáo', [10, 42, 36, 32, 71, 73, 74, 76, 77, 78, 83, 86, 90, 94, 96, 97, 54, 110]],
  ['Plugin và theme', [87, 80, 81, 82, 100]],
  ['Liên lạc và hỗ trợ', [52, 53, 75, 30, 15, 13, 39]],
  ['Bảo mật và riêng tư', [16, 69, 67, 70]],
];
const OTHER = 'Khác';
const byCat = new Map(SECTIONS.flatMap(([title, ids]) => ids.map((id, rank) => [id, { title, rank }])));
const rank = (item) => byCat.get(item.catId)?.rank ?? 0;

// Trả về [[tên nhóm, công nghệ[]]], bỏ nhóm trống.
export function toSections(items) {
  const groups = new Map([...SECTIONS.map(([title]) => [title, []]), [OTHER, []]]);
  for (const item of items) groups.get(byCat.get(item.catId)?.title ?? OTHER).push(item);
  return [...groups].filter(([, list]) => list.length).map(([title, list]) => [title, list.sort((a, b) => rank(a) - rank(b))]);
}

export function toText(url, items) {
  const line = (t) => [t.name, t.version, t.confidence < 100 && '(?)'].filter(Boolean).join(' ');
  return [url, ...toSections(items).map(([title, list]) => `- ${title}: ${list.map(line).join(', ')}`)].join('\n');
}
