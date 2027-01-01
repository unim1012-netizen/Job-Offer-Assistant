// 本地读取用户上传的文档（.docx / .txt / .md），纯浏览器实现，不上传任何文件

const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_TEXT_CHARS = 8000;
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
 * 返回 { text, kind, truncated, totalChars }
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
  const truncated = totalChars > MAX_TEXT_CHARS;
  if (truncated) text = text.slice(0, MAX_TEXT_CHARS);
  return { text, kind, truncated, totalChars };
}


/**
 * 批量文档的解析分批（网页版多选上传与 Skill CLI 共用）：
 * - 合并后不超过单次上限：合成一份（每份带文件名小标题），一次解析；
 * - 超过上限：每份文档各成一批，依次解析后合并草稿，避免排在后面的文件被截掉。
 */
export function planDocBatches(docs, maxChars = MAX_TEXT_CHARS) {
  const list = (Array.isArray(docs) ? docs : [])
    .map((d) => ({
      name: String(d.name || '未命名文档'),
      text: String(d.text || '').trim(),
      truncated: !!d.truncated,
      totalChars: Number(d.totalChars) || String(d.text || '').length,
    }))
    .filter((d) => d.text);
  if (!list.length) return { batches: [], notice: '', fileCount: 0, totalChars: 0 };
  const totalChars = list.reduce((n, d) => n + d.text.length, 0);
  const joined = list.map((d) => `【${d.name}】\n${d.text}`).join('\n\n');
  if (joined.length <= maxChars) {
    return { batches: [{ text: joined, files: list.map((d) => d.name) }], notice: '', fileCount: list.length, totalChars };
  }
  const truncatedCount = list.filter((d) => d.truncated).length;
  const notice = `共 ${list.length} 份文档、合计 ${totalChars} 字，超过单次 ${maxChars} 字上限，会按文档分 ${list.length} 次依次解析再合并草稿${truncatedCount ? `（其中 ${truncatedCount} 份超长，只取了前 ${maxChars} 字）` : ''}。`;
  return { batches: list.map((d) => ({ text: d.text, files: [d.name] })), notice, fileCount: list.length, totalChars };
}
