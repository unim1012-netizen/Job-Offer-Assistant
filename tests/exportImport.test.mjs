// 导出 / 导入 / 迁移单测：node tests/exportImport.test.mjs
import assert from 'node:assert/strict';
import { buildExport, validateBundle, migrateBundle, importSummary, BundleError, emptyProfile, defaultSettings } from '../js/core/schema.js';
import { exportJsonText, parseImportText, buildExportMarkdown, EXPORT_JSON_NAME } from '../js/core/exportImport.js';

const sample = {
  settings: { ...defaultSettings(), onboarded: true, model: { baseUrl: 'https://example.com/v1', model: 'm', apiKey: 'sk-secret-123' } },
  profile: { ...emptyProfile(), name: '测试', preferences: { city: ['上海'], dailyMin: 200, workTypes: ['实习'] }, gaps: ['补评测'] },
  experiences: [{ id: 'exp_1', title: '课程项目', actions: ['访谈 12 位同学'], results: ['优秀'], createdAt: '2026-12-18T00:00:00Z', updatedAt: '2026-12-18T00:00:00Z' }],
  capabilities: [{ id: 'cap_1', name: '用户访谈', level: '熟练', source: '经历', status: 'confirmed', evidence: [{ experienceIndex: 0, quote: '访谈 12 位同学' }] }],
  directions: [{ id: 'dir_1', title: 'AI 产品实习', status: 'interested' }],
  targets: [{ id: 'tgt_1', directionTitle: 'AI 产品实习', keywords: ['AI 产品'], preferences: { city: ['上海'] }, active: true }],
  jobs: [
    { id: 'snap_1', jobId: 'snap_1', title: '快照岗位', source: 'snapshot_boss_2026-12-18' },
    { id: 'job_x', jobId: 'job_x', title: '我粘贴的岗位', source: 'user_paste', jdText: '…' },
  ],
  matches: [{ id: 'mat_1', jobId: 'job_x', items: [{ requirement: 'A', status: 'satisfied', evidence: [] }], verdict: { verdict: 'apply', reasons: [] } }],
  resumes: [{ id: 'res_1', jobId: 'job_x', title: 'v1', markdown: '# 简历' }],
  applications: [{ id: 'app_1', jobId: 'job_x', status: '已投递' }],
  interviews: [{ id: 'int_1', jobId: 'job_x', plan: { mustKnow: ['x'] } }],
  events: Array.from({ length: 600 }, (_, i) => ({ id: `evt_${i}`, type: 'x', at: `2026-12-18T00:00:${String(i % 60).padStart(2, '0')}Z` })),
};

// 1) 导出包：不包含 apiKey（原文里完全找不到），快照岗位不进去
{
  const bundle = buildExport(sample, { now: '2026-12-31T00:00:00.000Z' });
  const json = exportJsonText(bundle);
  assert.equal(bundle.kind, 'joa_export');
  assert.equal(bundle.schemaVersion, '1.0');
  assert.equal(json.includes('sk-secret-123'), false, '导出包里不应出现 API Key');
  assert.equal(bundle.data.settings.model.apiKey, undefined);
  assert.equal(bundle.data.settings.model.hasApiKey, true);
  assert.equal(bundle.data.jobs.length, 1);
  assert.equal(bundle.data.jobs[0].id, 'job_x');
  assert.equal(bundle.data.events.length, 500);
  assert.equal(bundle.counts.experiences, 1);
  assert.equal(EXPORT_JSON_NAME, 'joa_export_v1.json');
  assert.equal(validateBundle(JSON.parse(json)), true);
}

// 2) 非法输入报对错误码
{
  assert.throws(() => validateBundle(null), (e) => e instanceof BundleError && e.code === 'E_IMPORT_INVALID');
  assert.throws(() => validateBundle({ kind: 'other', app: 'job-offer-assistant', schemaVersion: '1.0', data: {} }), (e) => e.code === 'E_IMPORT_INVALID');
  assert.throws(() => validateBundle({ kind: 'joa_export', app: 'job-offer-assistant', schemaVersion: '9.0', data: {} }), (e) => e.code === 'E_IMPORT_VERSION');
  assert.throws(() => validateBundle({ kind: 'joa_export', app: 'job-offer-assistant', schemaVersion: '1.0', data: { experiences: 'x' } }), (e) => e.code === 'E_IMPORT_INVALID');
  assert.throws(() => parseImportText('{bad json'), (e) => e.code === 'E_IMPORT_INVALID');
}

// 3) 迁移：补默认字段、非法枚举归一、导入不带回 Key
{
  const bundle = buildExport(sample);
  bundle.data.capabilities[0].level = '天才';
  bundle.data.capabilities[0].status = '??';
  bundle.data.applications[0].status = '瞎写';
  bundle.data.matches[0].items[0].status = '满足';
  bundle.data.profile.preferences = { city: '上海' };
  bundle.data.experiences = []; // 缺经历数组字段 → 保持数组
  delete bundle.data.interviews;
  const out = migrateBundle(bundle);
  assert.equal(out.capabilities[0].level, '了解');
  assert.equal(out.capabilities[0].status, 'pending');
  assert.equal(out.applications[0].status, '建议投');
  assert.equal(out.matches[0].items[0].status, 'unknown');
  assert.equal(out.matches[0].items[0].unknownReason, '证据不足');
  assert.deepEqual(out.profile.preferences.city, '上海'); // 字段形状问题由页面兜底；迁移不崩
  assert.ok(Array.isArray(out.experiences));
  assert.ok(Array.isArray(out.interviews));
  assert.equal(out.settings.model.apiKey, '');
  assert.equal(out.settings.model.baseUrl, 'https://example.com/v1');
}

// 4) 导入摘要
{
  const s = importSummary(buildExport(sample));
  assert.match(s.text, /经历 1/);
  assert.match(s.text, /投递 1/);
}

// 5) Markdown 备份：包含关键小节、不包含 Key
{
  const md = buildExportMarkdown(buildExport(sample));
  for (const h of ['## 基本信息', '## 偏好与约束', '## 经历', '## 能力', '## 方向假设', '## 目标', '## 匹配记录', '## 简历版本', '## 投递计划', '## 面试准备与复盘', '## 待补清单与备注']) {
    assert.ok(md.includes(h), `缺小节 ${h}`);
  }
  assert.equal(md.includes('sk-secret-123'), false);
  assert.match(md, /用户访谈/);
  assert.match(md, /AI 产品实习/);
}

console.log('exportImport.test.mjs ✓ 全部断言通过');
