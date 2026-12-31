// 极简 DOM / 弹窗 / Toast / 下载 / Markdown 预览
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function toast(msg, type = '') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; setTimeout(() => el.remove(), 260); }, type === 'err' ? 5200 : 3200);
}

export function setBusy(btn, busy) {
  if (!btn) return;
  btn.classList.toggle('loading', !!busy);
  btn.disabled = !!busy;
}

/**
 * 打开弹窗。actions: [{label, kind, onClick(close, bodyEl, modalEl), closeOnClick}]
 */
export function openModal({ title = '', desc = '', body = '', wide = false, actions = [], onClose = null }) {
  const root = document.getElementById('modal-root');
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    ${title ? `<h3>${esc(title)}</h3>` : ''}
    ${desc ? `<div class="m-desc">${esc(desc)}</div>` : ''}
    <div class="m-body">${body}</div>
    <div class="m-actions"></div>
  </div>`;
  const box = mask.querySelector('.modal');
  const bodyEl = mask.querySelector('.m-body');
  const actEl = mask.querySelector('.m-actions');
  let closed = false;
  const close = (reason = 'cancel') => {
    if (closed) return; closed = true;
    mask.remove();
    if (onClose) onClose(reason);
  };
  actions.forEach((a) => {
    const b = document.createElement('button');
    b.className = `btn ${a.kind === 'ghost' ? 'btn-ghost' : a.kind === 'danger' ? 'btn-danger' : ''} ${a.kind === 'quiet' ? 'btn-quiet' : ''}`.trim();
    b.textContent = a.label;
    b.addEventListener('click', async () => {
      try {
        const r = await a.onClick(close, bodyEl, box);
        if (a.closeOnClick !== false && r !== false) close(a.value || 'ok');
      } catch (e) { toast(e?.message || '操作失败', 'err'); }
    });
    actEl.appendChild(b);
  });
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) close('backdrop'); });
  document.addEventListener('keydown', function onKey(e) { if (e.key === 'Escape') { close('esc'); document.removeEventListener('keydown', onKey); } });
  root.appendChild(mask);
  return { close, el: box, bodyEl };
}

export function confirmDialog({ title, text, okLabel = '确认', cancelLabel = '取消', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal({
      title, desc: text,
      actions: [
        { label: cancelLabel, kind: 'ghost', onClick: (close) => { done = true; close(); resolve(false); } },
        { label: okLabel, kind: danger ? 'danger' : 'primary', onClick: (close) => { done = true; close(); resolve(true); } },
      ],
      onClose: () => { if (!done) resolve(false); },
    });
    return m;
  });
}

export function promptDialog({ title, desc = '', placeholder = '', value = '', okLabel = '确定', multiline = false }) {
  return new Promise((resolve) => {
    let done = false;
    const field = multiline
      ? `<textarea id="pd-input" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
      : `<input id="pd-input" type="text" placeholder="${esc(placeholder)}" value="${esc(value)}">`;
    const m = openModal({
      title, desc, body: `<div class="field">${field}</div>`,
      actions: [
        { label: '取消', kind: 'ghost', onClick: (close) => { done = true; close(); resolve(null); } },
        {
          label: okLabel, kind: 'primary', closeOnClick: false,
          onClick: (close, bodyEl) => { const v = bodyEl.querySelector('#pd-input').value.trim(); if (!v) { toast('不能为空', 'warn'); return; } done = true; close(); resolve(v); },
        },
      ],
      onClose: () => { if (!done) resolve(null); },
    });
    setTimeout(() => m.bodyEl.querySelector('#pd-input')?.focus(), 30);
  });
}

export function download(filename, content, mime = 'application/octet-stream') {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('已复制', 'ok'); return true; }
  catch { toast('复制失败：浏览器不允许访问剪贴板，请手动选中复制', 'warn'); return false; }
}

/* ---------- 轻量 Markdown → HTML（先转义，后排版；不外链、不执行脚本） ---------- */
export function renderMarkdown(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let inCode = false; let codeBuf = []; let listBuf = []; let paraBuf = []; let tableBuf = []; let quoteBuf = [];
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
  const flushPara = () => { if (paraBuf.length) { out.push(`<p>${inline(paraBuf.join(' '))}</p>`); paraBuf = []; } };
  const flushList = () => { if (listBuf.length) { out.push(`<ul>${listBuf.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`); listBuf = []; } };
  const flushQuote = () => { if (quoteBuf.length) { out.push(`<blockquote>${inline(quoteBuf.join(' '))}</blockquote>`); quoteBuf = []; } };
  const flushTable = () => {
    if (!tableBuf.length) return;
    const rows = tableBuf.map((r) => r.split('|').map((c) => c.trim()));
    const body = rows.filter((r, i) => !(i === 1 && r.every((c) => /^:?-{2,}:?$/.test(c))));
    const html = body.map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join('')}</tr>`).join('');
    out.push(`<table>${html}</table>`); tableBuf = [];
  };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); flushTable(); };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^```/.test(line.trim())) {
      if (!inCode) { flushAll(); inCode = true; codeBuf = []; } else { out.push(`<pre>${esc(codeBuf.join('\n'))}</pre>`); inCode = false; }
      continue;
    }
    if (inCode) { codeBuf.push(raw); continue; }
    if (!line.trim()) { flushPara(); flushList(); flushQuote(); flushTable(); continue; }
    if (/^\|.*\|$/.test(line.trim())) { flushPara(); flushList(); flushQuote(); tableBuf.push(line.trim()); continue; }
    if (/^#{1,4}\s+/.test(line)) { flushAll(); const n = line.match(/^#+/)[0].length; out.push(`<h${n}>${inline(line.replace(/^#+\s+/, ''))}</h${n}>`); continue; }
    if (/^---+$/.test(line.trim())) { flushAll(); out.push('<hr>'); continue; }
    if (/^[-*•]\s+/.test(line.trim())) { flushPara(); flushQuote(); listBuf.push(line.trim().replace(/^[-*•]\s+/, '')); continue; }
    if (/^>\s?/.test(line.trim())) { flushPara(); flushList(); quoteBuf.push(line.trim().replace(/^>\s?/, '')); continue; }
    flushList(); flushQuote(); paraBuf.push(line.trim());
  }
  if (inCode) out.push(`<pre>${esc(codeBuf.join('\n'))}</pre>`);
  flushAll();
  return out.join('\n');
}

/** 把表单里的字段读成对象（name → value） */
export function readForm(root) {
  const out = {};
  root.querySelectorAll('[name]').forEach((el) => {
    if (el.type === 'checkbox') { out[el.name] = el.checked; return; }
    if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; return; }
    out[el.name] = el.value;
  });
  return out;
}
