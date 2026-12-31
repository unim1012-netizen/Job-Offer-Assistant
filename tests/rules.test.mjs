// 规则引擎单测：node tests/rules.test.mjs
import assert from 'node:assert/strict';
import { computeVerdict, summarizeMatch, isHardRequirement, jobTypeOf, filterJobs, salaryRank, rankMatches, profileCompleteness } from '../js/core/rules.js';
import { VERDICT_RULES, MATCH_STATUS } from '../js/shared/constants.js';

const item = (requirement, status, extra = {}) => ({ requirement, status, reason: 'r', evidence: [], isHard: false, core: true, ...extra });
const target = (workTypes = ['实习']) => ({ directionTitle: 'AI 产品', keywords: ['AI 产品'], preferences: { workTypes } });
const internJob = { isIntern: true };
const fullJob = { isIntern: false };

// 1) 硬性缺口 → 不建议
{
  const v = computeVerdict({ items: [item('本科及以上', 'satisfied', { isHard: true }), item('必须掌握 SQL', 'gap', { isHard: true })] }, target(), internJob).verdict;
  assert.equal(v, 'skip');
}
// 2) 核心缺口（非硬性）→ 不建议
{
  const v = computeVerdict({ items: [item('用户访谈', 'satisfied'), item('需求文档', 'gap', { core: true })] }, target(), internJob).verdict;
  assert.equal(v, 'skip');
}
// 3) 占比不足 60% → 不建议；加分项缺口不直接否决
{
  const items = [item('A', 'satisfied'), item('B', 'partial'), item('C', 'unknown', { unknownReason: '证据不足' }), item('D', 'gap', { core: false }), item('E', 'gap', { core: false })];
  const r = computeVerdict({ items }, target(), internJob);
  assert.equal(r.verdict, 'skip');
  assert.ok(r.reasons.some((x) => x.code === 'LOW_RATIO'));
  assert.ok(r.stats.satPartRatio < VERDICT_RULES.SAT_PART_MIN + 1e-9);
}
// 4) 硬性未知 > 1 → 暂缓；=1 且占比够 → 建议投
{
  const two = computeVerdict({ items: [item('硬一', 'unknown', { isHard: true, unknownReason: '档案未提供' }), item('硬二', 'unknown', { isHard: true, unknownReason: '档案未提供' }), item('A', 'satisfied'), item('B', 'satisfied')] }, target(), internJob);
  assert.equal(two.verdict, 'hold');
  assert.equal(two.stats.unknownHard, 2);
  const one = computeVerdict({ items: [item('硬一', 'unknown', { isHard: true, unknownReason: '档案未提供' }), item('A', 'satisfied'), item('B', 'satisfied')] }, target(), internJob);
  assert.equal(one.verdict, 'apply');
}
// 5) 工作类型不符 → 不建议
{
  const r = computeVerdict({ items: [item('A', 'satisfied'), item('B', 'satisfied')] }, target(['实习']), fullJob);
  assert.equal(r.verdict, 'skip');
  assert.equal(r.reasons[0].code, 'WORKTYPE_MISMATCH');
}
// 6) 空要求 → 暂缓；全部“还不知道” → 暂缓（不能因为档案填得少就判“不建议”）
{
  assert.equal(computeVerdict({ items: [] }, target(), internJob).verdict, 'hold');
  const allUnknown = computeVerdict({ items: [item('A', 'unknown', { unknownReason: '证据不足' }), item('B', 'unknown', { unknownReason: 'JD 未写明' })] }, target(), internJob);
  assert.equal(allUnknown.verdict, 'hold');
  assert.equal(allUnknown.reasons[0].code, 'ALL_UNKNOWN');
}
// 7) 阈值边界：刚好 60% → 建议投
{
  const r = computeVerdict({ items: [item('A', 'satisfied'), item('B', 'partial'), item('C', 'partial'), item('D', 'gap', { core: false }), item('E', 'gap', { core: false })] }, target(), internJob);
  assert.equal(r.stats.satPartRatio, 0.6);
  assert.equal(r.verdict, 'apply');
}
// 8) 硬性判断：LLM 布尔优先，否则关键词
{
  assert.equal(isHardRequirement({ requirement: '本科及以上', isHard: false }), false);
  assert.equal(isHardRequirement({ requirement: '本科及以上学历' }), true);
  assert.equal(isHardRequirement({ requirement: '每周 4 天' }), true);
  assert.equal(isHardRequirement({ requirement: '会 Figma 加分' }), false);
}
// 9) 岗位类型与薪资排序
{
  assert.equal(jobTypeOf(internJob), '实习');
  assert.equal(jobTypeOf(fullJob), '社招');
  assert.equal(jobTypeOf({}), null);
  assert.equal(salaryRank({ dailyMin: 250 }), 5250); // 日薪按 21 天折算成月
  assert.ok(salaryRank({ dailyMin: 450 }) > salaryRank({ monthlyMinK: 8 }));
  assert.equal(salaryRank({ monthlyMinK: 15 }), 15000);
}
// 10) 筛选：关键词 / 城市 / 日薪 / 只看实习
{
  const jobs = [
    { id: '1', title: 'AI 产品实习生', company: 'A', city: '上海', dailyMin: 220, isIntern: true, jdSummary: '对话助手' },
    { id: '2', title: '数据产品实习生', company: 'B', city: '上海', dailyMin: 180, isIntern: true, jdSummary: 'SQL' },
    { id: '3', title: 'AI 产品经理', company: 'C', city: '北京', dailyMin: null, monthlyMinK: 20, isIntern: false, jdSummary: 'Agent' },
  ];
  assert.equal(filterJobs(jobs, { q: 'ai', city: '上海', onlyIntern: true }).length, 1);
  assert.equal(filterJobs(jobs, { dailyMin: 200 }).length, 1);
  assert.equal(filterJobs(jobs, { city: '北京' }).length, 1);
  assert.equal(filterJobs(jobs, { sort: 'salary' })[0].id, '3'); // 20K/月 折算后高于 220 元/天
}
// 11) 汇总与排序
{
  const m = { items: [item('A', 'satisfied'), item('B', 'partial'), item('C', 'unknown'), item('D', 'gap', { core: false, evidence: [] })] };
  const s = summarizeMatch(m);
  assert.deepEqual([s.total, s.satisfied, s.partial, s.unknown, s.gap], [4, 1, 1, 1, 1]);
  const ranked = rankMatches([
    { verdict: { verdict: 'skip' }, score: 1 },
    { verdict: { verdict: 'apply' }, score: 1 },
    { verdict: { verdict: 'hold' }, score: 1 },
  ]);
  assert.deepEqual(ranked.map((x) => x.verdict.verdict), ['apply', 'hold', 'skip']);
}
// 12) 完整度
{
  const c = profileCompleteness({ name: 'x', preferences: { city: ['上海'] } }, [{ id: 1 }], [{ status: 'pending' }, { status: 'confirmed' }], {});
  assert.equal(c.score, 10 + 15 + 25 + 20);
  assert.equal(profileCompleteness({}, [], [], {}).score, 0);
}
console.log('rules.test.mjs ✓ 12 组断言通过');
