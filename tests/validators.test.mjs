// 校验器单测：node tests/validators.test.mjs
import assert from 'node:assert/strict';
import * as V from '../js/core/validators.js';
import { STATUS_LABEL } from '../js/shared/constants.js';

// W1：抽取结果过滤空项，没有可用内容要报错
{
  const r = V.validateW1Extract({ experiences: [
    { title: '', org: '', actions: [] },
    { title: '课程项目', actions: ['访谈 12 位同学', '写了需求文档'], results: ['优秀项目'], rawText: '我访谈了 12 位同学' },
  ], skills: ['Figma', ''] });
  assert.equal(r.experiences.length, 1);
  assert.equal(r.experiences[0].title, '课程项目');
  assert.deepEqual(r.skills, ['Figma']);
  assert.throws(() => V.validateW1Extract({ experiences: [], skills: [] }), /没有从这段话/);
}

// W2：越界 experienceIndex 的证据被丢掉，没有证据 → 来源记为“自述”
{
  const r = V.validateW2Capabilities({ capabilities: [
    { name: '用户访谈', level: '熟练', evidence: [{ experienceIndex: 0, quote: '访谈了 12 位同学' }, { experienceIndex: 9, quote: '不存在' }] },
    { name: '数据分析', level: '天才', evidence: [] },
    { name: '用户访谈', evidence: [] }, // 重复名
    { name: '', evidence: [] },
  ] }, { experienceCount: 1 });
  assert.equal(r.capabilities.length, 2);
  assert.equal(r.capabilities[0].source, '经历');
  assert.equal(r.capabilities[0].evidence.length, 1);
  assert.equal(r.capabilities[1].level, '了解');
  assert.equal(r.capabilities[1].source, '自述');
}

// W3：最多 3 条，缺字段有兜底；空要报错
{
  const r = V.validateW3Directions({ directions: [1, 2, 3, 4].map((i) => ({ title: `方向${i}`, fit: '因为', keywords: ['#AI产品'] })) });
  assert.equal(r.directions.length, 3);
  assert.deepEqual(r.directions[0].keywords, ['AI产品']);
  assert.ok(r.directions[0].basis.length >= 1);
  assert.throws(() => V.validateW3Directions({ directions: [] }), /没有给出可用的方向/);
}

// W4：硬规则——没有有效 evidence 的“满足/部分满足”必须降级为“还不知道·证据不足”
{
  const raw = { items: [
    { requirement: '用户访谈', status: 'satisfied', evidence: [{ capabilityId: 'cap_1', quote: '访谈了 12 位同学' }] },
    { requirement: '需求文档', status: 'satisfied', evidence: [] }, // 无证据 → 降级
    { requirement: '竞品分析', status: 'partial', evidence: [{ capabilityId: 'cap_不存在', quote: '编的' }] }, // 无效 id → 降级
    { requirement: '必须会 SQL', status: 'gap', reason: '档案里没有 SQL', isHard: true },
    { requirement: 'AI 实习经历', status: 'unknown', unknownReason: '胡写的原因' },
    { requirement: '周一到岗', status: '满足', evidence: [] }, // 非法状态 → unknown
  ] };
  const r = V.validateW4Match(raw, { capabilityIds: ['cap_1'] });
  assert.equal(r.items.length, 6);
  assert.equal(r.items[0].status, 'satisfied');
  assert.equal(r.items[0].evidence.length, 1);
  assert.equal(r.items[1].status, 'unknown');
  assert.equal(r.items[1].unknownReason, '证据不足');
  assert.match(r.items[1].reason, /规则降级/);
  assert.equal(r.items[2].status, 'unknown');
  assert.equal(r.items[2].evidence.length, 0);
  assert.equal(r.items[3].status, 'gap');
  assert.equal(r.items[3].isHard, true);
  assert.equal(r.items[4].status, 'unknown');
  assert.equal(r.items[4].unknownReason, '证据不足');
  assert.equal(r.items[5].status, 'unknown');
  assert.ok(Object.values(STATUS_LABEL).includes(STATUS_LABEL[r.items[5].status]));
  assert.throws(() => V.validateW4Match({ items: [] }), /没有拆出任何岗位要求/);
}

