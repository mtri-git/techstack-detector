// So khớp chạy trong worker để popup không bị đơ, và để ngắt được nếu một regex chạy quá lâu.
import { EXTRA_RULES } from './rules.js';
import { compile, conclude, match, queries } from './engine.js';

const ready = fetch('data/fingerprints.json').then((r) => r.json()).then((data) => compile(data, EXTRA_RULES));

// Mỗi lô dấu vết (trang, file, dns...) được so đúng một lần và giữ lại kết quả.
const batches = new Map();

onmessage = async ({ data: { id, type, batch, signals } }) => {
  try {
    const db = await ready;
    if (type === 'queries') return postMessage({ id, result: { ...queries(db), total: db.techs.size } });
    if (signals) batches.set(batch, match(signals, db)); else batches.delete(batch);
    postMessage({ id, result: conclude([...batches.values()], db) });
  } catch (err) {
    postMessage({ id, error: err.message });
  }
};
