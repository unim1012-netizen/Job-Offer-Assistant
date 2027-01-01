// W1–W7 工作流（编排 LLM + 校验器 + 规则引擎 + 仓库），不碰 DOM
import * as prompts from '../llm/prompts.js';
import { AppError } from '../llm/errors.js';
import * as V from './validators.js';
import { computeVerdict, summarizeMatch, isHardRequirement } from './rules.js';
import { nid, nowIso, uniq } from '../shared/util.js';
import { mergeDocsText, mergeDuplicateExperiences, restoreMissingNumericLines, dedupeDocumentText } from '../shared/fileText.js';
import {
  MATCH_STATUS, UNKNOWN_REASONS, DEFAULT_UNKNOWN_REASON, APPLICATION_STATUS, VERDICT,
  CAP_LEVELS, SNAPSHOT_SOURCE, SNAPSHOT_LABEL, SCHEMA_VERSION, VERDICT_RULES,
} from '../shared/constants.js';

export function defaultCtx(repo, llm) {
  return { repo, llm, now: nowIso };
}

/* ============ W1 建档抽取 ============ */
export async function w1Extract(ctx, { text, source = 'paste', mode = 'experiences' }) {
  const input = String(text || '').trim();
  if (input.length < 12) throw new AppError('E_SCHEMA', '内容太短了，至少要有 12 个字（写几段你做过的事）。');
  const existing = await ctx.repo.listExperiences();
  const existingSummary = existing.map((e) => `- ${e.title}${e.org ? ` @ ${e.org}` : ''}`).join('\n') || '（暂无）';
  const p = prompts.buildW1Extract({ text: input, existingSummary, mode });
  const raw = await ctx.llm.chatJSON(p.system, p.user, { temperature: 0.2, maxTokens: 5000, timeoutMs: 180000 });
  const drafts = V.validateW1Extract(raw, { max: 30, maxActions: 10, maxResults: 8, maxSkills: 20, mode });
  drafts.experiences = mergeDuplicateExperiences(drafts.experiences);
  await ctx.repo.addEvent('capability_draft_created', { kind: 'w1_extract', source, mode, experiences: drafts.experiences.length, skills: drafts.skills.length });
  return drafts;
}

/**
 * 上传经历文档：先把所有文档整合成一份去重后的完整材料，再抽取成经历草稿。
 * 不设字数上限、不分批截断；整合后检查原文里的数字信息，遗漏的会补回。
 */
export async function w1ExtractFromDocs(ctx, { docs, source = 'doc_upload', mode = 'experiences', onPhase }) {
  const list = (Array.isArray(docs) ? docs : [])
    .map((d) => ({ name: String(d.name || '未命名文档'), text: String(d.text || '').trim() }))
    .filter((d) => d.text);
  if (!list.length) throw new AppError('E_SCHEMA', '没有读到可解析的文档内容。');
  const joined = mergeDocsText(list);
  if (joined.length < 12) throw new AppError('E_SCHEMA', '文档内容太短了，至少要有 12 个字。');
  if (onPhase) await onPhase('consolidate');
  let mergedText = joined;
  let removed = [];
  let consolidateNotes = '';
  try {
    const cp = prompts.buildW1Consolidate({ docsText: joined, fileCount: list.length });
    const rawCons = await ctx.llm.chatJSON(cp.system, cp.user, { temperature: 0.1, maxTokens: 8000, timeoutMs: 180000 });
    const cons = V.validateW1Consolidate(rawCons);
    mergedText = restoreMissingNumericLines(joined, cons.mergedText);
    removed = cons.removed || [];
    consolidateNotes = cons.notes || '';
  } catch (err) {
    // 整合这一步失败时不让整个上传失败：本机做一次保守去重（只删完全重复的行），原文信息点一个不丢
    mergedText = dedupeDocumentText(joined);
    removed = ['本机已合并完全重复的行'];
    consolidateNotes = '本次由本机先做保守去重，再由模型整理草稿。';
  }
  if (onPhase) await onPhase('extract');
  const existing = await ctx.repo.listExperiences();
  const existingSummary = existing.map((e) => `- ${e.title}${e.org ? ` @ ${e.org}` : ''}`).join('\n') || '（暂无）';
  const p = prompts.buildW1Extract({ text: mergedText, existingSummary, mode });
  const raw = await ctx.llm.chatJSON(p.system, p.user, { temperature: 0.2, maxTokens: 6000, timeoutMs: 180000 });
  const drafts = V.validateW1Extract(raw, {
    max: 40, mode, maxActions: 12, maxResults: 8, maxSkills: 24, actionLen: 320, resultLen: 320,
  });
  drafts.experiences = mergeDuplicateExperiences(drafts.experiences);
  drafts.skills = uniq(drafts.skills || []).slice(0, 24);
  await ctx.repo.addEvent('capability_draft_created', {
    kind: 'w1_extract_upload', source, mode, files: list.length,
    experiences: drafts.experiences.length, skills: drafts.skills.length,
  });
  return {
    ...drafts,
    mergedText,
    removed,
    consolidateNotes,
    originalChars: joined.length,
    mergedChars: mergedText.length,
    fileCount: list.length,
  };
}