// W4：证据只保留档案里存在的 capabilityId，最多 3 条，去重
{
  const ev = [1, 2, 3, 2, 4].map((n) => ({ capabilityId: `c${n}`, quote: `引文${n}` }));
  const r = V.validateW4Match({ items: [{ requirement: 'A', status: 'satisfied', evidence: ev }] }, { capabilityIds: ['c1', 'c2', 'c3', 'c4'] });
  assert.equal(r.items[0].evidence.length, 3);
  assert.deepEqual(r.items[0].evidence.map((e) => e.capabilityId), ['c1', 'c2', 'c3']);
}

// W5：太短的简历要报错；字符串也能接
{
  assert.throws(() => V.validateW5Resume({ markdown: '# 太短' }), /太短/);
  const ok = '# 姓名（求职意向：AI 产品实习生）\n\n## 教育背景\n\n某大学 哲学 硕士在读（2026.09 入学），预计 2029 年毕业。\n\n## 项目经历\n\n**校园二手交易小程序改版（产品组长）**（2025.03–2025.06）\n- 访谈 12 位同学并整理 9 条痛点，写出 6 页改版需求文档，画了 14 张低保真原型。\n\n## 能力与工具\n\n- 用户访谈（熟练）· 需求文档（能上手）· Figma 原型（能上手）。\n\n## 说明\n\n- 缺口：AI 产品实习经历还不知道。这份草稿只使用已确认的经历。\n';
  assert.equal(V.validateW5Resume(ok).markdown, ok.trim());
}

// W6：准备包字段整理，垃圾项过滤
{
  const r = V.validateW6Prep({ plan: { mustKnow: ['重点1', ''], gaps: '不是数组', questions: [{ q: '介绍项目', why: '看经历', hint: '用课程项目' }, { q: '' }], checklist: ['带作品集'], facts: [] } });
  assert.deepEqual(r.plan.mustKnow, ['重点1']);
  assert.deepEqual(r.plan.gaps, []);
  assert.equal(r.plan.questions.length, 1);
  assert.throws(() => V.validateW6Prep({ plan: {} }), /没有生成可用的准备清单/);
}

// W7：偏好建议必须 key 合法、值可归一化、与原值相同则丢弃
{
  const r = V.validateW7Review({ summary: '总结', suggestions: [
    { type: 'update_preference', key: 'dailyMin', value: '220', text: '薪资下限提到 220', current: 200 },
    { type: 'update_preference', key: 'dailyMin', value: 200, text: '没变化', current: 200 },
    { type: 'update_preference', key: 'city', value: '上海、杭州', text: '城市放宽', current: ['上海'] },
    { type: 'update_preference', key: 'hackField', value: 'x', text: '非法键' },
    { type: 'new_gap', text: '补 AI 评测基础' },
    { type: 'delete_everything', text: '非法类型 → note' },
    { type: 'note', text: '' },
  ] });
  assert.equal(r.summary, '总结');
  assert.equal(r.suggestions.length, 4);
  assert.equal(r.suggestions[0].value, 220);
  assert.deepEqual(r.suggestions[1].value, ['上海', '杭州']);
  assert.equal(r.suggestions[2].type, 'new_gap');
  assert.equal(r.suggestions[3].type, 'note');
  assert.equal(V.normalizePrefValue('workTypes', ['实习', '火星']).length, 1);
  assert.equal(V.normalizePrefValue('remoteOk', 'yes'), undefined);
}

// 快照校验
{
  assert.throws(() => V.validateSnapshot({ jobs: [] }), /为空/);
  const s = V.validateSnapshot({ datasetId: 'd', capturedAt: '2026-12-18', jobs: [{ jobId: 'j1', title: 'AI 产品' }, { jobId: '', title: 'x' }] });
  assert.equal(s.jobs.length, 1);
}
console.log('validators.test.mjs ✓ 全部断言通过');
