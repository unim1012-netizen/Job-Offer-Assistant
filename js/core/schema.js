// 数据形状与导出包（纯函数）
import {
  SCHEMA_VERSION, APP_VERSION, EXPORT_APP, EXPORT_KIND, DEFAULT_UNKNOWN_REASON,
  CAP_LEVELS, CAP_SOURCES, MATCH_STATUS, UNKNOWN_REASONS, VERDICT, APPLICATION_STATUS,
} from '../shared/constants.js';

export class BundleError extends Error {
  constructor(message, code = 'E_IMPORT_INVALID') {
    super(message);
    this.name = 'BundleError';
    this.code = code;
  }
}

export const DEFAULT_PREFS = {
  city: [], dailyMin: null, workTypes: ['实习'], daysPerWeek: null, durationMonths: null,
  roleKeywords: [], excludeKeywords: [], remoteOk: false,
};

export function emptyProfile() {
  return {
    id: 'profile', schemaVersion: SCHEMA_VERSION,
    name: '', school: '', major: '', graduationYear: '', grade: '', email: '', phone: '',
    preferences: { ...DEFAULT_PREFS },
    gaps: [], notes: '', rawPasteText: '', updatedAt: null,
  };
}

export function defaultSettings() {
  return {
    id: 'settings', schemaVersion: SCHEMA_VERSION, onboarded: false,
    model: { baseUrl: '', apiKey: '', model: '', lastTestedAt: null, lastTestOk: null },
    createdAt: null, updatedAt: null,
  };
}

export const DATA_KEYS = ['settings', 'profile', 'experiences', 'capabilities', 'directions', 'targets', 'jobs', 'matches', 'resumes', 'applications', 'interviews', 'events'];
export const COLLECTION_KEYS = ['experiences', 'capabilities', 'directions', 'targets', 'jobs', 'matches', 'resumes', 'applications', 'interviews', 'events'];

/** 构造导出包：绝不包含 apiKey */
export function buildExport(data, { now = new Date().toISOString() } = {}) {
  const d = data || {};
  const settings = { ...(d.settings || {}) };
  if (settings.model) {
    const m = { ...settings.model };
    delete m.apiKey;
    m.hasApiKey = !!(d.settings?.model?.apiKey);
    settings.model = m;
  }
  const out = { settings, profile: JSON.parse(JSON.stringify(d.profile || emptyProfile())) };
  for (const k of COLLECTION_KEYS) out[k] = Array.isArray(d[k]) ? d[k] : [];
  out.jobs = out.jobs.filter((j) => j && j.source !== 'snapshot_boss_2026-12-18'); // 快照是静态数据，不进导出包
  out.events = out.events.slice(-500);
  const counts = {};
  for (const k of COLLECTION_KEYS) counts[k] = out[k].length;
  return {
    kind: EXPORT_KIND, app: EXPORT_APP, schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION,
    exportedAt: now, counts, data: out,
  };
}

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/** 校验导出包结构；错误分 E_IMPORT_INVALID / E_IMPORT_VERSION */
export function validateBundle(bundle) {
  if (!isObj(bundle)) throw new BundleError('文件内容不是有效的导出包（不是 JSON 对象）。', 'E_IMPORT_INVALID');
  if (bundle.kind !== EXPORT_KIND || bundle.app !== EXPORT_APP) {
    throw new BundleError('这不是 Job-Offer-Assistant 导出的数据文件（kind/app 不匹配）。', 'E_IMPORT_INVALID');
  }
  const ver = String(bundle.schemaVersion || '');
  const major = parseInt(ver.split('.')[0], 10);
  if (!ver || Number.isNaN(major)) throw new BundleError('导出包缺少 schemaVersion。', 'E_IMPORT_INVALID');
  if (major > parseInt(SCHEMA_VERSION.split('.')[0], 10)) {
    throw new BundleError(`导出包版本（${ver}）比当前应用（${SCHEMA_VERSION}）更新，请升级应用后再导入。`, 'E_IMPORT_VERSION');
  }
  if (!isObj(bundle.data)) throw new BundleError('导出包缺少 data 字段。', 'E_IMPORT_INVALID');
  for (const k of COLLECTION_KEYS) {
    if (bundle.data[k] != null && !Array.isArray(bundle.data[k])) throw new BundleError(`导出包里的 ${k} 不是列表。`, 'E_IMPORT_INVALID');
  }
  if (bundle.data.profile != null && !isObj(bundle.data.profile)) throw new BundleError('导出包里的 profile 不是对象。', 'E_IMPORT_INVALID');
  if (bundle.data.settings != null && !isObj(bundle.data.settings)) throw new BundleError('导出包里的 settings 不是对象。', 'E_IMPORT_INVALID');
  return true;
}

