// 本地读取用户上传的文档（.docx / .txt / .md），纯浏览器实现，不上传任何文件

const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const ACCEPT_ATTR = '.docx,.txt,.md,.markdown';

function extOf(name) {
  const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return m ? m[1] : '';
}

/** 把 docx 的 word/document.xml 转成纯文本 */
export function docxXmlToText(xml) {
  let s = String(xml || '');
  s = s.replace(/<w:instrText[^>]*>[\s\S]*?<\/w:instrText>/g, '');
  s = s.replace(/<w:tab\b[^>]*\/>/g, '\t');
  s = s.replace(/<w:br\b[^>]*\/>/g, '\n');
  s = s.replace(/<\/w:p>/g, '\n');
  s = s.replace(/<\/w:tc>/g, '\t');
  s = s.replace(/<\/w:tr>/g, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  s = s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
  s = s.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
  const lines = s.split(/\r?\n/).map((line) => line.replace(/[ \u00a0]+/g, ' ').replace(/^\s+|\s+$/g, ''));
  return lines.filter((l, i, arr) => l || (arr[i - 1] && arr[i - 1] !== '')).join('\n').trim();
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前浏览器不支持解压 .docx 文件。请把文档另存为 .txt 或 .md 后再上传，或者直接复制文字粘贴。');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

function readU16(dv, o) { return dv.getUint16(o, true); }
function readU32(dv, o) { return dv.getUint32(o, true); }

/** 从 docx（zip）字节里取出 word/document.xml 的文本 */
export async function extractDocxText(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const dv = new DataView(arrayBuffer);
  // 1) 从尾部找到 End of Central Directory
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('这个 .docx 文件似乎损坏了，读不出内容。可以先用 Word 打开后另存为 .txt 再上传。');
  const count = readU16(dv, eocd + 10);
  const cdOffset = readU32(dv, eocd + 16);
  let p = cdOffset;
  let target = null;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) break;
    const method = readU16(dv, p + 10);
    const compSize = readU32(dv, p + 20);
    const nameLen = readU16(dv, p + 28);
    const extraLen = readU16(dv, p + 30);
    const cmtLen = readU16(dv, p + 32);
    const localOffset = readU32(dv, p + 42);
    const name = new TextDecoder('utf-8').decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (name === 'word/document.xml') { target = { method, compSize, localOffset }; break; }
    p += 46 + nameLen + extraLen + cmtLen;
  }
  if (!target) throw new Error('这个 .docx 里没有找到正文（word/document.xml）。可以先用 Word 打开后另存为 .txt 再上传。');
  const lo = target.localOffset;
  if (dv.getUint32(lo, true) !== 0x04034b50) throw new Error('这个 .docx 的文件结构不完整，读不出来。可以另存为 .txt 再上传。');
  const lNameLen = readU16(dv, lo + 26);
  const lExtraLen = readU16(dv, lo + 28);
  const dataStart = lo + 30 + lNameLen + lExtraLen;
  const raw = bytes.subarray(dataStart, dataStart + target.compSize);
  let xmlBytes;
  if (target.method === 0) xmlBytes = raw;
  else if (target.method === 8) xmlBytes = await inflateRaw(raw);
  else throw new Error('这个 .docx 用了不支持的压缩方式，读不出来。可以另存为 .txt 再上传。');
  const xml = new TextDecoder('utf-8').decode(xmlBytes);
  return docxXmlToText(xml);
}

/**
 * 读取上传文件里的纯文本。
 * 支持 .docx / .txt / .md / .markdown / .json（按文本读）。
 * 返回完整正文，不再按字数截断：{ text, kind, truncated, totalChars }
 */
