// 规则引擎（纯函数，无副作用）：三档建议、岗位筛选、匹配汇总、档案完整度
import { MATCH_STATUS, VERDICT, VERDICT_RULES, WORK_TYPES } from '../shared/constants.js';

const HARD_RE = /(必须|硬性|要求本科|本科及以上|硕士|研究生|博士|全日制|至少|年以上|每周\s*\d+\s*天|\d+\s*天\/周|可实习|实习期|全职|学历|专业要求|限\s*\d{4}\s*届)/;

/** 判断一条要求是否为硬性要求（LLM 未给出布尔值时按关键词保守判断） */
export function isHardRequirement(item) {
  if (typeof item?.isHard === 'boolean') return item.isHard;
  const text = `${item?.requirement || ''} ${item?.text || ''}`;
  return HARD_RE.test(text);
}

/** 岗位类型：实习 / 社招 / 未知 */
export function jobTypeOf(job) {
  if (!job) return null;
  if (job.isIntern === true) return '实习';
  if (job.isIntern === false) return '社招';
  return null;
}

/** 岗位排序用的薪资数值（日薪优先，其次月薪 K） */
export function salaryRank(job) {
  if (!job) return -1;
  if (typeof job.dailyMin === 'number') return job.dailyMin * 21;
  if (typeof job.monthlyMinK === 'number') return job.monthlyMinK * 1000;
  return -1;
}

/** 汇总四态计数与占比 */
export function summarizeMatch(match) {
  const items = Array.isArray(match?.items) ? match.items : [];
  const stats = { total: items.length, satisfied: 0, partial: 0, gap: 0, unknown: 0, hardGap: 0, unknownHard: 0, coreGap: 0, judged: 0, satPartRatio: 0 };
  for (const item of items) {
    const s = item.status;
    if (s in stats) stats[s] += 1;
    const hard = isHardRequirement(item);
    if (s === MATCH_STATUS.GAP && hard) stats.hardGap += 1;
    if (s === MATCH_STATUS.GAP && item.core !== false) stats.coreGap += 1;
    if (s === MATCH_STATUS.UNKNOWN && hard) stats.unknownHard += 1;
  }
  // 占比按“已经能判断的要求”算（满足+部分满足+缺口），不把「还不知道」当成不满足，
  // 否则档案填得少的人会被系统性地判成“不建议投”。
  stats.judged = stats.satisfied + stats.partial + stats.gap;
  stats.satPartRatio = stats.judged ? (stats.satisfied + stats.partial) / stats.judged : 0;
  return stats;
}

/**
 * 三档建议：apply / hold / skip
 * 工作类型不符 → skip；硬性缺口 → skip；核心要求缺口 → skip；
 * 硬性未知 > 1 → hold；已判断的要求里“满足+部分满足” < 60%（或全部还不知道）→ skip；其余 → apply
 */