export async function w1ConfirmDraft(ctx, { experience }) {
  const now = ctx.now();
  const exp = {
    id: nid('exp'),
    title: String(experience.title || '未命名经历').trim().slice(0, 80),
    org: String(experience.org || '').trim().slice(0, 80),
    role: String(experience.role || '').trim().slice(0, 40),
    start: String(experience.start || '').trim().slice(0, 40),
    end: String(experience.end || '').trim().slice(0, 40),
    actions: (experience.actions || []).map((a) => String(a).trim()).filter(Boolean).slice(0, 8),
    results: (experience.results || []).map((a) => String(a).trim()).filter(Boolean).slice(0, 5),
    rawText: String(experience.rawText || '').slice(0, 500),
    locked: false, createdAt: now, updatedAt: now,
  };
  if (!exp.actions.length) throw new AppError('E_SCHEMA', '一段经历至少要写一条你做了什么。');
  await ctx.repo.saveExperience(exp);
  await ctx.repo.addEvent('experience_added', { id: exp.id, title: exp.title }, exp.id);
  return exp;
}

/* ============ W2 能力推断 ============ */
export async function w2Capabilities(ctx) {
  const exps = await ctx.repo.listExperiences();
  if (!exps.length) throw new AppError('E_INVALID_STATE', '先录入至少一段经历，再让我推断能力。');
  const p = prompts.buildW2Capabilities({ experiences: exps });
  const raw = await ctx.llm.chatJSON(p.system, p.user, { temperature: 0.2, maxTokens: 1800 });
  const { capabilities } = V.validateW2Capabilities(raw, { experienceCount: exps.length });
  const existing = await ctx.repo.listCapabilities();
  const names = new Set(existing.map((c) => c.name.toLowerCase()));
  const saved = [];
  const now = ctx.now();
  for (const c of capabilities.slice(0, 8)) {
    if (names.has(c.name.toLowerCase())) continue;
    names.add(c.name.toLowerCase());
    const cap = {
      id: nid('cap'), name: c.name, level: c.level, source: c.source, status: 'pending',
      evidence: c.evidence.map((ev) => ({ experienceIndex: ev.experienceIndex, experienceId: exps[ev.experienceIndex]?.id || null, quote: ev.quote })),
      evidenceText: c.evidence.map((ev) => `${exps[ev.experienceIndex]?.title || '经历'}：${ev.quote}`).join('\n'),
      reason: c.reason, createdAt: now, updatedAt: now, confirmedAt: null,
    };
    await ctx.repo.saveCapability(cap);
    saved.push(cap);
  }
  await ctx.repo.addEvent('capability_draft_created', { kind: 'w2_capabilities', count: saved.length });
  return { saved, skipped: capabilities.length - saved.length };
}

/** 能力确认卡的确认 / 拒绝 / 改级别 */
export async function confirmCapability(ctx, { id, level, action = 'confirm', name }) {
  const cap = await ctx.repo.getCapability(id);
  if (!cap) throw new AppError('E_NOT_FOUND_OBJ');
  const now = ctx.now();
  if (action === 'reject') {
    await ctx.repo.deleteCapability(id);
    await ctx.repo.addEvent('capability_rejected', { name: cap.name }, id);
    return null;
  }
  const next = { ...cap, status: 'confirmed', confirmedAt: cap.confirmedAt || now, updatedAt: now };
  if (level && CAP_LEVELS.includes(level)) next.level = level;
  if (name && String(name).trim()) next.name = String(name).trim().slice(0, 40);
  await ctx.repo.saveCapability(next);
  await ctx.repo.addEvent('capability_confirmed', { name: next.name, level: next.level }, id);
  return next;
}

