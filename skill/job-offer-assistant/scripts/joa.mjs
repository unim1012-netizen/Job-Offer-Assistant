#!/usr/bin/env node
// Job Offer Assistant · Skill CLI
// 无第三方依赖，Node 18+。和网页版共用同一套工作流（W1–W7）、规则引擎、校验器与数据结构。
// 数据存在本机 ~/.job-offer-assistant/（可用环境变量 JOA_HOME 改位置），不经过任何平台服务器。

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

function resolveJsRoot() {
  const cands = [path.join(HERE, 'js'), path.resolve(HERE, '../../../js')];
  for (const c of cands) if (fs.existsSync(path.join(c, 'core/workflows.js'))) return c;
  throw new Error('找不到核心代码（js/ 目录）。请在项目仓库内运行，或重新执行 `node skill/install.mjs --target <技能目录>` 安装 Skill。');
}
const JS = resolveJsRoot();
const load = (rel) => import(pathToFileURL(path.join(JS, rel)).href);

const wf = await load('core/workflows.js');
const rules = await load('core/rules.js');
const { validateSnapshot } = await load('core/validators.js');
const schema = await load('core/schema.js');
const exportImport = await load('core/exportImport.js');
const { LlmClient } = await load('llm/client.js');
const { AppError, friendlyError } = await load('llm/errors.js');
const { BaseRepo } = await load('store/repo.js');
const C = await load('shared/constants.js');
const { readTextFile } = await load('shared/fileText.js');
let providerList = [];
try { providerList = (await load('llm/providers.js')).PROVIDERS; } catch { providerList = []; }
const { nid, nowIso, uniq } = await load('shared/util.js');

const HOME = process.env.JOA_HOME ? path.resolve(process.env.JOA_HOME) : path.join(os.homedir(), '.job-offer-assistant');
const DATA_FILE = path.join(HOME, 'data.json');
const CONFIG_FILE = path.join(HOME, 'config.json');
const DRAFTS_FILE = path.join(HOME, 'drafts.json');
const UPLOADS_FILE = path.join(HOME, 'uploads.json');

function snapshotPath() {
  const cands = [
    path.join(HERE, '..', 'data', 'snapshot_2026-12-18.json'),
    path.resolve(HERE, '../../../data/snapshot_2026-12-18.json'),
  ];
  const hit = cands.find((p) => fs.existsSync(p));
  if (!hit) throw new Error('找不到岗位快照数据（data/snapshot_2026-12-18.json），请重新安装 Skill。');
  return hit;
}

/* ---------------- 参数与输出 ---------------- */
function parseArgs(argv) {
  const pos = []; const opt = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--') { pos.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      let k = a.slice(2); let v = true;
      const eq = k.indexOf('=');
      if (eq >= 0) { v = k.slice(eq + 1); k = k.slice(0, eq); } else if (i + 1 < argv.length && !String(argv[i + 1]).startsWith('--')) {
        v = argv[i + 1];
        if (v !== '-') { /* 下一个参数当作值 */ }
        i += 1;
      }
      opt[k] = v;
    } else pos.push(a);
  }
  return { pos, opt };
}
const out = (obj) => process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
const splitList = (v) => String(v ?? '').split(/[,，、;；\n]/).map((s) => s.trim()).filter(Boolean);
const parseBool = (v) => v === true || /^(1|true|yes|y|是|可|接受)$/i.test(String(v));
const toNumOrNull = (v) => {
  if (v === true || v == null || v === '') return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
};

/* ---------------- 本机文件存储 ---------------- */
class FileBackend {
  constructor(file) {
    this.file = file;
    this.map = {};
    let seed = {};
    try { seed = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { seed = {}; }
    for (const s of C.STORE_NAMES) {
      this.map[s] = new Map(Object.entries((seed && seed[s]) || {}));
    }
  }
  persist() {
    const payload = {};
    for (const s of C.STORE_NAMES) payload[s] = Object.fromEntries(this.map[s]);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 1));
    fs.renameSync(tmp, this.file);
    try { fs.chmodSync(this.file, 0o600); } catch { /* 某些文件系统不支持 chmod */ }
  }
  async getAll(store) { return [...this.map[store].values()].map((x) => JSON.parse(JSON.stringify(x))); }
  async get(store, id) { return this.map[store].has(id) ? JSON.parse(JSON.stringify(this.map[store].get(id))) : null; }
  async put(store, obj) { this.map[store].set(obj.id, JSON.parse(JSON.stringify(obj))); this.persist(); return obj; }
  async del(store, id) { this.map[store].delete(id); this.persist(); return true; }
  async clear(store) { this.map[store].clear(); this.persist(); return true; }
}

function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return {}; }
}
function writeConfig(cfg) {
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
  try { fs.chmodSync(CONFIG_FILE, 0o600); } catch { /* ignore */ }
}
function modelConfig() {
  const c = readConfig();
  return {
    baseUrl: process.env.JOA_BASE_URL || c.baseUrl || '',
    model: process.env.JOA_MODEL || c.model || '',
    apiKey: process.env.JOA_API_KEY || c.apiKey || '',
  };
}

