// 导出 / 导入的纯函数部分（JSON、Markdown、文件名）
import { BundleError } from './schema.js';
import { STATUS_LABEL, VERDICT_LABEL, APPLICATION_STATUS } from '../shared/constants.js';

export const EXPORT_JSON_NAME = 'joa_export_v1.json';

export function exportJsonText(bundle) {
  return JSON.stringify(bundle, null, 2);
}

export function exportMarkdownName(bundle, dateStr) {
  return `求职助手_数据导出_${dateStr}.md`;
}

export function parseImportText(text) {
  let obj;
  try { obj = JSON.parse(String(text || '')); } catch { throw new BundleError('这个文件不是合法的 JSON。', 'E_IMPORT_INVALID'); }
  return obj;
}

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ');
const arr = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);

/** 人类可读的数据备份（Markdown），用于通读、存档、给朋友看 */
export function buildExportMarkdown(bundle) {
  const d = bundle?.data || {};
  const p = d.profile || {};
  const prefs = p.preferences || {};
  const L = [];
  L.push(`# 求职助手 · 数据导出（${esc(bundle.exportedAt || '')}）`);
  L.push('');
  L.push(`- 导出包版本：${bundle.schemaVersion} · 应用版本：${bundle.appVersion}`);
  L.push('- 说明：本文件不包含你的模型 API Key，包含你的档案、岗位、匹配、简历、投递和面试记录。');
  L.push('');
  L.push('## 基本信息');
  L.push(`- 姓名：${esc(p.name || '（未填）')}`);
  L.push(`- 学校 / 专业：${esc(p.school || '（未填）')} ${esc(p.major || '')}`);
  L.push(`- 毕业年份 / 年级：${esc(p.graduationYear || '（未填）')} ${esc(p.grade || '')}`);
  L.push('');
  L.push('## 偏好与约束');
  L.push(`- 城市：${arr(prefs.city).join('、') || '（未填）'}；日薪下限：${prefs.dailyMin ?? '（未填）'}；工作类型：${arr(prefs.workTypes).join('、') || '（未填）'}`);
  L.push(`- 每周可实习天数：${prefs.daysPerWeek ?? '（未填）'}；可实习月数：${prefs.durationMonths ?? '（未填）'}；远程：${prefs.remoteOk ? '可接受' : '不要求'}`);
  L.push(`- 想找的方向关键词：${arr(prefs.roleKeywords).join('、') || '（未填）'}；排除关键词：${arr(prefs.excludeKeywords).join('、') || '（无）'}`);
  L.push('');
  L.push(`## 经历（${(d.experiences || []).length}）`);
  (d.experiences || []).forEach((e, i) => {
    L.push(`### ${i + 1}. ${esc(e.title)}${e.org ? ` @ ${esc(e.org)}` : ''}`);
    L.push(`- 时间：${esc(e.start || '?')}–${esc(e.end || '?')}${e.role ? ` · 角色：${esc(e.role)}` : ''}`);
    for (const a of e.actions || []) L.push(`- 做了什么：${esc(a)}`);
    for (const r of e.results || []) L.push(`- 结果：${esc(r)}`);
    if (e.rawText) L.push(`- 原话：${esc(e.rawText)}`);
    L.push('');
  });
  L.push(`## 能力（${(d.capabilities || []).length}）`);
  L.push('| 能力 | 级别 | 来源 | 状态 | 证据 |');
  L.push('|---|---|---|---|---|');
  (d.capabilities || []).forEach((c) => {
    L.push(`| ${esc(c.name)} | ${esc(c.level)} | ${esc(c.source)} | ${c.status === 'confirmed' ? '已确认' : '待确认'} | ${esc(c.evidenceText || '自述，无经历证据')} |`);
  });
  L.push('');
  L.push(`## 方向假设（${(d.directions || []).length}）`);
  (d.directions || []).forEach((x) => {
    const st = { proposed: '待选择', interested: '想了解', dismissed: '不考虑' }[x.status] || x.status;
    L.push(`- [${st}] **${esc(x.title)}**：${esc(x.fit)}（不确定：${esc(x.uncertainty || '—')}；下一步：${esc(x.nextStep || '—')}）`);
  });
  L.push('');
  L.push(`## 目标（${(d.targets || []).length}）`);
  (d.targets || []).forEach((t) => {
    L.push(`- ${t.active ? '【当前】' : ''}${esc(t.directionTitle)} · 关键词：${arr(t.keywords).join('、')}`);
  });
  L.push('');
  L.push(`## 匹配记录（${(d.matches || []).length}）`);
  const jobTitle = Object.fromEntries((d.jobs || []).map((j) => [j.id, `${j.company || ''} · ${j.title || ''}`]));
  (d.matches || []).forEach((m) => {
    const v = m.verdict?.verdict || 'hold';
    const st = m.verdict?.stats || {};
    L.push(`- ${esc(jobTitle[m.jobId] || m.jobId)}：${VERDICT_LABEL[v]}（满足 ${st.satisfied ?? '?'} / 部分 ${st.partial ?? '?'} / 缺口 ${st.gap ?? '?'} / 还不知道 ${st.unknown ?? '?'}）${m.overridden ? '（含你的改判）' : ''}`);
  });
  L.push('');
  L.push(`## 简历版本（${(d.resumes || []).length}）`);
  (d.resumes || []).forEach((r) => { L.push(`### ${esc(r.title)}（${esc(r.createdAt || '')} · ${esc(r.model || '未知模型')}）`); L.push(''); L.push(r.markdown || ''); L.push(''); });
  L.push(`## 投递计划（${(d.applications || []).length}）`);
  L.push('| 岗位 | 公司 | 状态 | 更新时间 |');
  L.push('|---|---|---|---|');
  (d.applications || []).forEach((a) => { L.push(`| ${esc(a.jobTitle || '')} | ${esc(a.company || '')} | ${esc(APPLICATION_STATUS.includes(a.status) ? a.status : a.status || '')} | ${esc(a.updatedAt || '')} |`); });
  L.push('');
  L.push(`## 面试准备与复盘（${(d.interviews || []).length}）`);
  (d.interviews || []).forEach((it) => {
    L.push(`### ${esc(it.company || '')} · ${esc(it.jobTitle || '')}`);
    const plan = it.plan || {};
    arr(plan.mustKnow).forEach((x) => L.push(`- 重点：${esc(x)}`));
    arr(plan.questions).forEach((q) => L.push(`- 可能被问：${esc(q.q)}（怎么答：${esc(q.hint)}）`));
    arr(plan.gaps).forEach((x) => L.push(`- 可能被追问：${esc(x)}`));
    if (it.summary) L.push(`- 复盘总结：${esc(it.summary)}`);
    arr(it.suggestions).forEach((s) => L.push(`- 复盘建议[${s.status === 'applied' ? '已采纳' : s.status === 'ignored' ? '已忽略' : '待定'}]：${esc(s.text)}`));
    L.push('');
  });
  L.push('## 待补清单与备注');
  arr(p.gaps).forEach((g) => L.push(`- 待补：${esc(g)}`));
  if (p.notes) L.push(`- 备注：${esc(p.notes)}`);
  L.push('');
  L.push(`## 记录（最近 ${(d.events || []).length} 条事件）`);
  (d.events || []).slice(-40).forEach((e) => L.push(`- ${esc(e.at || '')} · ${esc(e.type)}`));
  L.push('');
  return L.join('\n');
}

export { STATUS_LABEL };