export async function updateCapabilityLevel(ctx, { id, level }) {
  const cap = await ctx.repo.getCapability(id);
  if (!cap) throw new AppError('E_NOT_FOUND_OBJ');
  if (!CAP_LEVELS.includes(level)) throw new AppError('E_SCHEMA', '能力级别不在可选范围里。');
  const from = cap.level;
  if (from === level) return cap;
  const next = { ...cap, level, updatedAt: ctx.now() };
  await ctx.repo.saveCapability(next);
  await ctx.repo.addEvent('capability_level_changed', { name: cap.name, from, to: level }, id);
  return next;
}

/* ============ W3 方向假设 ============ */
function fallbackDirections(profile, exps, caps, dismissed) {
  const out = [];
  const prefs = profile?.preferences || {};
  const kws = uniq([...(prefs.roleKeywords || []), ...caps.filter((c) => c.status === 'confirmed').map((c) => c.name)].filter(Boolean));
  const base = kws.slice(0, 3).join('、') || '你的经历';
  const city = (prefs.city || [])[0];
  const pool = [
    { title: `${city ? `${city}·` : ''}AI 产品实习生`, fit: `你把「${base}」写进了档案，可以先看 AI 产品类实习的具体要求是否对得上。`, nextStep: '打开「岗位→快照」，用关键词“AI 产品”筛 3 个岗位，看 JD 里反复出现的要求。' },
    { title: 'B 端 / 效率工具产品实习生', fit: '工具型产品的 JD 通常强调需求拆解与流程梳理，和你的项目型经历更接近。', nextStep: '对比 2 个 B 端产品实习 JD，标出你完全没接触过的要求。' },
    { title: '用户研究 / 用户运营实习生', fit: '如果你的经历里有访谈、调研、写作类内容，这个方向能用上，但要不要走还看你的偏好。', nextStep: '找 1 位做用户研究的学长学姐聊 15 分钟，确认日常工作和想象是否一致。' },
  ];
  const dismissedSet = new Set(dismissed.map((d) => d.title));
  for (const d of pool) {
    if (dismissedSet.has(d.title)) continue;
    out.push({ ...d, basis: [`规则生成：来自你档案里的关键词「${base}」与偏好`, '这是待验证的假设，需要你结合岗位再确认'], uncertainty: '这是按固定规则推出来的，还没有对照过真实岗位 JD；建议打开 2–3 个相关岗位详情页核对后，再决定要不要设为目标。', keywords: [d.title.replace(/^.*·/, '').replace(/实习生$/, '').trim() || '产品'] });
    if (out.length >= 3) break;
  }
  return out;
}

export async function w3ProposeDirections(ctx, { useFallback = false } = {}) {
  const profile = await ctx.repo.getProfile();
  const exps = await ctx.repo.listExperiences();
  const caps = await ctx.repo.listCapabilities();
  const old = await ctx.repo.listDirections();
  let drafts;
  let engine = 'llm';
  if (useFallback) {
    drafts = fallbackDirections(profile, exps, caps, old.filter((d) => d.status === 'dismissed'));
    engine = 'rules';
  } else {
    const p = prompts.buildW3Directions({ profile, experiences: exps, capabilities: caps, dismissedTitles: old.filter((d) => d.status === 'dismissed').map((d) => d.title) });
    const raw = await ctx.llm.chatJSON(p.system, p.user, { temperature: 0.5, maxTokens: 1800 });
    drafts = V.validateW3Directions(raw, { max: 3 }).directions;
  }
  // 旧的“待选择”假设清掉，保留“想了解/不考虑”
  for (const d of old) if (d.status === 'proposed') await ctx.repo.deleteDirection(d.id);
  const kept = old.filter((d) => d.status !== 'proposed');
  const keptTitles = new Set(kept.map((d) => d.title));
  const now = ctx.now();
  const saved = [];
  for (const d of drafts) {
    if (keptTitles.has(d.title)) continue;
    const rec = { id: nid('dir'), ...d, status: 'proposed', engine, createdAt: now };
    await ctx.repo.saveDirection(rec);
    saved.push(rec);
  }
  await ctx.repo.addEvent('direction_proposed', { count: saved.length, engine });
  return { directions: saved, engine };
}