export async function readTextFile(file) {
  if (!file) throw new Error('没有选中文件。');
  if (file.size > MAX_FILE_BYTES) throw new Error('文件超过 8 MB 了，请拆成几份再上传。');
  const ext = extOf(file.name);
  let text = '';
  let kind = 'text';
  if (ext === 'docx') {
    kind = 'docx';
    text = await extractDocxText(await file.arrayBuffer());
  } else if (ext === 'pdf') {
    throw new Error('暂不支持直接读取 PDF。请在 Word 或预览里「另存 / 导出为 Word（.docx）或纯文本（.txt）」，或者直接复制里面的文字粘贴到下面。');
  } else if (ext === 'doc') {
    throw new Error('旧版 Word（.doc）读不出来，请另存为 .docx 或 .txt 再上传。');
  } else if (['txt', 'md', 'markdown', 'json', 'csv'].includes(ext) || (file.type || '').startsWith('text/')) {
    text = await file.text();
  } else {
    throw new Error('支持 .docx、.txt、.md 文件；其他格式请另存为 Word 或纯文本后再上传。');
  }
  text = String(text || '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const totalChars = text.length;
  return { text, kind, truncated: false, totalChars };
}

/** 把多份文档按【文件名】拼成一份完整材料（不截断、不分批） */
export function mergeDocsText(docs) {
  const list = (Array.isArray(docs) ? docs : [])
    .map((d) => ({ name: String(d.name || '未命名文档'), text: String(d.text || '').trim() }))
    .filter((d) => d.text);
  return list.map((d) => `【${d.name}】\n${d.text}`).join('\n\n');
}

function normKey(v) {
  return String(v || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '').trim();
}

/** 把文本列表去重：完全重复或一方完全包含另一方时保留信息更全的那条，不删独有内容 */
export function mergeUniqueLines(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const s = String(raw || '').trim();
    if (!s) continue;
    const k = normKey(s);
    if (!k) continue;
    const hit = out.findIndex((x) => { const xk = normKey(x); return xk === k || xk.includes(k) || k.includes(xk); });
    if (hit < 0) out.push(s);
    else if (s.length > out[hit].length) out[hit] = s;
  }
  return out;
}

/**
 * 兜底合并重复的经历草稿：
 * 标题相同（或同组织下标题互相包含）视为同一段经历，保留时间/角色等更完整的信息，
 * actions / results 合并去重，不丢任何一条独有的信息点。
 */
export function mergeDuplicateExperiences(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const e = { ...raw };
    e.actions = mergeUniqueLines(e.actions);
    e.results = mergeUniqueLines(e.results);
    const tk = normKey(e.title);
    const hit = out.findIndex((x) => {
      const xk = normKey(x.title);
      if (tk && xk && (tk === xk || (e.org && x.org && normKey(e.org) === normKey(x.org) && (tk.includes(xk) || xk.includes(tk))))) return true;
      return false;
    });
    if (hit < 0) { out.push(e); continue; }
    const t = out[hit];
    for (const k of ['title', 'org', 'role', 'start', 'end', 'rawText']) {
      if (!t[k] && e[k]) t[k] = e[k];
    }
    t.actions = mergeUniqueLines([...(t.actions || []), ...(e.actions || [])]);
    t.results = mergeUniqueLines([...(t.results || []), ...(e.results || [])]);
  }
  return out;
}

/** 本机兜底去重：只删除完全相同的重复行，保留所有不重复的内容与顺序 */
export function dedupeDocumentText(text) {
  const seen = new Set();
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const k = line.trim().replace(/\s+/g, ' ');
    if (k) {
      if (seen.has(k)) continue;
      seen.add(k);
    }
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 整合后检查原文里的数字是否都还在；漏掉的连同所在句子补回，确保数字类信息点不丢 */
export function restoreMissingNumericLines(originalText, mergedText) {
  const orig = String(originalText || '');
  let merged = String(mergedText || '');
  const nums = (s) => new Set((s.match(/\d+(?:\.\d+)?%?/g) || []));
  const mergedNums = nums(merged);
  const missing = [...nums(orig)].filter((n) => !mergedNums.has(n));
  if (!missing.length) return merged;
  const lines = orig.split(/[\n。；;]+/).map((x) => x.trim()).filter((x) => x && missing.some((n) => x.includes(n)));
  const add = mergeUniqueLines(lines).filter((line) => !merged.includes(line));
  if (!add.length) return merged;
  return `${merged}\n\n【原文数字信息补充】\n${add.join('\n')}`;
}


/**
 * 多份文档的解析计划：不再按字数上限拆分或截断，全部文件合成一份完整材料一次解析。
 * 保留 batches/files/notice 字段，兼容网页版与 Skill CLI 的调用。
 */
export function planDocBatches(docs) {
  const list = (Array.isArray(docs) ? docs : [])
    .map((d) => ({
      name: String(d.name || '未命名文档'),
      text: String(d.text || '').trim(),
      truncated: false,
      totalChars: String(d.text || '').trim().length,
    }))
    .filter((d) => d.text);
  if (!list.length) return { batches: [], notice: '', fileCount: 0, totalChars: 0 };
  const joined = mergeDocsText(list);
  return {
    batches: [{ text: joined, files: list.map((d) => d.name) }],
    notice: '',
    fileCount: list.length,
    totalChars: joined.length,
  };
}