export function computeVerdict(match, target, job) {
  const items = Array.isArray(match?.items) ? match.items : [];
  const reasons = [];
  const stats = summarizeMatch(match);

  if (!items.length) {
    return { verdict: VERDICT.HOLD, reasons: [{ code: 'NO_REQ', text: '这份 JD 没有可判断的要求，先补充岗位信息' }], stats };
  }

  // 规则 0：工作类型与目标不符（如目标只要实习，岗位是社招）
  const workTypes = Array.isArray(target?.preferences?.workTypes) ? target.preferences.workTypes : [];
  const jt = jobTypeOf(job);
  if (workTypes.length && jt && !workTypes.includes(jt)) {
    reasons.push({ code: 'WORKTYPE_MISMATCH', text: `岗位类型是「${jt}」，不在你设定的工作类型（${workTypes.join('、')}）里` });
    return { verdict: VERDICT.SKIP, reasons, stats };
  }

  const nameList = (arr, n = 2) => arr.slice(0, n).map((it) => `「${shortName(it)}」`).join('、') + (arr.length > n ? ` 等 ${arr.length} 条` : '');
  const hardGapItems = items.filter((it) => it.status === MATCH_STATUS.GAP && isHardRequirement(it));
  const coreGapItems = items.filter((it) => it.status === MATCH_STATUS.GAP && it.core !== false && !isHardRequirement(it));
  const unknownHardItems = items.filter((it) => it.status === MATCH_STATUS.UNKNOWN && isHardRequirement(it));

  if (hardGapItems.length) {
    reasons.push({ code: 'HARD_GAP', text: `有 ${hardGapItems.length} 条硬性要求目前是缺口：${nameList(hardGapItems)}`, items: hardGapItems });
  }
  if (coreGapItems.length) {
    reasons.push({ code: 'CORE_GAP', text: `有 ${coreGapItems.length} 条核心要求目前是缺口：${nameList(coreGapItems)}`, items: coreGapItems });
  }
  if (hardGapItems.length || coreGapItems.length) {
    return { verdict: VERDICT.SKIP, reasons, stats };
  }

  if (unknownHardItems.length > VERDICT_RULES.UNKNOWN_HARD_MAX) {
    reasons.push({ code: 'UNKNOWN_HARD', text: `还有 ${unknownHardItems.length} 条硬性要求「还不知道」：${nameList(unknownHardItems)}——先补齐档案或用「改判」确认，别急着下结论`, items: unknownHardItems });
    return { verdict: VERDICT.HOLD, reasons, stats };
  }

  const pct = Math.round(stats.satPartRatio * 100);
  const minPct = Math.round(VERDICT_RULES.SAT_PART_MIN * 100);

  if (stats.judged === 0) {
    reasons.push({ code: 'ALL_UNKNOWN', text: `这 ${stats.total} 条要求目前都「还不知道」，还没法判断——先补齐档案或用「改判」确认` });
    return { verdict: VERDICT.HOLD, reasons, stats };
  }

  if (stats.satPartRatio < VERDICT_RULES.SAT_PART_MIN) {
    reasons.push({ code: 'LOW_RATIO', text: `在已经能判断的 ${stats.judged} 条要求里，满足 + 部分满足只占 ${pct}%，低于 ${minPct}% 的投递参考线（另有 ${stats.unknown} 条还不知道）` });
    return { verdict: VERDICT.SKIP, reasons, stats };
  }

  reasons.push({ code: 'OK', text: `没有硬性缺口；在已经能判断的 ${stats.judged} 条要求里，满足 ${stats.satisfied} 条、部分满足 ${stats.partial} 条，占 ${pct}%` });
  if (stats.unknown) reasons.push({ code: 'INFO_UNKNOWN', text: `还有 ${stats.unknown} 条「还不知道」，投递前可先补一句更稳` });
  return { verdict: VERDICT.APPLY, reasons, stats };
}

/** 从要求条目里取一个短名字用于原因文案 */
export function shortName(item) {
  const t = String(item.requirement || item.text || '未命名要求').replace(/\s+/g, ' ').trim();
  return t.length > 16 ? `${t.slice(0, 16)}…` : t;
}

/** 按规则引擎重算每条匹配的建议，并按「建议 → 得分 → 薪资」排序 */
export function rankMatches(entries) {
  const order = { apply: 0, hold: 1, skip: 2 };
  return [...entries].sort((a, b) => {
    const d = (order[a.verdict?.verdict ?? a.verdict] ?? 9) - (order[b.verdict?.verdict ?? b.verdict] ?? 9);
    if (d) return d;
    const s = (b.score ?? 0) - (a.score ?? 0);
    if (s) return s;
    return salaryRank(b.job) - salaryRank(a.job);
  });
}