export async function setDirectionStatus(ctx, { id, status }) {
  const d = await ctx.repo.getDirection(id);
  if (!d) throw new AppError('E_NOT_FOUND_OBJ');
  if (!['interested', 'dismissed', 'proposed'].includes(status)) throw new AppError('E_SCHEMA', '方向状态不合法。');
  const next = { ...d, status, updatedAt: ctx.now() };
  await ctx.repo.saveDirection(next);
  await ctx.repo.addEvent(status === 'dismissed' ? 'direction_dismissed' : 'direction_interested', { title: d.title }, id);
  return next;
}

/* ============ 目标 ============ */
export async function saveTarget(ctx, { directionId = null, directionTitle = '', keywords = [], preferences = {} }) {
  const title = String(directionTitle || '').trim();
  if (!title) throw new AppError('E_SCHEMA', '方向标题不能为空。');
  const kws = (Array.isArray(keywords) ? keywords : String(keywords).split(/[,，、;；]/)).map((s) => String(s).trim()).filter(Boolean).slice(0, 6);
  if (!kws.length) throw new AppError('E_SCHEMA', '至少填一个搜索关键词（比如“AI 产品”）。');
  const mains = await ctx.repo.listTargets();
  const same = mains.find((t) => t.directionTitle === title);
  const now = ctx.now();
  for (const t of mains) {
    if (t.active && t.id !== same?.id) await ctx.repo.saveTarget({ ...t, active: false, updatedAt: now });
  }
  const target = {
    id: same?.id || nid('tgt'), directionId, directionTitle: title, keywords: kws,
    preferences: { ...preferences }, active: true, createdAt: same?.createdAt || now, updatedAt: now,
  };
  await ctx.repo.saveTarget(target);
  await ctx.repo.addEvent('target_set', { title, keywords: kws }, target.id);
  return target;
}

/* ============ W4 匹配 ============ */
export async function w4MatchJob(ctx, { jobId, force = false }) {
  const job = await ctx.repo.getJob(jobId);
  if (!job) throw new AppError('E_NOT_FOUND_OBJ', '找不到这个岗位。');
  const caps = await ctx.repo.listCapabilities();
  const confirmed = caps.filter((c) => c.status === 'confirmed');
  if (!confirmed.length) throw new AppError('E_INVALID_STATE', '还没有已确认的能力，先去「我的档案」确认至少一条能力，再回来匹配。');
  const existing = (await ctx.repo.listMatches({ jobId }))[0];
  if (existing && !force) return existing;
  const target = await ctx.repo.getActiveTarget();
  const exps = await ctx.repo.listExperiences();
  const p = prompts.buildW4Match({ job, capabilities: caps, experiences: exps, target });
  const raw = await ctx.llm.chatJSON(p.system, p.user, { temperature: 0.2, maxTokens: 2800 });
  const valid = V.validateW4Match(raw, { capabilityIds: confirmed.map((c) => c.id) });
  const verdict = computeVerdict(valid, target, job);
  const now = ctx.now();
  const match = {
    id: existing?.id || nid('mat'), jobId, engine: 'llm', model: ctx.llm?.cfg?.model || null,
    items: valid.items, summary: valid.summary, verdict,
    originalVerdict: existing?.originalVerdict || verdict, overridden: false,
    createdAt: existing?.createdAt || now, updatedAt: now,
  };
  await ctx.repo.saveMatch(match);
  await ctx.repo.addEvent('match_generated', { jobId, verdict: verdict.verdict, engine: 'llm' }, match.id);
  return match;
}