/** 归一化 / 迁移：补齐缺省字段，固定 id 字段，清掉非法枚举 */
export function migrateBundle(bundle) {
  validateBundle(bundle);
  const d = bundle.data;
  const profile = { ...emptyProfile(), ...(d.profile || {}) };
  profile.preferences = { ...DEFAULT_PREFS, ...(profile.preferences || {}) };
  if (!Array.isArray(profile.gaps)) profile.gaps = [];
  const settings = { ...defaultSettings(), ...(d.settings || {}) };
  settings.model = { baseUrl: '', apiKey: '', model: '', lastTestedAt: null, lastTestOk: null, ...(d.settings?.model || {}) };
  delete settings.model.apiKey; // 导入永远不带回 key，用户需自行重填
  settings.model.apiKey = '';
  const out = { settings, profile };
  for (const k of COLLECTION_KEYS) out[k] = (d[k] || []).map((x) => ({ ...x })).filter((x) => x && typeof x === 'object');
  out.experiences.forEach((e) => { e.id = e.id || `exp_${Math.random().toString(36).slice(2, 10)}`; e.actions = Array.isArray(e.actions) ? e.actions : []; e.results = Array.isArray(e.results) ? e.results : []; });
  out.capabilities.forEach((c) => {
    c.id = c.id || `cap_${Math.random().toString(36).slice(2, 10)}`;
    c.level = CAP_LEVELS.includes(c.level) ? c.level : '了解';
    c.source = CAP_SOURCES.includes(c.source) ? c.source : '经历';
    c.status = c.status === 'confirmed' ? 'confirmed' : (c.status === 'rejected' ? 'rejected' : 'pending');
    c.evidence = Array.isArray(c.evidence) ? c.evidence : [];
  });
  out.directions.forEach((x) => { x.id = x.id || `dir_${Math.random().toString(36).slice(2, 10)}`; if (!['proposed', 'interested', 'dismissed'].includes(x.status)) x.status = 'proposed'; });
  out.targets.forEach((x) => { x.id = x.id || `tgt_${Math.random().toString(36).slice(2, 10)}`; x.preferences = { ...DEFAULT_PREFS, ...(x.preferences || {}) }; });
  out.jobs.forEach((x) => { x.id = x.id || x.jobId || `imp_${Math.random().toString(36).slice(2, 10)}`; });
  out.matches.forEach((x) => {
    x.id = x.id || `mat_${Math.random().toString(36).slice(2, 10)}`;
    x.items = Array.isArray(x.items) ? x.items : [];
    for (const it of x.items) {
      if (!Object.values(MATCH_STATUS).includes(it.status)) it.status = 'unknown';
      it.evidence = Array.isArray(it.evidence) ? it.evidence : [];
      if (it.status === 'unknown' && !UNKNOWN_REASONS.includes(it.unknownReason)) it.unknownReason = DEFAULT_UNKNOWN_REASON;
    }
    if (!x.verdict || !VERDICT[x.verdict.verdict || x.verdict]) x.verdict = { verdict: 'hold', reasons: [{ code: 'IMPORTED', text: '导入的匹配缺少结论，请在岗位详情里重新匹配' }], stats: null };
  });
  out.resumes.forEach((x) => { x.id = x.id || `res_${Math.random().toString(36).slice(2, 10)}`; if (typeof x.markdown !== 'string') x.markdown = ''; });
  out.applications.forEach((x) => { x.id = x.id || `app_${Math.random().toString(36).slice(2, 10)}`; if (!APPLICATION_STATUS.includes(x.status)) x.status = '建议投'; });
  out.interviews.forEach((x) => { x.id = x.id || `int_${Math.random().toString(36).slice(2, 10)}`; });
  return out;
}

export function importSummary(bundle) {
  const c = bundle?.counts || {};
  const names = { experiences: '经历', capabilities: '能力', directions: '方向', targets: '目标', matches: '匹配', resumes: '简历', applications: '投递', interviews: '面试记录', events: '事件记录' };
  const parts = Object.entries(names).filter(([k]) => (c[k] || 0) > 0).map(([k, n]) => `${n} ${c[k]}`);
  return { counts: c, text: parts.join(' · ') || '没有内容', exportedAt: bundle?.exportedAt || '' };
}