/** 岗位筛选（纯前端） */
export function filterJobs(jobs, f = {}) {
  const q = String(f.q || '').trim().toLowerCase();
  const city = String(f.city || '').trim();
  const dailyMin = f.dailyMin === '' || f.dailyMin == null ? null : Number(f.dailyMin);
  const out = [];
  const rel = new Map();
  for (const job of jobs || []) {
    if (city && !String(job.city || '').includes(city)) continue;
    if (q) {
      const title = String(job.title || '').toLowerCase();
      const company = String(job.company || '').toLowerCase();
      const summary = String(job.jdSummary || '').toLowerCase();
      const text = String(job.jdText || '').toLowerCase();
      // 相关度：标题 > 公司 > 摘要 > JD 正文（正文命中放最后，避免“JD 里提过一句”的岗位排在前面）
      let score = -1;
      if (title.includes(q)) score = 3;
      else if (company.includes(q)) score = 2;
      else if (summary.includes(q)) score = 1;
      else if (text.includes(q)) score = 0;
      if (score < 0) continue;
      rel.set(job, score);
    }
    if (f.onlyIntern && job.isIntern !== true) continue;
    if (f.direction && job.direction !== f.direction) continue;
    if (dailyMin != null && !Number.isNaN(dailyMin)) {
      if (typeof job.dailyMin !== 'number' || job.dailyMin < dailyMin) continue;
    }
    out.push(job);
  }
  if (f.sort === 'salary') out.sort((a, b) => salaryRank(b) - salaryRank(a));
  else if (q) out.sort((a, b) => (rel.get(b) || 0) - (rel.get(a) || 0));
  return out;
}

/** 档案完整度（首页与档案页共用） */
export function profileCompleteness(profile, experiences, capabilities, extras = {}) {
  const hasBasic = !!(profile?.name || profile?.school || profile?.major || profile?.graduationYear);
  const hasPrefs = !!(profile?.preferences?.city?.length || profile?.preferences?.roleKeywords?.length);
  const expCount = (experiences || []).length;
  const capConfirmed = (capabilities || []).filter((c) => c.status === 'confirmed').length;
  const pending = (capabilities || []).filter((c) => c.status === 'pending').length;
  const hasTarget = !!extras.target;
  const steps = [
    { key: 'basic', label: '基本信息', done: hasBasic, weight: 10 },
    { key: 'prefs', label: '偏好与约束', done: hasPrefs, weight: 15 },
    { key: 'exp', label: '至少一段经历', done: expCount > 0, weight: 25 },
    { key: 'cap', label: '至少一条已确认能力', done: capConfirmed > 0, weight: 20 },
    { key: 'target', label: '一个方向与目标', done: hasTarget, weight: 15 },
    { key: 'pending', label: '没有待确认的能力卡', done: pending === 0 && capConfirmed > 0 ? true : pending === 0 && expCount > 0, weight: 15 },
  ];
  const score = steps.reduce((n, s) => n + (s.done ? s.weight : 0), 0);
  return { score, steps };
}

/** 从一段文本里粗略估计技能关键词（无 Key 时用于提示“可以补充哪些能力”） */
export function keywordHints(text) {
  const DICT = ['用户研究', '需求分析', '竞品分析', '原型设计', 'Figma', 'Axure', 'PRD', 'SQL', 'Python', '数据分析', 'A/B 测试', 'Prompt', 'Agent', 'LLM', '知识库', 'RAG', 'Evaluation', '评测', '项目管理', '跨团队', '运营', '内容', '写作', '英语', '文献', '统计', 'Excel', 'Notion', 'Coze', 'Dify', 'Coze'];
  const hits = [];
  const t = String(text || '');
  for (const k of DICT) if (t.toLowerCase().includes(k.toLowerCase()) && !hits.includes(k)) hits.push(k);
  return hits.slice(0, 8);
}

/** 判断岗位是否满足目标偏好中的硬条件（用于岗位卡片上的小标签） */
export function jobsMatchingTarget(jobs, target) {
  if (!target) return jobs || [];
  const p = target.preferences || {};
  return filterJobs(jobs, {
    q: (target.keywords || [])[0] || '',
    city: (p.city || [])[0] || '',
    dailyMin: p.dailyMin || null,
    onlyIntern: Array.isArray(p.workTypes) && p.workTypes.length === 1 && p.workTypes[0] === '实习',
  });
}

export { WORK_TYPES };