async function openCtx() {
  fs.mkdirSync(HOME, { recursive: true });
  const backend = new FileBackend(DATA_FILE);
  const repo = new BaseRepo(backend, 'file');
  const snap = validateSnapshot(JSON.parse(fs.readFileSync(snapshotPath(), 'utf8')));
  const jobs = snap.jobs.map((j) => ({ ...j, id: j.jobId }));
  repo.setSnapshot(jobs);
  await repo.ensureSettings();
  await repo.ensureSnapshotJobs();
  const llm = new LlmClient();
  llm.configure(modelConfig());
  return { ctx: { repo, llm, now: () => nowIso() }, repo, llm };
}
function requireLlm(llm) {
  if (!llm.configured) throw new AppError('E_NO_KEY', '还没有配置模型 Key。先运行 `joa config set --base-url <接口地址> --model <模型名> --api-key <你的 Key>`，或用环境变量 JOA_BASE_URL / JOA_MODEL / JOA_API_KEY 提供。');
}

/* ---------------- 草稿暂存（上传/粘贴文本后，等待逐条确认） ---------------- */
function readDrafts() { try { return JSON.parse(fs.readFileSync(DRAFTS_FILE, 'utf8')); } catch { return null; } }
function writeDrafts(d) { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(DRAFTS_FILE, JSON.stringify(d, null, 2)); }
function readUploads() { try { const a = JSON.parse(fs.readFileSync(UPLOADS_FILE, 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; } }
function writeUploads(a) { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(UPLOADS_FILE, JSON.stringify(a, null, 2)); }

async function readAnyFile(filePath) {
  if (filePath === '-') {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    return { text: Buffer.concat(chunks).toString('utf8'), kind: 'text', truncated: false, totalChars: Buffer.concat(chunks).toString('utf8').length };
  }
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) throw new Error(`找不到文件：${filePath}`);
  const buf = fs.readFileSync(abs);
  const file = new File([buf], path.basename(abs), { type: 'application/octet-stream' });
  return readTextFile(file);
}

/* ---------------- 参数构造：偏好 / 岗位 ---------------- */
function buildPrefsPatch(opt) {
  const p = {};
  if ('city' in opt) p.city = splitList(opt.city);
  if ('daily-min' in opt) p.dailyMin = toNumOrNull(opt['daily-min']);
  if ('work-types' in opt) p.workTypes = splitList(opt['work-types']);
  if ('days-per-week' in opt) p.daysPerWeek = toNumOrNull(opt['days-per-week']);
  if ('duration-months' in opt) p.durationMonths = toNumOrNull(opt['duration-months']);
  if ('role-keywords' in opt) p.roleKeywords = uniq(splitList(opt['role-keywords'])).slice(0, 12);
  if ('exclude-keywords' in opt) p.excludeKeywords = splitList(opt['exclude-keywords']);
  if ('remote-ok' in opt) p.remoteOk = parseBool(opt['remote-ok']);
  return p;
}

function parseSalary(s) {
  const t = String(s || '');
  let m = t.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*元?\s*\/?\s*天/);
  if (m) return { dailyMin: Math.round(Number(m[1])), monthlyMinK: null };
  m = t.match(/(\d+(?:\.\d+)?)\s*元?\s*\/?\s*天/);
  if (m) return { dailyMin: Math.round(Number(m[1])), monthlyMinK: null };
  m = t.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*[kK千]\s*\/?\s*月/);
  if (m) return { dailyMin: null, monthlyMinK: Number(m[1]) };
  m = t.match(/(\d+(?:\.\d+)?)\s*[kK千]\s*\/?\s*月/);
  if (m) return { dailyMin: null, monthlyMinK: Number(m[1]) };
  return { dailyMin: null, monthlyMinK: null };
}