/** 无模型时的“规则初筛”：只做关键词覆盖，不是匹配结论（界面会明确标注） */
export async function ruleBasedMatch(ctx, { jobId, force = false }) {
  const job = await ctx.repo.getJob(jobId);
  if (!job) throw new AppError('E_NOT_FOUND_OBJ', '找不到这个岗位。');
  const caps = (await ctx.repo.listCapabilities()).filter((c) => c.status === 'confirmed');
  const existing = (await ctx.repo.listMatches({ jobId }))[0];
  if (existing && !force) return existing;
  const target = await ctx.repo.getActiveTarget();
  const META_RE = /^【\s*(岗位名称|职位名称|岗位|公司|公司名称|薪资|城市|工作地点|岗位类型|学历|经验|原链接)\s*】|^(岗位名称|职位名称|薪资|城市|公司|公司名称|工作地点|岗位类型|原链接)\s*[：:]/;
  const HEAD_RE = /^(岗位职责|职位描述|工作职责|工作内容|任职要求|岗位要求|任职资格|职位要求)\s*[：:]\s*/;
  const lines = String(job.jdText || '').split(/[\n。；;]/)
    .map((s) => s.replace(/^[\s\d、.．·\-—*•]+/, '').trim())
    .filter((s) => !META_RE.test(s))
    .map((s) => s.replace(HEAD_RE, '').trim())
    .filter((s) => s.length >= 8);
  const REQ_RE = /(负责|参与|协助|要求|熟悉|掌握|具备|优先|本科|硕士|研究生|应届|专业|经验|能力|每周|实习|个月|年以上|熟练|了解)/;
  const reqLines = lines.filter((s) => REQ_RE.test(s)).slice(0, 8);
  const items = reqLines.map((line) => {
    const short = line.length > 20 ? `${line.slice(0, 20)}…` : line;
    const hit = caps.find((c) => line.toLowerCase().includes(c.name.toLowerCase().slice(0, 4)));
    const isHard = isHardRequirement({ requirement: short, text: line });
    if (hit) {
      return { requirement: short, text: line.slice(0, 120), status: MATCH_STATUS.SATISFIED, reason: `你的能力「${hit.name}」与这条要求在字面上重合（规则初筛，未做语义判断）`, isHard, core: true, evidence: [{ capabilityId: hit.id, quote: hit.name }] };
    }
    return { requirement: short, text: line.slice(0, 120), status: MATCH_STATUS.UNKNOWN, unknownReason: DEFAULT_UNKNOWN_REASON, reason: '规则初筛没找到字面重合的能力；需要模型判断或你自己确认', isHard, core: true, evidence: [] };
  });
  // 规则初筛只检查字面重合，没有语义判断，也没有「缺口」判断：
  // 只要命中 1 条、其余全「还不知道」就会按“已判断口径”算出 100% → 不允许直接给「建议投」。
  // 这里把「建议投」降为「暂缓」，把决定权交回模型（配置 Key 后重新匹配）或用户（逐条改判）。
  const computed = computeVerdict({ items }, target, job);
  const verdict = computed.verdict === VERDICT.APPLY
    ? { ...computed, verdict: VERDICT.HOLD, reasons: [{ code: 'RULE_NO_APPLY', text: '规则初筛只比对了字面重合，还不足以给出「建议投」——配置模型 Key 后点「重新匹配」，或逐条改判后再看结论' }, ...computed.reasons] }
    : computed;
  const match = {
    id: existing?.id || nid('mat'), jobId, engine: 'rules-keyword', model: null,
    items, summary: '规则初筛：没有用模型，只比对了 JD 原文与能力名称的字面重合，结果只供参考。',
    verdict, originalVerdict: null, overridden: false, createdAt: ctx.now(), updatedAt: ctx.now(),
  };
  if (!match.items.length) throw new AppError('E_INVALID_STATE', '这份 JD 太短，拆不出可初筛的要求；请粘贴更完整的 JD。');
  match.originalVerdict = match.verdict;
  await ctx.repo.saveMatch(match);
  await ctx.repo.addEvent('match_generated', { jobId, verdict: match.verdict.verdict, engine: 'rules-keyword' }, match.id);
  return match;
}

/** 改判：只允许改状态（满足/部分满足/缺口/还不知道），自动重算建议并保留原始结论 */
export async function w4Override(ctx, { matchId, itemIndex, status, unknownReason, note = '' }) {
  const match = await ctx.repo.getMatch(matchId);
  if (!match) throw new AppError('E_NOT_FOUND_OBJ');
  const item = match.items[itemIndex];
  if (!item) throw new AppError('E_NOT_FOUND_OBJ', '没有这条要求。');
  if (!Object.values(MATCH_STATUS).includes(status)) throw new AppError('E_SCHEMA', '状态不合法。');
  const now = ctx.now();
  const next = { ...item, status, manual: true, manualNote: String(note || '').slice(0, 200), updatedAt: now };
  if (status === MATCH_STATUS.UNKNOWN) next.unknownReason = UNKNOWN_REASONS.includes(unknownReason) ? unknownReason : DEFAULT_UNKNOWN_REASON;
  else delete next.unknownReason;
  if ((status === MATCH_STATUS.SATISFIED || status === MATCH_STATUS.PARTIAL) && !(next.evidence || []).length) {
    next.evidence = [{ capabilityId: '__manual__', quote: note ? `你自己确认：${String(note).slice(0, 120)}` : '你自己改判为满足（未引用档案证据）', manual: true }];
  }
  const items = match.items.map((it, i) => (i === itemIndex ? next : it));
  const target = await ctx.repo.getActiveTarget();
  const job = await ctx.repo.getJob(match.jobId);
  const verdict = computeVerdict({ items }, target, job);
  const updated = { ...match, items, verdict, overridden: true, originalVerdict: match.originalVerdict || match.verdict, updatedAt: now };
  await ctx.repo.saveMatch(updated);
  await ctx.repo.addEvent('match_overridden', { jobId: match.jobId, itemIndex, from: item.status, to: status, verdict: verdict.verdict }, matchId);
  return updated;
}

