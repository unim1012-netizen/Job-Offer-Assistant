// 纯工具函数（不碰 DOM，可在 Node 测试里直接用）
export function nid(prefix = 'id') {
  const rnd = Math.random().toString(36).slice(2, 8);
  const t = Date.now().toString(36).slice(-5);
  return `${prefix}_${t}${rnd}`;
}

export function nowIso() { return new Date().toISOString(); }

export function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

export function truncate(s, n = 120) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

export function uniq(arr) { return [...new Set(arr)]; }

export function safeFileName(s) { return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60); }

/** 从一份导出文本里截取 markdown 代码块（用于单测校验） */
export function countChars(s) { return String(s || '').replace(/\s/g, '').length; }
