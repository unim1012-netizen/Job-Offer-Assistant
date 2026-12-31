// 工作流集成测试（无 LLM mock，但用内存仓库走真实规则路径）：node tests/workflows.test.mjs
import assert from 'node:assert/strict';
import { createMemoryRepo } from '../js/store/repo.js';
import { defaultCtx, ruleBasedMatch, w4Override } from '../js/core/workflows.js';
import { computeVerdict } from '../js/core/rules.js';

const T = '2026-12-12T10:00:00.000Z';
const job = {
  id: 'j1', jobId: 'j1', title: 'AI 产品实习生', company: '某公司', isIntern: true, city: '上海',
  source: 'user_paste', capturedAt: T,
  jdText: '岗位职责：\n1. 负责用户访谈与需求分析，输出需求文档；\n2. 参与 AI 助手设计。\n任职要求：\n1. 本科及以上在读，每周到岗 4 天，实习 3 个月以上；\n2. 熟悉 Figma 者优先。',
};
const target = { id: 't1', directionTitle: 'AI 产品经理（实习）', keywords: ['AI 产品'], preferences: { workTypes: ['实习'] }, active: true, createdAt: T, updatedAt: T };
const exp = { id: 'e1', title: '课程项目', actions: ['访谈 12 位同学，写了 6 页需求文档'], results: [], createdAt: T, updatedAt: T };
const caps = [
  { id: 'c1', name: '用户访谈', level: '熟练', status: 'confirmed', evidence: [{ experienceId: 'e1', quote: '访谈 12 位同学' }], evidenceText: '访谈 12 位同学', createdAt: T, updatedAt: T },
  { id: 'c2', name: '需求文档', level: '能上手', status: 'confirmed', evidence: [{ experienceId: 'e1', quote: '写了 6 页需求文档' }], evidenceText: '写了 6 页需求文档', createdAt: T, updatedAt: T },
];
async function freshRepo() {
  const repo = createMemoryRepo({ profile: [{ id: 'profile', name: '测试', preferences: {} }], experiences: [exp], capabilities: caps, targets: [target] });
  await repo.saveJob(job);
  return repo;
}

// 1) 规则初筛：字面命中 2 条（用户访谈 / 需求文档），其余还不知道 → 不得直接给「建议投」，降为「暂缓」
{
  const repo = await freshRepo();
  const m = await ruleBasedMatch(defaultCtx(repo, null), { jobId: 'j1' });
  assert.equal(m.engine, 'rules-keyword');
  assert.ok(m.items.some((i) => i.status === 'satisfied' && i.evidence[0].capabilityId === 'c1'));
  assert.equal(m.verdict.verdict, 'hold', '规则初筛不允许直接给建议投');
  assert.equal(m.verdict.reasons[0].code, 'RULE_NO_APPLY');
  assert.equal(m.originalVerdict.verdict, 'hold');
}
// 2) 规则初筛：工作类型不符（目标只要实习，岗位是社招）→ 仍可直接不建议
{
  const repo = await freshRepo();
  await repo.saveJob({ ...job, id: 'j2', jobId: 'j2', isIntern: false });
  const m = await ruleBasedMatch(defaultCtx(repo, null), { jobId: 'j2' });
  assert.equal(m.verdict.verdict, 'skip');
  assert.equal(m.verdict.reasons[0].code, 'WORKTYPE_MISMATCH');
}
// 3) 用户改判：把图灵那条改成「缺口」→ 结论变为不建议，且改判记录保留原结论
{
  const repo = await freshRepo();
  const m = await ruleBasedMatch(defaultCtx(repo, null), { jobId: 'j1' });
  const gapIdx = m.items.findIndex((i) => /Figma/.test(i.text));
  assert.ok(gapIdx >= 0);
  const m2 = await w4Override(defaultCtx(repo, null), { matchId: m.id, itemIndex: gapIdx, status: 'gap' });
  assert.equal(m2.verdict.verdict, 'skip');
  assert.equal(m2.items[gapIdx].manual, true);
  assert.ok(m2.overridden);
  // 把一条不知道改判为满足 → 记录「你自己改判」证据
  const unkIdx = m2.items.findIndex((i) => i.status === 'unknown');
  if (unkIdx >= 0) {
    const m3 = await w4Override(defaultCtx(repo, null), { matchId: m.id, itemIndex: unkIdx, status: 'satisfied', note: '我确实做过' });
    const ev = m3.items[unkIdx].evidence || [];
    assert.ok(ev.some((e) => e.capabilityId === '__manual__' && e.manual));
  }
}
// 4) 改判只影响当前岗位，不写回能力/经历
{
  const repo = await freshRepo();
  const m = await ruleBasedMatch(defaultCtx(repo, null), { jobId: 'j1' });
  await w4Override(defaultCtx(repo, null), { matchId: m.id, itemIndex: 0, status: 'gap' });
  const exps = await repo.listExperiences();
  const c = await repo.listCapabilities();
  assert.equal(exps.length, 1);
  assert.equal(c.length, 2);
  assert.ok(c.every((x) => x.status === 'confirmed'));
}
// 5) computeVerdict 与规则初筛的一致性：给 2 条满足 + 1 条不知道（非硬），直接调 computeVerdict 仍是 apply（纯函数不受规则初筛约束）
{
  const items = [
    { requirement: '用户访谈', text: '用户访谈', status: 'satisfied', evidence: [{ capabilityId: 'c1', quote: '用户访谈' }] },
    { requirement: '需求文档', text: '需求文档', status: 'satisfied', evidence: [{ capabilityId: 'c2', quote: '需求文档' }] },
    { requirement: 'Figma', text: '熟悉 Figma 者优先', status: 'unknown', unknownReason: '档案未提供' },
  ];
  assert.equal(computeVerdict({ items }, target, job).verdict, 'apply');
}
console.log('workflows.test.mjs ✓ 全部断言通过');