/* ============ W5 简历 ============ */
export async function w5TailorResume(ctx, { jobId = null, matchId = null, mode = 'tailored' }) {
  const profile = await ctx.repo.getProfile();
  const exps = await ctx.repo.listExperiences();
  const caps = await ctx.repo.listCapabilities();
  const target = await ctx.repo.getActiveTarget();
  if (!exps.length) throw new AppError('E_INVALID_STATE', '还没有经历，先去「我的档案」录入至少一段经历。');
  let job = null; let match = null;
  if (mode === 'tailored') {
    job = await ctx.repo.getJob(jobId);
    if (!job) throw new AppError('E_NOT_FOUND_OBJ', '找不到这个岗位。');
    match = matchId ? await ctx.repo.getMatch(matchId) : (await ctx.repo.listMatches({ jobId }))[0] || null;
    if (!match) throw new AppError('E_INVALID_STATE', '这个岗位还没有匹配结论，先做一次匹配再生成简历。');
  } else {
    job = { title: '通用方向简历（不针对具体岗位）', company: '', jdText: '（没有具体 JD：请围绕用户的目标方向与已确认经历，生成一份通用简历草稿）' };
  }
  const p = prompts.buildW5Resume({ job, match, experiences: exps, capabilities: caps, profile, target });
  const raw = await ctx.llm.chatJSON(p.system, p.user, { temperature: 0.3, maxTokens: 3200 });
  const { markdown } = V.validateW5Resume(raw);
  const now = ctx.now();
  return {
    title: mode === 'tailored' ? `${job.company || ''}${job.company ? ' · ' : ''}${job.title}` : '通用方向简历',
    jobId: mode === 'tailored' ? job.id || jobId : null, matchId: match?.id || null, mode,
    markdown, model: ctx.llm?.cfg?.model || null, generatedAt: now,
  };
}

export async function w5SaveResume(ctx, { draft, title = '' }) {
  if (!draft || !draft.markdown) throw new AppError('E_SCHEMA', '没有可保存的简历内容。');
  const all = await ctx.repo.listResumes();
  const sameJob = draft.jobId ? all.filter((r) => r.jobId === draft.jobId) : [];
  const base = String(title || draft.title || '未命名简历').trim().slice(0, 80);
  const name = sameJob.length ? `${base} v${sameJob.length + 1}` : base;
  const now = ctx.now();
  const rec = {
    id: nid('res'), jobId: draft.jobId || null, matchId: draft.matchId || null, mode: draft.mode || 'tailored',
    title: name, markdown: draft.markdown, status: 'draft', model: draft.model || null,
    exportedAt: null, createdAt: now, updatedAt: now,
  };
  await ctx.repo.saveResume(rec);
  await ctx.repo.addEvent('resume_saved', { id: rec.id, title: rec.title, jobId: rec.jobId }, rec.id);
  await ctx.repo.addEvent('resume_generated', { jobId: rec.jobId, model: rec.model }, rec.id);
  return rec;
}

export async function markResumeExported(ctx, { id }) {
  const r = await ctx.repo.getResume(id);
  if (!r) throw new AppError('E_NOT_FOUND_OBJ');
  const next = { ...r, exportedAt: ctx.now(), updatedAt: ctx.now() };
  await ctx.repo.saveResume(next);
  await ctx.repo.addEvent('resume_exported', { id, title: r.title }, id);
  return next;
}