/* ---------------- 命令实现 ---------------- */
const commands = {
  async help() {
    out({
      ok: true, name: 'job-offer-assistant', version: C.APP_VERSION,
      usage: 'node joa.mjs <命令> [子命令] [参数]',
      commands: {
        初始化: 'init',
        配置: 'config set [--provider deepseek --api-key <Key>] | config set --base-url <接口地址> --model <模型名> --api-key <Key> | config show | config test',
        状态: 'status',
        档案: 'profile show|set',
        上传建档: 'import-text <文件|-> [更多文件...] [--mode experiences|resume] [--reset]（多次运行会追加文档、先整合去重再解析，不覆盖已上传文件）；draft list | draft confirm <序号> | draft confirm-profile | draft discard <序号>',
        能力: 'capabilities infer | list | confirm <id> [--level 了解|能上手|熟练|能教别人] | reject <id> | add --name <能力> [--level 能上手] | level <id> <级别>',
        方向与目标: 'direction propose [--rules] | direction list | direction set <id> interested|dismissed | target set --title <方向> --keywords <a,b> [偏好参数] | target show',
        岗位: 'jobs search [--q 关键词] [--city 城市] [--daily-min 250] [--intern-only] [--limit 10] | job show <jobId> [--jd] | job add --file <jd文件> --title <名称> [...]',
        匹配: 'match run <jobId> [--rules] | match show <jobId> | match override <jobId> <条目序号> <satisfied|partial|gap|unknown|满足|部分满足|缺口|还不知道> [--note 理由]',
        简历: 'resume generate --job <jobId> | resume generate --general | resume list | resume show <id> [--raw]',
        投递: 'apply add <jobId> [--status 建议投] [--note] | apply status <appId> <状态> [--note] | apply list | apply remove <appId>',
        面试: 'interview prep <jobId> [--app <appId>] | interview list | interview show <id> | interview review <id> [--questions-file f 或 --questions "..." --good --stuck --focus --result] | interview apply <id> <suggestionId> | interview ignore <id> <suggestionId>',
        数据: 'export [--out 目录] | import-json <导出包.json> | clear',
      },
      dataHome: HOME,
    });
  },

  async init(opt) {
    await openCtx();
    if ('provider' in opt || 'base-url' in opt || 'model' in opt || 'api-key' in opt) saveConfigPatch(opt);
    const { repo } = await openCtx();
    const cfg = modelConfig();
    out({
      ok: true,
      dataHome: HOME,
      dataFile: DATA_FILE,
      modelConfigured: !!(cfg.baseUrl && cfg.model && cfg.apiKey),
      baseUrl: cfg.baseUrl || null,
      model: cfg.model || null,
      stats: await repo.stats(),
      next: '配置模型后可运行 `joa capabilities infer`；不配模型也能用规则初筛与投递管理。',
    });
  },

  async config(pos, opt) {
    const sub = pos[1] || 'show';
    if (sub === 'set') {
      const saved = saveConfigPatch(opt);
      out({ ok: true, configFile: CONFIG_FILE, ...maskConfig(saved) });
      return;
    }
    if (sub === 'test') {
      const { llm } = await openCtx();
      requireLlm(llm);
      const reply = await llm.testConnection();
      out({ ok: true, reply });
      return;
    }
    const cfg = modelConfig();
    out({ ok: true, ...maskConfig(cfg), configFile: CONFIG_FILE, envOverride: !!(process.env.JOA_API_KEY || process.env.JOA_BASE_URL || process.env.JOA_MODEL) });
  },

  async status() {
    const { repo } = await openCtx();
    const profile = await repo.getProfile();
    const cfg = modelConfig();
    const stats = await repo.stats();
    const exps = await repo.listExperiences();
    const caps = await repo.listCapabilities();
    const targets = await repo.listTargets();
    let next = '先运行 `joa import-text <你的经历文档> --mode experiences` 建档（或在网页版绑定后导出 JSON，再用 `joa import-json` 导进来）。';
    if (exps.length && !caps.filter((c) => c.status === 'confirmed').length) next = '已录入经历，但没有已确认能力：运行 `joa capabilities add --name <能力>` 或（配好模型后）`joa capabilities infer` 再逐条确认。';
    else if (caps.some((c) => c.status === 'confirmed') && !targets.some((t) => t.active)) next = '运行 `joa direction propose` 看方向，再用 `joa target set --title <方向> --keywords <关键词>` 设目标。';
    else if (targets.some((t) => t.active)) next = '运行 `joa jobs search --q <关键词>` 找岗位，再 `joa match run <jobId>` 做匹配。';
    if (stats.applications) next = '继续推进投递：`joa apply list` 查看进度，或对已投岗位 `joa interview prep <jobId>` 准备面试。';
    out({
      ok: true,
      dataHome: HOME,
      name: profile.name || '', school: profile.school || '', major: profile.major || '',
      modelConfigured: !!(cfg.baseUrl && cfg.model && cfg.apiKey),
      stats,
      next,
    });
  },

  async profile(pos, opt) {
    const { repo } = await openCtx();
    const sub = pos[1] || 'show';
    if (sub === 'show') {
      const p = await repo.getProfile();
      out({ ok: true, profile: p, experiences: await repo.listExperiences(), capabilities: await repo.listCapabilities() });
      return;
    }
    if (sub === 'set') {
      const patch = {};
      for (const [flag, key] of [['name', 'name'], ['school', 'school'], ['major', 'major'], ['graduation-year', 'graduationYear'], ['grade', 'grade'], ['email', 'email'], ['phone', 'phone'], ['notes', 'notes']]) {
        if (flag in opt) patch[key] = String(opt[flag] === true ? '' : opt[flag]).slice(0, key === 'notes' ? 4000 : 120);
      }
      const prefs = buildPrefsPatch(opt);
      if (Object.keys(prefs).length) patch.preferences = prefs;
      if (!Object.keys(patch).length) throw new AppError('E_SCHEMA', '没有要修改的字段。可用参数：--name --school --major --graduation-year --grade --email --phone --notes --city --daily-min --work-types --days-per-week --duration-months --role-keywords --exclude-keywords --remote-ok');
      const next = await repo.updateProfile(patch);
      await repo.addEvent('settings_saved', { section: 'profile', via: 'cli' });
      out({ ok: true, profile: next });
      return;
    }
    throw new AppError('E_USAGE', '用法：joa profile show | joa profile set ...');
  },

  async 'import-text'(pos, opt) {
    const targets = pos.slice(1);
    if (!targets.length) throw new AppError('E_USAGE', '用法：joa import-text <经历文档或简历(.docx/.txt/.md)|-> [更多文档...] [--mode experiences|resume] [--reset]（多次运行会追加文档，不会覆盖之前上传的文件；--reset 先清空已上传列表）');
    const mode = opt.mode === 'resume' || opt.resume === true ? 'resume' : 'experiences';
    const { ctx, llm } = await openCtx();
    requireLlm(llm);
    const newDocs = [];
    for (const target of targets) {
      const r = await readAnyFile(target);
      if (!r.text.trim()) {
        if (targets.length === 1) throw new AppError('E_SCHEMA', '这个文件里没有读到文字。');
        continue;
      }
      newDocs.push({ name: target === '-' ? '（粘贴文本）' : path.basename(target), text: r.text, chars: r.text.length });
    }
    if (!newDocs.length) throw new AppError('E_SCHEMA', '这些文件里都没有读到文字。');
    const prev = opt.reset === true ? [] : readUploads();
    const added = [];
    for (const d of newDocs) {
      if (prev.some((x) => x.name === d.name && x.text === d.text) || added.some((x) => x.name === d.name && x.text === d.text)) continue;
      added.push(d);
    }
    const docs = [...prev, ...added];
    writeUploads(docs);
    const res = await wf.w1ExtractFromDocs(ctx, { docs: docs.map((d) => ({ name: d.name, text: d.text })), source: 'doc_upload', mode });
    const drafts = {
      createdAt: nowIso(), fileName: docs.map((d) => d.name).join('、'), mode,
      totalChars: docs.reduce((n, d) => n + d.text.length, 0),
      files: docs.map((d) => ({ name: d.name, chars: d.text.length })),
      consolidated: {
        originalChars: res.originalChars, mergedChars: res.mergedChars,
        removed: res.removed || [], notes: res.consolidateNotes || '', mergedText: res.mergedText || '',
      },
      experiences: (res.experiences || []).map((e) => ({ experience: e, status: 'pending' })),
      skills: uniq(res.skills || []).slice(0, 24),
      profileDraft: mode === 'resume' && (Object.keys(res.profile || {}).length || (res.roleKeywords || []).length)
        ? { profile: res.profile || {}, roleKeywords: uniq(res.roleKeywords || []).slice(0, 3), status: 'pending' }
        : null,
    };
    writeDrafts(drafts);
    out({
      ok: true, mode, files: drafts.files, fileName: drafts.fileName,
      added: added.map((d) => d.name), notice: added.length < newDocs.length ? '有重复文件已跳过，未重复添加。' : '',
      consolidate: { originalChars: res.originalChars, mergedChars: res.mergedChars, removed: drafts.consolidated.removed, notes: drafts.consolidated.notes },
      mergedText: res.mergedText,
      experiences: drafts.experiences.map((d, i) => ({ index: i, status: d.status, experience: d.experience })),
      skills: drafts.skills,
      profileDraft: drafts.profileDraft,
      next: '逐条核对后运行：`joa draft confirm <序号>` 入档；简历识别出的基本信息用 `joa draft confirm-profile` 写入；并可用 `joa draft add-skill-keywords` 把技能线索加到偏好关键词。如需清空已上传列表重来，加 --reset。',
    });
  },

  async draft(pos, opt) {
    const sub = pos[1];
    const d = readDrafts();
    if (!d) throw new AppError('E_INVALID_STATE', '还没有待确认的草稿。先运行 `joa import-text <文件> --mode experiences|resume`。');
    const { ctx, repo } = await openCtx();
    if (sub === 'list') { out({ ok: true, drafts: d }); return; }
    if (sub === 'confirm') {
      const i = Number(pos[2]);
      const item = d.experiences?.[i];
      if (!item) throw new AppError('E_NOT_FOUND_OBJ', `没有序号 ${pos[2]} 的草稿。先用 joa draft list 看序号。`);
      if (item.status !== 'pending') throw new AppError('E_INVALID_STATE', `这条草稿已经是「${item.status}」状态，不能重复操作。`);
      const exp = await wf.w1ConfirmDraft(ctx, { experience: item.experience });
      item.status = 'saved'; item.savedId = exp.id;
      writeDrafts(d);
      out({ ok: true, experience: exp, remainingPending: d.experiences.filter((x) => x.status === 'pending').length, next: '经历入档后，配好模型可运行 `joa capabilities infer` 推断能力。' });
      return;
    }
    if (sub === 'discard') {
      const i = Number(pos[2]);
      const item = d.experiences?.[i];
      if (!item) throw new AppError('E_NOT_FOUND_OBJ', `没有序号 ${pos[2]} 的草稿。`);
      item.status = 'discarded'; writeDrafts(d);
      out({ ok: true, index: i, status: 'discarded' });
      return;
    }
    if (sub === 'confirm-profile') {
      const pd = d.profileDraft;
      if (!pd || pd.status !== 'pending') throw new AppError('E_INVALID_STATE', '没有可写入的基本信息草稿（或已经处理过）。');
      const p = pd.profile || {};
      const patch = {};
      for (const k of ['name', 'school', 'major', 'graduationYear', 'grade']) if (p[k]) patch[k] = p[k];
      const kws = pd.roleKeywords || [];
      if (kws.length) {
        const cur = await repo.getProfile();
        patch.preferences = { roleKeywords: uniq([...(cur.preferences?.roleKeywords || []), ...kws]).slice(0, 12) };
      }
      const next = await repo.updateProfile(patch);
      pd.status = 'saved'; writeDrafts(d);
      out({ ok: true, profile: { name: next.name, school: next.school, major: next.major, graduationYear: next.graduationYear, grade: next.grade, roleKeywords: next.preferences.roleKeywords } });
      return;
    }
    if (sub === 'add-skill-keywords') {
      if (!d.skills?.length) throw new AppError('E_INVALID_STATE', '这次识别没有技能关键词。');
      const cur = await repo.getProfile();
      const kws = uniq([...(cur.preferences?.roleKeywords || []), ...d.skills]).slice(0, 12);
      await repo.updateProfile({ preferences: { roleKeywords: kws } });
      out({ ok: true, roleKeywords: kws });
      return;
    }
    throw new AppError('E_USAGE', '用法：joa draft list | draft confirm <序号> | draft discard <序号> | draft confirm-profile | draft add-skill-keywords');
  },

  async capabilities(pos, opt) {
    const sub = pos[1] || 'list';
    const { ctx, repo, llm } = await openCtx();
    if (sub === 'list') {
      const caps = await repo.listCapabilities();
      out({ ok: true, pending: caps.filter((c) => c.status === 'pending'), confirmed: caps.filter((c) => c.status === 'confirmed'), levels: C.CAP_LEVELS });
      return;
    }
    if (sub === 'infer') {
      requireLlm(llm);
      const r = await wf.w2Capabilities(ctx);
      out({ ok: true, saved: r.saved.map((c) => ({ id: c.id, name: c.name, level: c.level, source: c.source, evidenceText: c.evidenceText })), skipped: r.skipped, next: '逐条确认：`joa capabilities confirm <id>`（可加 --level 调整级别），不认可的用 `joa capabilities reject <id>` 删除。' });
      return;
    }
    if (sub === 'confirm' || sub === 'reject') {
      const id = pos[2];
      if (!id) throw new AppError('E_USAGE', `用法：joa capabilities ${sub} <id>`);
      const cap = await wf.confirmCapability(ctx, { id, level: opt.level, action: sub === 'reject' ? 'reject' : 'confirm' });
      out({ ok: true, action: sub, capability: cap });
      return;
    }
    if (sub === 'add') {
      if (!opt.name) throw new AppError('E_USAGE', '用法：joa capabilities add --name <能力名> [--level 了解|能上手|熟练|能教别人] [--evidence <证据>]');
      const level = C.CAP_LEVELS.includes(opt.level) ? opt.level : '能上手';
      const now = nowIso();
      const cap = {
        id: nid('cap'), name: String(opt.name).slice(0, 40), level, source: '自述', status: 'confirmed',
        evidence: [], evidenceText: String(opt.evidence || '自述，无经历证据'), reason: '手动添加',
        createdAt: now, updatedAt: now, confirmedAt: now,
      };
      await repo.saveCapability(cap);
      await repo.addEvent('capability_confirmed', { name: cap.name, level: cap.level, via: 'cli' }, cap.id);
      out({ ok: true, capability: cap });
      return;
    }
    if (sub === 'level') {
      const [id, level] = [pos[2], pos[3]];
      if (!id || !level) throw new AppError('E_USAGE', '用法：joa capabilities level <id> <了解|能上手|熟练|能教别人>');
      out({ ok: true, capability: await wf.updateCapabilityLevel(ctx, { id, level }) });
      return;
    }
    throw new AppError('E_USAGE', '用法：joa capabilities infer | list | confirm <id> | reject <id> | add --name | level <id> <级别>');
  },

  async direction(pos, opt) {
    const sub = pos[1] || 'list';
    const { ctx, repo, llm } = await openCtx();
    if (sub === 'list') {
      out({ ok: true, directions: await repo.listDirections(), targets: await repo.listTargets(), activeTarget: await repo.getActiveTarget() });
      return;
    }
    if (sub === 'propose') {
      const useFallback = opt.rules === true;
      if (!useFallback) requireLlm(llm);
      const r = await wf.w3ProposeDirections(ctx, { useFallback });
      out({ ok: true, engine: r.engine, directions: r.directions.map((x) => ({ id: x.id, title: x.title, fit: x.fit, keywords: x.keywords, uncertainty: x.uncertainty })), next: '对某个方向感兴趣：运行 `joa direction set <id> interested`，再 `joa target set --title <方向名> --keywords <关键词>`。' });
      return;
    }
    if (sub === 'set') {
      const [id, status] = [pos[2], pos[3]];
      if (!id || !status) throw new AppError('E_USAGE', '用法：joa direction set <id> interested|dismissed|proposed');
      out({ ok: true, direction: await wf.setDirectionStatus(ctx, { id, status }) });
      return;
    }
    throw new AppError('E_USAGE', '用法：joa direction propose [--rules] | list | set <id> <状态>');
  },

  async target(pos, opt) {
    const sub = pos[1] || 'show';
    const { ctx, repo } = await openCtx();
    if (sub === 'show') { out({ ok: true, activeTarget: await repo.getActiveTarget(), all: await repo.listTargets() }); return; }
    if (sub === 'set') {
      if (!opt.title) throw new AppError('E_USAGE', '用法：joa target set --title <方向名> --keywords <关键词1,关键词2> [--city 上海 --daily-min 250 --work-types 实习 --days-per-week 4 --duration-months 6 --exclude-keywords 销售 --remote-ok true]');
      const prefs = buildPrefsPatch(opt);
      if (Object.keys(prefs).length) await repo.updateProfile({ preferences: prefs });
      const profile = await repo.getProfile();
      const dirs = await repo.listDirections();
      const dir = dirs.find((d) => d.title === opt.title) || null;
      if (dir && dir.status === 'proposed') await wf.setDirectionStatus(ctx, { id: dir.id, status: 'interested' });
      const target = await wf.saveTarget(ctx, { directionId: dir?.id || null, directionTitle: opt.title, keywords: opt.keywords ? splitList(opt.keywords) : (dir?.keywords || []), preferences: profile.preferences });
      out({ ok: true, target, next: '接下来：`joa jobs search --q <关键词>` 找岗位，再 `joa match run <jobId>`。' });
      return;
    }
    throw new AppError('E_USAGE', '用法：joa target set --title <方向> --keywords <a,b> | target show');
  },

  async jobs(pos, opt) {
    const sub = pos[1] || 'search';
    const { repo } = await openCtx();
    const all = await repo.listJobs();
    if (sub === 'search') {
      const f = { q: opt.q || '', city: opt.city || '', dailyMin: opt['daily-min'] ?? '', onlyIntern: opt['intern-only'] === true, sort: opt.sort === 'salary' ? 'salary' : 'default' };
      const rows = rules.filterJobs(all, f);
      const limit = toNumOrNull(opt.limit) || 10;
      out({
        ok: true, total: rows.length, showing: Math.min(rows.length, limit),
        jobs: rows.slice(0, limit).map((j) => ({ jobId: j.id, title: j.title, company: j.company, salary: j.salaryDesc, city: j.city, isIntern: j.isIntern, source: j.source })),
        next: rows.length ? '看详情：`joa job show <jobId>`；做匹配：`joa match run <jobId>`。' : '没筛到岗位。换个关键词，或用 `joa job add --file <JD文件> --title <名称>` 自己加一个。',
      });
      return;
    }
    if (sub === 'show') {
      const job = await repo.getJob(pos[2]);
      if (!job) throw new AppError('E_NOT_FOUND_OBJ', '找不到这个岗位。先用 `joa jobs search` 看 jobId。');
      const matches = await repo.listMatches({ jobId: job.id });
      const outJob = { ...job };
      if (opt.jd !== true && outJob.jdText) outJob.jdText = `${String(outJob.jdText).slice(0, 500)}${String(outJob.jdText).length > 500 ? '…（用 --jd 看全文）' : ''}`;
      out({ ok: true, job: outJob, latestMatch: matches[0] || null });
      return;
    }
    if (sub === 'add') {
      if (!opt.file && !opt.text) throw new AppError('E_USAGE', '用法：joa job add --file <JD文本文件> --title <岗位名> [--company --salary --city --type intern|full|unknown --link --edu]');
      let jd = opt.text ? String(opt.text) : (await readAnyFile(opt.file)).text;
      jd = String(jd || '').trim();
      if (jd.length < 20) throw new AppError('E_SCHEMA', 'JD 内容太短，至少 20 个字。');
      const title = String(opt.title || '未命名岗位').slice(0, 80);
      const salaryDesc = opt.salary ? String(opt.salary) : null;
      const sal = parseSalary(salaryDesc || '');
      const now = nowIso();
      const id = `job_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const job = {
        id, jobId: id, title, company: opt.company || null, salaryDesc, dailyMin: sal.dailyMin, monthlyMinK: sal.monthlyMinK,
        city: opt.city || null, district: null, expEdu: opt.edu || null, companySize: null, industry: null, bossActive: null,
        isIntern: opt.type ? opt.type === 'intern' : /实习/.test(`${title}\n${jd}`),
        link: opt.link || null, jdSummary: jd.replace(/\s+/g, ' ').slice(0, 90), jdText: jd.slice(0, 20000),
        jdTruncated: jd.length > 20000, source: 'user_paste', capturedAt: now, direction: null, matchScoreRaw: null,
      };
      await repo.saveJob(job);
      await repo.addEvent('job_imported', { id, title, company: job.company, via: 'cli' }, id);
      out({ ok: true, job: { jobId: id, title, company: job.company, salary: salaryDesc, city: job.city, isIntern: job.isIntern }, next: `做匹配：\`joa match run ${id}\`` });
      return;
    }
    throw new AppError('E_USAGE', '用法：joa jobs search ... | job show <jobId> | job add --file <文件> --title <名称>');
  },

  async job(pos, opt) { return commands.jobs(['jobs', ...pos.slice(1)], opt); },

  async match(pos, opt) {
    const sub = pos[1];
    const { ctx, repo, llm } = await openCtx();
    if (sub === 'run') {
      const jobId = pos[2];
      if (!jobId) throw new AppError('E_USAGE', '用法：joa match run <jobId> [--rules] [--force]');
      const force = opt.force === true;
      if (opt.rules === true) {
        const m = await wf.ruleBasedMatch(ctx, { jobId, force });
        out({ ok: true, engine: m.engine, match: compactMatch(m) }); return;
      }
      requireLlm(llm);
      const m = await wf.w4MatchJob(ctx, { jobId, force });
      out({ ok: true, engine: 'llm', match: compactMatch(m) });
      return;
    }
    if (sub === 'show') {
      const ms = await repo.listMatches({ jobId: pos[2] });
      if (!ms.length) throw new AppError('E_NOT_FOUND_OBJ', '这个岗位还没有匹配记录，先 `joa match run <jobId>`。');
      out({ ok: true, match: ms[0] });
      return;
    }
    if (sub === 'override') {
      const [jobId, idxRaw, rawStatus] = [pos[2], pos[3], pos[4]];
      if (!jobId || idxRaw == null || !rawStatus) throw new AppError('E_USAGE', '用法：joa match override <jobId> <条目序号> <满足|部分满足|缺口|还不知道> [--note 理由]');
      const map = { 满足: 'satisfied', 部分满足: 'partial', 缺口: 'gap', 还不知道: 'unknown' };
      const status = map[rawStatus] || rawStatus;
      const ms = await repo.listMatches({ jobId });
      if (!ms.length) throw new AppError('E_NOT_FOUND_OBJ', '这个岗位还没有匹配记录。');
      const updated = await wf.w4Override(ctx, { matchId: ms[0].id, itemIndex: Number(idxRaw), status, unknownReason: opt.reason, note: opt.note || '' });
      out({ ok: true, match: compactMatch(updated) });
      return;
    }
    throw new AppError('E_USAGE', '用法：joa match run <jobId> [--rules] | show <jobId> | override <jobId> <序号> <状态> [--note 理由]');
  },

  async resume(pos, opt) {
    const sub = pos[1];
    const { ctx, repo, llm } = await openCtx();
    if (sub === 'generate') {
      requireLlm(llm);
      let draft;
      if (opt.general === true) draft = await wf.w5TailorResume(ctx, { mode: 'general' });
      else {
        const jobId = opt.job || pos[2];
        if (!jobId) throw new AppError('E_USAGE', '用法：joa resume generate --job <jobId> 或 --general');
        draft = await wf.w5TailorResume(ctx, { jobId, mode: 'tailored' });
      }
      const saved = await wf.w5SaveResume(ctx, { draft });
      out({ ok: true, resume: { id: saved.id, title: saved.title, jobId: saved.jobId, mode: saved.mode, generatedAt: saved.generatedAt }, markdown: saved.markdown, next: `查看/导出：\`joa resume show ${saved.id}\`` });
      return;
    }
    if (sub === 'list') { out({ ok: true, resumes: (await repo.listResumes()).map((r) => ({ id: r.id, title: r.title, jobId: r.jobId, mode: r.mode, updatedAt: r.updatedAt })) }); return; }
    if (sub === 'show') {
      const r = await repo.getResume(pos[2]);
      if (!r) throw new AppError('E_NOT_FOUND_OBJ', '找不到这份简历。先用 `joa resume list` 看 id。');
      if (opt.raw === true) { process.stdout.write(`${r.markdown}\n`); return; }
      out({ ok: true, resume: { id: r.id, title: r.title, jobId: r.jobId, updatedAt: r.updatedAt }, markdown: r.markdown });
      return;
    }
    throw new AppError('E_USAGE', '用法：joa resume generate --job <jobId>|--general | list | show <id> [--raw]');
  },

  async apply(pos, opt) {
    const sub = pos[1];
    const { ctx, repo } = await openCtx();
    if (sub === 'add') {
      const jobId = pos[2];
      if (!jobId) throw new AppError('E_USAGE', '用法：joa apply add <jobId> [--status 建议投|暂缓|已投递|面试中|面试后|未通过|已放弃] [--note 备注]');
      const app = await wf.addApplication(ctx, { jobId, status: opt.status || '建议投', note: opt.note || '' });
      out({ ok: true, application: app });
      return;
    }
    if (sub === 'status') {
      const [id, status] = [pos[2], pos[3]];
      if (!id || !status) throw new AppError('E_USAGE', '用法：joa apply status <appId> <建议投|暂缓|已投递|面试中|面试后|未通过|已放弃> [--note 备注]');
      out({ ok: true, application: await wf.changeApplicationStatus(ctx, { id, status, note: opt.note || '' }) });
      return;
    }
    if (sub === 'list') {
      out({ ok: true, applications: await repo.listApplications(), statuses: C.APPLICATION_STATUS });
      return;
    }
    if (sub === 'remove') { await wf.removeApplication(ctx, { id: pos[2] }); out({ ok: true, removed: pos[2] }); return; }
    throw new AppError('E_USAGE', '用法：joa apply add <jobId> [--status] | status <appId> <状态> | list | remove <appId>');
  },

  async interview(pos, opt) {
    const sub = pos[1];
    const { ctx, repo, llm } = await openCtx();
    if (sub === 'prep') {
      requireLlm(llm);
      const jobId = opt.job || pos[2];
      if (!jobId) throw new AppError('E_USAGE', '用法：joa interview prep <jobId> [--app <appId>]');
      const rec = await wf.w6PrepInterview(ctx, { jobId, applicationId: opt.app || null, force: true });
      out({ ok: true, interview: { id: rec.id, jobId: rec.jobId, jobTitle: rec.jobTitle, company: rec.company }, plan: rec.plan });
      return;
    }
    if (sub === 'list') { out({ ok: true, interviews: (await repo.listInterviews()).map((x) => ({ id: x.id, jobId: x.jobId, jobTitle: x.jobTitle, company: x.company, hasPlan: !!x.plan, hasReview: !!x.review, suggestions: x.suggestions?.length || 0, updatedAt: x.updatedAt })) }); return; }
    if (sub === 'show') {
      const rec = await repo.getInterview(pos[2]);
      if (!rec) throw new AppError('E_NOT_FOUND_OBJ', '找不到这条面试记录。先用 `joa interview list` 看 id。');
      out({ ok: true, interview: rec });
      return;
    }
    if (sub === 'review') {
      requireLlm(llm);
      const id = opt.id || pos[2];
      if (!id) throw new AppError('E_USAGE', '用法：joa interview review <interviewId> [--questions-file f 或 --questions "..."] [--good ...] [--stuck ...] [--focus ...] [--result ...]');
      let questions = opt.questions || '';
      if (!questions && opt['questions-file']) questions = (await readAnyFile(opt['questions-file'])).text;
      const rec = await wf.w7SummarizeReview(ctx, { interviewId: id, review: { questions, answeredWell: opt.good || '', gotStuck: opt.stuck || '', interviewerFocus: opt.focus || '', result: opt.result || '' } });
      out({ ok: true, interviewId: rec.id, summary: rec.summary, suggestions: rec.suggestions, next: '对每条建议：`joa interview apply <interviewId> <suggestionId>` 采纳（写回档案），或 `joa interview ignore <interviewId> <suggestionId>` 忽略。' });
      return;
    }
    if (sub === 'apply') {
      const [id, sugId] = [opt.id || pos[2], opt.sug || pos[3]];
      if (!id || !sugId) throw new AppError('E_USAGE', '用法：joa interview apply <interviewId> <suggestionId>');
      const rec = await wf.applyReviewSuggestion(ctx, { interviewId: id, suggestionId: sugId });
      out({ ok: true, suggestions: rec.suggestions });
      return;
    }
    if (sub === 'ignore') {
      const [id, sugId] = [opt.id || pos[2], opt.sug || pos[3]];
      if (!id || !sugId) throw new AppError('E_USAGE', '用法：joa interview ignore <interviewId> <suggestionId>');
      const rec = await wf.ignoreReviewSuggestion(ctx, { interviewId: id, suggestionId: sugId });
      out({ ok: true, suggestions: rec.suggestions });
      return;
    }
    throw new AppError('E_USAGE', '用法：joa interview prep <jobId> | list | show <id> | review <id> ... | apply <id> <suggestionId> | ignore <id> <suggestionId>');
  },

  async export(opt) {
    const { ctx, repo } = await openCtx();
    const bundle = await wf.exportAll(ctx);
    const outDir = opt.out && opt.out !== true ? path.resolve(String(opt.out)) : path.join(HOME, 'exports');
    fs.mkdirSync(outDir, { recursive: true });
    const jsonPath = path.join(outDir, exportImport.EXPORT_JSON_NAME);
    const mdPath = path.join(outDir, exportImport.exportMarkdownName(bundle, new Date().toISOString().slice(0, 10)));
    fs.writeFileSync(jsonPath, exportImport.exportJsonText(bundle));
    fs.writeFileSync(mdPath, exportImport.buildExportMarkdown(bundle));
    await repo.addEvent('data_exported', { counts: bundle.counts, via: 'cli' });
    out({ ok: true, jsonPath, markdownPath: mdPath, counts: bundle.counts, next: 'JSON 文件可以在网页版「设置与数据 → 导入」里恢复；Markdown 是给人看的存档。导出包不含模型 Key。' });
  },

  async 'import-json'(pos) {
    const target = pos[1];
    if (!target) throw new AppError('E_USAGE', '用法：joa import-json <导出包.json>');
    const { ctx } = await openCtx();
    const text = fs.readFileSync(path.resolve(target), 'utf8');
    const r = await wf.importAll(ctx, text, { mode: 'replace' });
    out({ ok: true, imported: r, next: '已替换导入。运行 `joa status` 看当前进度。' });
  },

  async clear() {
    const { ctx } = await openCtx();
    await wf.clearAllData(ctx);
    try { fs.unlinkSync(DRAFTS_FILE); } catch { /* ignore */ }
    try { fs.unlinkSync(UPLOADS_FILE); } catch { /* ignore */ }
    out({ ok: true, cleared: true, note: '档案数据已清空（模型配置保留）。' });
  },
};

