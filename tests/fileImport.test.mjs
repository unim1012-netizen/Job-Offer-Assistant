// 上传建档单测：docx 文本提取、文件类型校验、简历模式抽取校验（node tests/fileImport.test.mjs）
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import * as V from '../js/core/validators.js';
import { extractDocxText, docxXmlToText, readTextFile, planDocBatches, mergeDuplicateExperiences, restoreMissingNumericLines } from '../js/shared/fileText.js';
import { w1ExtractFromDocs } from '../js/core/workflows.js';
import { validateW1Consolidate } from '../js/core/validators.js';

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

// 批量经历文档：不再有 8000 字上限，所有文件合成一份完整材料一次解析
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
    { name: 'A.docx', text: '甲'.repeat(9000) },
    { name: 'B.txt', text: '乙'.repeat(9000) },
    { name: 'C.txt', text: '   ' },
  ]);
  assert.equal(big.fileCount, 2);
  assert.equal(big.batches.length, 1);
  assert.ok(big.batches[0].text.length > 18000);
  assert.equal(big.notice, '');
  assert.equal(planDocBatches([]).batches.length, 0);
  console.log('fileImport.test.mjs ✓ 批量文档不截断、不设 8000 上限断言通过');
}

// 超过 8000 字的文本文件也要完整读入，不截断
{
  const longText = '经历：' + '测'.repeat(12000);
  const r = await readTextFile(new File([longText], '长文档.txt', { type: 'text/plain' }));
  assert.equal(r.text.length, longText.length);
  assert.equal(r.truncated, false);
  assert.equal(r.totalChars, longText.length);
}

// 重复草稿合并：同一段经历的动作/结果取并集去重，不丢信息点
{
  const merged = mergeDuplicateExperiences([
    { title: '校园二手交易小程序改版', org: '课程项目', role: '产品组长', start: '2025.03', actions: ['访谈 12 位同学', '写 6 页需求文档'], results: ['课程优秀项目'] },
    { title: '校园二手交易小程序改版', org: '课程项目', end: '2025.06', actions: ['访谈 12 位同学', '整理 6 页需求文档', '做用户分群'], results: ['课程优秀项目', '校内 200 人使用'] },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].start, '2025.03');
  assert.equal(merged[0].end, '2025.06');
  assert.ok(merged[0].actions.includes('做用户分群'));
  assert.ok(merged[0].actions.some((x) => x.includes('6 页需求文档')));
  assert.equal(merged[0].actions.filter((x) => x === '访谈 12 位同学').length, 1);
  assert.deepEqual(merged[0].results, ['课程优秀项目', '校内 200 人使用']);
}

// 整合校验与数字信息兜底：整合稿漏了数字，会把含该数字的原句补回
{
  const c = validateW1Consolidate({ mergedText: '整合后的内容', removed: ['重复条目'], notes: '已去重' });
  assert.equal(c.removed.length, 1);
  assert.throws(() => validateW1Consolidate({ mergedText: '' }), /没有返回整合后的材料/);
  const fixed = restoreMissingNumericLines('2025 年完成项目，回收 86 份问卷。2025 年完成项目。', '完成项目');
  assert.match(fixed, /86/);
  assert.match(fixed, /2025/);
  assert.equal(fixed.split('2025 年完成项目').length - 1, 1);
}

// 上传整合工作流：先整合去重再抽取，合并重复草稿，超 8000 字也能一次处理
{
  const calls = [];
  const events = [];
  const llm = {
    chatJSON: async (system) => {
      calls.push(system);
      if (system.includes('信息整合助手')) {
        return { mergedText: '校园二手交易小程序改版：访谈同学，写需求文档，做用户分群。市场调查大赛：回收 86 份问卷。', removed: ['重复的校园项目描述'], notes: '两处重复已合并' };
      }
      return {
        experiences: [
          { title: '校园二手交易小程序改版', org: '课程项目', actions: ['访谈 12 位同学', '写 6 页需求文档'], results: ['课程优秀项目'] },
          { title: '校园二手交易小程序改版', org: '课程项目', actions: ['访谈 12 位同学', '做用户分群'], results: ['校内 200 人使用'] },
          { title: '市场调查大赛', org: '校赛', actions: ['回收 86 份问卷', '主笔 18 页报告'], results: ['校赛二等奖'] },
        ],
        skills: ['Figma', 'Figma', '数据分析'],
      };
    },
  };
  const ctx = { repo: { listExperiences: async () => [], addEvent: async (...a) => events.push(a) }, llm };
  const res = await w1ExtractFromDocs(ctx, { docs: [
    { name: 'A.txt', text: '校园项目：访谈了 12 位同学，写了 6 页需求文档。' + '甲'.repeat(5000) },
    { name: 'B.txt', text: '校园项目重复内容；市场调查大赛回收 86 份问卷。' + '乙'.repeat(5000) },
  ] });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('信息整合助手'));
  assert.ok(calls[1].includes('求职档案整理助手'));
  assert.equal(res.fileCount, 2);
  assert.equal(res.removed[0], '重复的校园项目描述');
  assert.equal(res.originalChars > 10000, true);
  assert.equal(res.experiences.length, 2);
  const campus = res.experiences.find((x) => x.title === '校园二手交易小程序改版');
  assert.equal(campus.actions.filter((x) => x === '访谈 12 位同学').length, 1);
  assert.ok(campus.actions.includes('做用户分群'));
  assert.ok(campus.results.includes('校内 200 人使用'));
  assert.match(res.mergedText, /86/); // 模型整合稿没写 12/6/200 时由数字兜底补回
  assert.match(res.mergedText, /12/);
  assert.deepEqual(res.skills, ['Figma', '数据分析']);
  assert.ok(events.some((e) => e[0] === 'capability_draft_created'));
  console.log('fileImport.test.mjs ✓ 上传整合去重与工作流断言通过');
}