/* ============ 投递计划 ============ */
export async function addApplication(ctx, { jobId, matchId = null, status = '建议投', note = '' }) {
  const job = await ctx.repo.getJob(jobId);
  if (!job) throw new AppError('E_NOT_FOUND_OBJ', '找不到这个岗位。');
  if (!APPLICATION_STATUS.includes(status)) throw new AppError('E_SCHEMA', '投递状态不合法。');
  const all = await ctx.repo.listApplications();
  const existing = all.find((a) => a.jobId === jobId);
  const now = ctx.now();
  if (existing) {
    if (existing.status !== status) return changeApplicationStatus(ctx, { id: existing.id, status, note });
    return existing;
  }
  const match = matchId ? await ctx.repo.getMatch(matchId) : (await ctx.repo.listMatches({ jobId }))[0] || null;
  const app = {
    id: nid('app'), jobId, matchId: match?.id || null, jobTitle: job.title, company: job.company,
    salaryDesc: job.salaryDesc || '', city: job.city || '', status, note: String(note || '').slice(0, 300),
    history: [{ status, at: now }], createdAt: now, updatedAt: now,
  };
  await ctx.repo.saveApplication(app);
  await ctx.repo.addEvent('application_added', { jobId, status }, app.id);
  return app;
}

export async function changeApplicationStatus(ctx, { id, status, note = '' }) {
  const app = await ctx.repo.getApplication(id);
  if (!app) throw new AppError('E_NOT_FOUND_OBJ');
  if (!APPLICATION_STATUS.includes(status)) throw new AppError('E_SCHEMA', '投递状态不合法。');
  if (app.status === status) return app;
  const now = ctx.now();
  const next = { ...app, status, note: note ? String(note).slice(0, 300) : app.note, history: [...(app.history || []), { status, at: now }], updatedAt: now };
  await ctx.repo.saveApplication(next);
  await ctx.repo.addEvent('application_status_changed', { from: app.status, to: status }, id);
  return next;
}

export async function removeApplication(ctx, { id }) {
  const app = await ctx.repo.getApplication(id);
  if (!app) return;
  await ctx.repo.deleteApplication(id);
}

/* ============ W6 面试准备包 ============ */
export async function w6PrepInterview(ctx, { jobId, applicationId = null, force = false }) {
  const job = await ctx.repo.getJob(jobId);
  if (!job) throw new AppError('E_NOT_FOUND_OBJ', '找不到这个岗位。');
  const match = (await ctx.repo.listMatches({ jobId }))[0] || null;
  const exps = await ctx.repo.listExperiences();
  const target = await ctx.repo.getActiveTarget();
  let existing = null;
  if (applicationId) existing = (await ctx.repo.listInterviews()).find((x) => x.applicationId === applicationId);
  else existing = (await ctx.repo.listInterviews()).find((x) => x.jobId === jobId);
  if (existing?.plan && !force && existing.applicationId === applicationId) return existing;
  const p = prompts.buildW6Prep({ job, match, profile: { __experiences: exps }, target });
  const raw = await ctx.llm.chatJSON(p.system, p.user, { temperature: 0.3, maxTokens: 2400 });
  const { plan } = V.validateW6Prep(raw);
  const now = ctx.now();
  const rec = {
    id: existing?.id || nid('int'), applicationId: applicationId || null, jobId, matchId: match?.id || null,
    jobTitle: job.title, company: job.company, plan,
    review: existing?.review || null, summary: existing?.summary || null, suggestions: existing?.suggestions || [],
    createdAt: existing?.createdAt || now, updatedAt: now,
  };
  await ctx.repo.saveInterview(rec);
  await ctx.repo.addEvent('interview_plan_generated', { jobId, applicationId }, rec.id);
  return rec;
}

/* ============ W7 复盘回写 ============ */
export async function w7SummarizeReview(ctx, { interviewId, review }) {
  const rec = await ctx.repo.getInterview(interviewId);
  if (!rec) throw new AppError('E_NOT_FOUND_OBJ');
  const clean = {
    questions: String(review.questions || '').slice(0, 1500),
    answeredWell: String(review.answeredWell || '').slice(0, 800),
    gotStuck: String(review.gotStuck || '').slice(0, 800),
    interviewerFocus: String(review.interviewerFocus || '').slice(0, 600),
    result: String(review.result || '').slice(0, 40),
  };
  if (!clean.questions && !clean.answeredWell && !clean.gotStuck) throw new AppError('E_SCHEMA', '复盘至少写几句：被问了什么、哪里答得好、哪里被问住。');
  const profile = await ctx.repo.getProfile();
  const job = await ctx.repo.getJob(rec.jobId).catch(() => null);
  const p = prompts.buildW7Review({ job: job || { title: rec.jobTitle, company: rec.company }, review: { ...clean, result: clean.result, currentPreferences: profile.preferences }, existingGaps: profile.gaps || [] });
  const raw = await ctx.llm.chatJSON(p.system, p.user, { temperature: 0.3, maxTokens: 1600 });
  const { summary, suggestions } = V.validateW7Review(raw);
  const now = ctx.now();
  const next = {
    ...rec, review: clean, summary,
    suggestions: suggestions.map((s) => ({ id: nid('sug'), ...s, status: 'pending', createdAt: now })),
    updatedAt: now,
  };
  await ctx.repo.saveInterview(next);
  await ctx.repo.addEvent('interview_review_summarized', { interviewId, suggestions: next.suggestions.length }, interviewId);
  return next;
}

