// LLM 输出校验器：模型说什么都先过这里，不合格就抛 ValidationError（不静默放行）
import {
  MATCH_STATUS, STATUS_LABEL, UNKNOWN_REASONS, DEFAULT_UNKNOWN_REASON,
  CAP_LEVELS, WORK_TYPES,
} from '../shared/constants.js';
import { isHardRequirement } from './rules.js';

export class ValidationError extends Error {
  constructor(message, code = 'E_SCHEMA') {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
  }
}

const str = (v, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strArr = (v, maxItems = 8, maxLen = 200) => (Array.isArray(v) ? v.map((x) => str(typeof x === 'object' && x ? (x.text || x.q || x.name || JSON.stringify(x)) : x, maxLen)).filter(Boolean).slice(0, maxItems) : []);
const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/* ---------------- W1 文件整合（先去重再抽取） ---------------- */
export function validateW1Consolidate(raw) {
  const o = obj(raw);
  const mergedText = str(o.mergedText || o.text || o.merged, 500000);
  if (!mergedText) throw new ValidationError('模型没有返回整合后的材料，请再试一次。');
  const removed = strArr(o.removed, 30, 200);
  const notes = str(o.notes, 400);
  return { mergedText, removed, notes };
}

/* ---------------- W1 建档抽取 ---------------- */
export function validateW1Extract(raw, {
  max = 20, mode = 'experiences',
  maxActions = 8, maxResults = 6, maxSkills = 16,
  actionLen = 300, resultLen = 300,
} = {}) {
  const o = obj(raw);
  const list = Array.isArray(o.experiences) ? o.experiences : [];
  const experiences = [];
  for (const e of list) {
    const x = obj(e);
    const title = str(x.title || x.role || x.org || x.name, 80);
    const org = str(x.org || x.company || x.school, 80);
    if (!title && !org) continue;
    const actions = strArr(x.actions || x.did, maxActions, actionLen);
    const results = strArr(x.results || x.outcome, maxResults, resultLen);
    if (!actions.length) continue;
    experiences.push({
      title: title || org,
      org,
      role: str(x.role, 40),
      start: str(x.start || x.period, 40),
      end: str(x.end, 40),
      actions,
      results,
      rawText: str(x.rawText || x.quote, 400),
    });
    if (experiences.length >= max) break;
  }
  const skills = strArr(o.skills, maxSkills, 40);
  // 简历模式额外提取：基本信息与求职意向关键词
  const profile = {};
  if (mode === 'resume') {
    const p = obj(o.profile);
    const limits = { name: 40, school: 80, major: 40, graduationYear: 10, grade: 20 };
    for (const k of Object.keys(limits)) {
      let v = str(p[k], limits[k]);
      if (k === 'graduationYear') { const m = v.match(/\d{4}/); v = m ? m[0] : ''; }
      if (v) profile[k] = v;
    }
  }
  const roleKeywords = mode === 'resume'
    ? strArr(o.roleKeywords, 3, 20).map((s) => s.replace(/^#+/, '').trim()).filter(Boolean)
    : [];
  const hasProfile = Object.keys(profile).length > 0 || roleKeywords.length > 0;
  if (!experiences.length && !skills.length && !hasProfile) {
    throw new ValidationError(mode === 'resume'
      ? '没有从这份简历里识别到可入档的经历或基本信息，换一份文件或粘贴文字再试一次。'
      : '没有从这段话里识别到可入档的经历或能力线索，换个说法再试一次。');
  }
  return { experiences, skills, notes: str(o.notes, 200), profile, roleKeywords };
}

/* ---------------- W2 能力推断 ---------------- */
export function validateW2Capabilities(raw, { maxCapabilities = 10, experienceCount = Infinity } = {}) {
  const o = obj(raw);
  const list = Array.isArray(o.capabilities) ? o.capabilities : [];
  const seen = new Set();
  const capabilities = [];
  for (const c of list) {
    const x = obj(c);
    const name = str(x.name, 40);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const evidence = [];
    for (const ev of Array.isArray(x.evidence) ? x.evidence : []) {
      const y = obj(ev);
      const idx = Number.isInteger(y.experienceIndex) ? y.experienceIndex : parseInt(y.experienceIndex, 10);
      const quote = str(y.quote, 260);
      if (!Number.isInteger(idx) || idx < 0 || idx >= experienceCount || !quote) continue;
      if (evidence.some((z) => z.experienceIndex === idx && z.quote === quote)) continue;
      evidence.push({ experienceIndex: idx, quote });
      if (evidence.length >= 3) break;
    }
    const level = CAP_LEVELS.includes(x.level) ? x.level : '了解';
    capabilities.push({
      name,
      level,
      evidence,
      source: evidence.length ? '经历' : '自述',
      reason: str(x.reason, 200),
    });
    if (capabilities.length >= maxCapabilities) break;
  }
  if (!capabilities.length) throw new ValidationError('模型没有给出可用的能力条目，请补充一段更具体的经历后再试。');
  return { capabilities };
}

/* ---------------- W3 方向假设 ---------------- */
export function validateW3Directions(raw, { max = 3 } = {}) {
  const o = obj(raw);
  const list = Array.isArray(o.directions) ? o.directions : [];
  const directions = [];
  for (const d of list) {
    const x = obj(d);
    const title = str(x.title, 50);
    if (!title) continue;
    const basis = strArr(x.basis || x.why, 3, 180);
    const fit = str(x.fit, 200) || basis[0] || '';
    const kw = strArr(x.keywords, 4, 20).map((s) => s.replace(/^#/, ''));
    directions.push({
      title,
      fit,
      basis: basis.length ? basis : (fit ? [fit] : []),
      uncertainty: str(x.uncertainty, 200),
      nextStep: str(x.nextStep, 200),
      keywords: kw.length ? kw : [title],
    });
    if (directions.length >= max) break;
  }
  if (!directions.length) throw new ValidationError('模型没有给出可用的方向建议，请先补充偏好或经历后再试。');
  return { directions };
}

/* ---------------- W4 匹配 ---------------- */
export function validateW4Match(raw, { capabilityIds = null } = {}) {
  const o = obj(raw);
  const list = Array.isArray(o.items) ? o.items : [];
  const items = [];
  for (const it of list) {
    const x = obj(it);
    const requirement = str(x.requirement || x.text || x.name, 120);
    if (!requirement) continue;
    let status = Object.values(MATCH_STATUS).includes(x.status) ? x.status : MATCH_STATUS.UNKNOWN;
    let unknownReason = UNKNOWN_REASONS.includes(x.unknownReason) ? x.unknownReason : (status === MATCH_STATUS.UNKNOWN ? DEFAULT_UNKNOWN_REASON : undefined);
    let reason = str(x.reason || x.explain, 300);

    const evidence = [];
    for (const ev of Array.isArray(x.evidence) ? x.evidence : []) {
      const y = obj(ev);
      const capabilityId = str(y.capabilityId || y.id, 60);
      const quote = str(y.quote, 300);
      if (!capabilityId || !quote) continue;
      if (capabilityIds && !capabilityIds.includes(capabilityId)) continue; // 只认档案里真实存在的能力 id
      if (evidence.some((z) => z.capabilityId === capabilityId && z.quote === quote)) continue;
      evidence.push({ capabilityId, quote });
      if (evidence.length >= 3) break;
    }

    // 硬规则 1：满足 / 部分满足 必须带有效证据，否则降级为「还不知道 · 证据不足」
    if (status !== MATCH_STATUS.UNKNOWN && status !== MATCH_STATUS.GAP && !evidence.length) {
      status = MATCH_STATUS.UNKNOWN;
      unknownReason = DEFAULT_UNKNOWN_REASON;
      reason = `规则降级：模型没有引用你档案里的有效证据${reason ? `（模型原话：${reason}）` : ''}`;
    }
    if (status === MATCH_STATUS.UNKNOWN) {
      if (!unknownReason) unknownReason = DEFAULT_UNKNOWN_REASON;
      if (unknownReason === '档案未提供' && evidence.length) unknownReason = DEFAULT_UNKNOWN_REASON;
      if (unknownReason === 'JD 未写明') reason = reason || '这份 JD 没有提到这项要求';
    } else {
      unknownReason = undefined;
    }
    if (status === MATCH_STATUS.GAP && !reason) reason = '在档案里没有找到对应经历';

    const isHard = typeof x.isHard === 'boolean' ? x.isHard : isHardRequirement({ requirement, text: str(x.text, 120) });
    const core = x.core !== false;
    items.push({ requirement, text: str(x.text, 120), status, reason, isHard, core, evidence, ...(unknownReason ? { unknownReason } : {}) });
    if (items.length >= 12) break;
  }
  if (!items.length) throw new ValidationError('模型没有拆出任何岗位要求，请检查 JD 是否完整后重试。');
  return { items, summary: str(o.summary, 300) };
}

/* ---------------- W5 简历 ---------------- */
export function validateW5Resume(raw) {
  const o = typeof raw === 'string' ? { markdown: raw } : obj(raw);
  let markdown = typeof o.markdown === 'string' ? o.markdown.trim() : '';
  if (markdown.length < 120) throw new ValidationError('模型给出的简历太短，不像一份完整草稿，请重试一次。');
  if (markdown.length > 16000) markdown = markdown.slice(0, 16000);
  return { markdown };
}

/* ---------------- W6 面试准备包 ---------------- */
export function validateW6Prep(raw) {
  const o = obj(raw);
  const p = obj(o.plan || o);
  const qs = (Array.isArray(p.questions) ? p.questions : []).map((q) => {
    const x = obj(q);
    return { q: str(x.q || x.question, 300), why: str(x.why, 300), hint: str(x.hint, 400) };
  }).filter((q) => q.q).slice(0, 8);
  const plan = {
    mustKnow: strArr(p.mustKnow, 6, 220),
    gaps: strArr(p.gaps, 6, 220),
    questions: qs,
    checklist: strArr(p.checklist, 8, 160),
    facts: strArr(p.facts, 5, 200),
  };
  if (!plan.mustKnow.length && !plan.questions.length && !plan.checklist.length) {
    throw new ValidationError('模型没有生成可用的准备清单，请重试一次。');
  }
  return { plan };
}

/* ---------------- W7 复盘总结 ---------------- */
export const PREF_KEYS = ['city', 'dailyMin', 'workTypes', 'daysPerWeek', 'durationMonths', 'roleKeywords', 'excludeKeywords', 'remoteOk'];
export function validateW7Review(raw) {
  const o = obj(raw);
  const summary = str(o.summary, 600);
  const suggestions = [];
  const allowed = new Set(['new_gap', 'update_preference', 'note']);
  for (const s of Array.isArray(o.suggestions) ? o.suggestions : []) {
    const x = obj(s);
    const type = allowed.has(x.type) ? x.type : 'note';
    const text = str(x.text, 200);
    if (!text) continue;
    const item = { type, text, detail: str(x.detail, 300) };
    if (type === 'update_preference') {
      const key = str(x.key, 40);
      if (!PREF_KEYS.includes(key)) continue;
      const v = normalizePrefValue(key, x.value ?? x.to);
      if (v === undefined) continue;
      item.key = key;
      item.value = v;
      if (JSON.stringify(v) === JSON.stringify(x.current)) continue;
    }
    suggestions.push(item);
    if (suggestions.length >= 4) break;
  }
  return { summary, suggestions };
}

export function normalizePrefValue(key, value) {
  if (key === 'city' || key === 'roleKeywords' || key === 'excludeKeywords') {
    const arr = Array.isArray(value) ? value.map((x) => str(x, 30)).filter(Boolean) : str(value, 120).split(/[,，、;；]/).map((x) => x.trim()).filter(Boolean);
    return arr.length ? arr.slice(0, 8) : undefined;
  }
  if (key === 'workTypes') {
    const arr = (Array.isArray(value) ? value : [value]).filter((x) => WORK_TYPES.includes(x));
    return arr.length ? arr : undefined;
  }
  if (key === 'dailyMin' || key === 'daysPerWeek' || key === 'durationMonths') {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
  }
  if (key === 'remoteOk') return typeof value === 'boolean' ? value : undefined;
  return undefined;
}

/* ---------------- 快照数据集 ---------------- */
export function validateSnapshot(raw) {
  const o = obj(raw);
  const jobs = (Array.isArray(o.jobs) ? o.jobs : []).map((j) => obj(j)).filter((j) => str(j.jobId) && str(j.title, 120));
  if (!jobs.length) throw new ValidationError('快照数据集为空或格式不正确。', 'E_SCHEMA');
  return { datasetId: str(o.datasetId, 60) || 'snapshot', capturedAt: str(o.capturedAt, 20), jobs };
}

export { STATUS_LABEL };
