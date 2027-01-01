// 上传建档单测：docx 文本提取、文件类型校验、简历模式抽取校验（node tests/fileImport.test.mjs）
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import * as V from '../js/core/validators.js';
import { extractDocxText, docxXmlToText, readTextFile, planDocBatches } from '../js/shared/fileText.js';

/** 拼一个最小 zip（只含一个 word/document.xml），method: 0=存储 8=deflate */
function makeDocx(xml, method = 8) {
  const name = Buffer.from('word/document.xml', 'utf8');
  const raw = Buffer.from(xml, 'utf8');
  const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6);
  local.writeUInt16LE(method, 8); local.writeUInt32LE(0, 10); local.writeUInt32LE(0, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0, 8); central.writeUInt16LE(method, 10);
  central.writeUInt32LE(0, 12); central.writeUInt32LE(0, 16);
  central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24);
  central.writeUInt16LE(name.length, 28); central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32);
  central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36); central.writeUInt32LE(0, 38);
  central.writeUInt32LE(0, 42);
  const localSize = local.length + name.length + data.length;
  const centralSize = central.length + name.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralSize, 12); eocd.writeUInt32LE(localSize, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([local, name, data, central, name, eocd]);
}

const XML = `<?xml version="1.0"?><w:document><w:body>
<w:p><w:r><w:t>张三 简历</w:t></w:r></w:p>
<w:p><w:r><w:t>2026.06-2026.09 某科技公司 产品实习生</w:t></w:r><w:r><w:tab/><w:t>负责用户访谈与需求文档</w:t></w:r></w:p>
<w:p><w:r><w:t>输出 6 页需求文档 &amp; 原型</w:t></w:r></w:p>
</w:body></w:document>`;

// 1) docx（deflate 与不压缩两种）都能读出正文
{
  for (const method of [8, 0]) {
    const buf = makeDocx(XML, method);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const text = await extractDocxText(ab);
    assert.match(text, /张三 简历/);
    assert.match(text, /产品实习生\t负责用户访谈与需求文档/);
    assert.match(text, /需求文档 & 原型/);
  }
  assert.equal(docxXmlToText('<w:p><w:r><w:t>甲</w:t></w:r></w:p><w:p><w:r><w:t>乙</w:t></w:r></w:p>'), '甲\n乙');
}

// 2) 文件类型：txt 正常读；pdf / 未知格式给中文提示
{
  const r = await readTextFile(new File(['我的经历：做过一个课程项目'], '经历.txt', { type: 'text/plain' }));
  assert.match(r.text, /课程项目/);
  assert.equal(r.truncated, false);
  await assert.rejects(() => readTextFile(new File(['x'], '简历.pdf', { type: 'application/pdf' })), /PDF/);
  await assert.rejects(() => readTextFile(new File(['x'], '简历.doc')), /另存为/);
  await assert.rejects(() => readTextFile(new File(['x'], '图片.png', { type: 'image/png' })), /支持/);
}

// 3) 简历模式：额外提取基本信息与求职意向关键词；非简历模式不返回这些字段
{
  const raw = {
    profile: { name: '林小满', school: '复旦大学', major: '伦理学', graduationYear: '2029 届', grade: '研一' },
    roleKeywords: ['AI 产品', '#产品', '', 'x', 'y'],
    experiences: [{ title: '校园二手交易小程序改版', actions: ['访谈 12 位同学'] }],
    skills: ['Figma'],
  };
  const r = V.validateW1Extract(raw, { mode: 'resume' });
  assert.equal(r.profile.graduationYear, '2029');
  assert.equal(r.profile.school, '复旦大学');
  assert.deepEqual(r.roleKeywords, ['AI 产品', '产品', 'x']);
  const r2 = V.validateW1Extract(raw, { mode: 'experiences' });
  assert.deepEqual(r2.profile, {});
  assert.deepEqual(r2.roleKeywords, []);
  // 简历只有基本信息、没抽出经历也不报错（基本信息先确认入档）
  const r3 = V.validateW1Extract({ profile: { name: '林小满' }, experiences: [], skills: [] }, { mode: 'resume' });
  assert.equal(r3.profile.name, '林小满');
  assert.throws(() => V.validateW1Extract({ profile: { name: '林小满' }, experiences: [], skills: [] }, { mode: 'experiences' }), /没有从这段话/);
}
console.log('fileImport.test.mjs ✓ 全部断言通过');

// 批量经历文档：总长在上限内合成一批，超出则按文档分批，空白文档跳过
{
  const small = planDocBatches([
    { name: 'A.docx', text: '经历一：校园活动策划，负责宣传与统计。' },
    { name: 'B.md', text: '经历二：课程项目，负责访谈与需求整理。' },
  ]);
  assert.equal(small.batches.length, 1);
  assert.equal(small.fileCount, 2);
  assert.ok(small.batches[0].text.includes('【A.docx】') && small.batches[0].text.includes('【B.md】'));
  assert.deepEqual(small.batches[0].files, ['A.docx', 'B.md']);
  assert.equal(small.notice, '');

  const big = planDocBatches([
    { name: 'A.docx', text: '甲'.repeat(6000) },
    { name: 'B.txt', text: '乙'.repeat(6000), truncated: true, totalChars: 12000 },
    { name: 'C.txt', text: '   ' },
  ]);
  assert.equal(big.fileCount, 2);
  assert.equal(big.batches.length, 2);
  assert.equal(big.batches[0].text.length, 6000);
  assert.equal(big.batches[1].text.length, 6000);
  assert.ok(big.notice.includes('2 份文档') && big.notice.includes('分 2 次'));
  assert.equal(planDocBatches([]).batches.length, 0);
  console.log('fileImport.test.mjs ✓ 批量文档分批断言通过');
}