/** 应用一条复盘建议：new_gap → 待补清单；update_preference → 偏好；note → 档案备注 */
export async function applyReviewSuggestion(ctx, { interviewId, suggestionId }) {
  const rec = await ctx.repo.getInterview(interviewId);
  if (!rec) throw new AppError('E_NOT_FOUND_OBJ');
  const sug = (rec.suggestions || []).find((s) => s.id === suggestionId);
  if (!sug) throw new AppError('E_NOT_FOUND_OBJ');
  if (sug.status !== 'pending') return rec;
  const profile = await ctx.repo.getProfile();
  const now = ctx.now();
  let nextProfile = { ...profile, updatedAt: now };
  let diff = { field: '', from: null, to: null };
  if (sug.type === 'new_gap') {
    const gaps = uniq([...(profile.gaps || []), sug.text]).slice(0, 30);
    diff = { field: '待补清单', from: (profile.gaps || []).length, to: gaps.length };
    nextProfile.gaps = gaps;
  } else if (sug.type === 'update_preference' && sug.key) {
    nextProfile.preferences = { ...profile.preferences, [sug.key]: sug.value };
    diff = { field: `偏好.${sug.key}`, from: profile.preferences?.[sug.key] ?? null, to: sug.value };
  } else {
    const line = `- ${sug.text}`;
    nextProfile.notes = `${(profile.notes || '').trim()}${profile.notes ? '\n' : ''}${line}`.slice(-4000);
    diff = { field: '档案备注', from: '（追加）', to: sug.text };
  }
  await ctx.repo.saveProfile(nextProfile);
  const nextRec = { ...rec, suggestions: rec.suggestions.map((s) => (s.id === suggestionId ? { ...s, status: 'applied', appliedAt: now, diff } : s)), updatedAt: now };
  await ctx.repo.saveInterview(nextRec);
  await ctx.repo.addEvent('interview_suggestion_applied', { type: sug.type, text: sug.text }, interviewId);
  return nextRec;
}

export async function ignoreReviewSuggestion(ctx, { interviewId, suggestionId }) {
  const rec = await ctx.repo.getInterview(interviewId);
  if (!rec) throw new AppError('E_NOT_FOUND_OBJ');
  const nextRec = { ...rec, suggestions: (rec.suggestions || []).map((s) => (s.id === suggestionId ? { ...s, status: 'ignored', ignoredAt: ctx.now() } : s)), updatedAt: ctx.now() };
  await ctx.repo.saveInterview(nextRec);
  await ctx.repo.addEvent('interview_suggestion_ignored', { id: suggestionId }, interviewId);
  return nextRec;
}

/* ============ 导出 / 导入 / 清空 ============ */
export async function exportAll(ctx) {
  const data = await ctx.repo.exportAll();
  return data;
}

export async function importAll(ctx, text, { mode = 'replace' } = {}) {
  let bundle;
  try { bundle = JSON.parse(text); } catch { throw new AppError('E_IMPORT_INVALID', '这个文件不是合法的 JSON。'); }
  const { migrateBundle } = await import('./schema.js');
  const data = migrateBundle(bundle); // 校验失败会抛 BundleError（E_IMPORT_INVALID / E_IMPORT_VERSION）
  await ctx.repo.importAll(data, { mode });
  await ctx.repo.addEvent('data_imported', { counts: bundle.counts || null, mode });
  await ctx.repo.ensureSnapshotJobs();
  return { ok: true, counts: bundle.counts || null, exportedAt: bundle.exportedAt || null };
}

export async function clearAllData(ctx) {
  await ctx.repo.clearAll({ keepSettings: true });
  await ctx.repo.addEvent('data_cleared', {});
  await ctx.repo.ensureSnapshotJobs();
}

export { VERDICT, VERDICT_RULES, CAP_LEVELS };