function maskConfig(cfg) {
  const key = String(cfg.apiKey || '');
  return {
    baseUrl: cfg.baseUrl || '',
    model: cfg.model || '',
    hasKey: !!key,
    apiKey: key ? `${key.slice(0, 4)}…${key.slice(-4)}` : '',
  };
}
function saveConfigPatch(opt) {
  const cur = readConfig();
  if ('provider' in opt && opt.provider !== true) {
    const id = String(opt.provider).toLowerCase();
    const found = providerList.find((p) => p.id === id);
    if (!found) throw new AppError('E_USAGE', `不认识的模型服务商「${opt.provider}」。目前支持一键填入：${providerList.map((p) => p.id).join('、') || 'deepseek'}；其它服务商请用 --base-url 与 --model 手动指定。`);
    cur.baseUrl = found.baseUrl;
    cur.model = found.defaultModel;
  }
  for (const [flag, key] of [['base-url', 'baseUrl'], ['model', 'model'], ['api-key', 'apiKey']]) {
    if (flag in opt && opt[flag] !== true) cur[key] = String(opt[flag]).trim();
  }
  writeConfig(cur);
  return cur;
}
function compactMatch(m) {
  return {
    id: m.id, jobId: m.jobId, engine: m.engine,
    verdict: {
      verdict: m.verdict.verdict, label: C.VERDICT_LABEL[m.verdict.verdict] || m.verdict.verdict,
      reasons: m.verdict.reasons, counts: m.verdict.counts,
    },
    overridden: m.overridden,
    items: (m.items || []).map((it, i) => ({
      index: i, requirement: it.requirement, status: it.status, isHard: it.isHard, core: it.core,
      reason: it.reason || '', unknownReason: it.unknownReason || '',
      evidence: (it.evidence || []).map((e) => e.quote),
    })),
    summary: m.summary,
  };
}

/* ---------------- 入口 ---------------- */
const { pos, opt } = parseArgs(process.argv.slice(2));
const cmd = pos[0] || 'help';

try {
  const fn = commands[cmd];
  if (!fn) throw new AppError('E_USAGE', `不认识的命令「${cmd}」。运行 \`joa help\` 看全部命令。`);
  await fn(pos, opt);
} catch (e) {
  if (e && e.name === 'ValidationError') {
    out({ ok: false, code: e.code || 'E_SCHEMA', error: e.message });
  } else if (e instanceof AppError || (e && e.code)) {
    out({ ok: false, code: e.code || 'E_ERROR', error: e.message || friendlyError(e) });
  } else {
    out({ ok: false, code: 'E_ERROR', error: e?.message || String(e) });
  }
  process.exitCode = 1;
}
