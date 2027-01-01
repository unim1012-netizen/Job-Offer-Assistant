// 统一仓库接口：个人模式（IndexedDB）与示例模式（内存）共用同一套方法
import { STORE_NAMES, SNAPSHOT_SOURCE, SCHEMA_VERSION } from '../shared/constants.js';
import { emptyProfile, defaultSettings, buildExport, DATA_KEYS } from '../core/schema.js';
import { nid, nowIso } from '../shared/util.js';
import { AppError } from '../llm/errors.js';

export class BaseRepo {
  constructor(backend, kind) {
    this.b = backend;
    this.kind = kind; // 'idb' | 'memory'
    this.snapshot = [];
  }

  setSnapshot(jobs) { this.snapshot = Array.isArray(jobs) ? jobs : []; }

  /* --- settings --- */
  async getSettings() {
    const s = await this.b.get('settings', 'settings');
    if (!s) return null;
    return { ...defaultSettings(), ...s, model: { ...defaultSettings().model, ...(s.model || {}) } };
  }
  async ensureSettings() {
    let s = await this.getSettings();
    if (!s) {
      s = { ...defaultSettings(), createdAt: nowIso(), updatedAt: nowIso() };
      await this.b.put('settings', s);
    }
    return s;
  }
  async saveSettings(patch) {
    const cur = (await this.getSettings()) || defaultSettings();
    const next = { ...cur, ...patch, model: { ...(cur.model || {}), ...((patch && patch.model) || {}) }, updatedAt: nowIso() };
    await this.b.put('settings', next);
    return next;
  }

  /* --- profile --- */
  async getProfile() {
    const p = await this.b.get('profile', 'profile');
    if (!p) return emptyProfile();
    return { ...emptyProfile(), ...p, preferences: { ...emptyProfile().preferences, ...(p.preferences || {}) } };
  }
  async saveProfile(profile) {
    const next = { ...emptyProfile(), ...profile, id: 'profile', schemaVersion: SCHEMA_VERSION, updatedAt: nowIso() };
    await this.b.put('profile', next);
    return next;
  }
  async updateProfile(patch) {
    const cur = await this.getProfile();
    const next = { ...cur, ...patch, preferences: { ...cur.preferences, ...((patch && patch.preferences) || {}) } };
    return this.saveProfile(next);
  }

  /* --- 通用集合 --- */
  async _list(store, sortKey = 'createdAt', asc = true) {
    const rows = await this.b.getAll(store);
    rows.sort((a, b) => {
      const x = a[sortKey] || ''; const y = b[sortKey] || '';
      return asc ? (x < y ? -1 : x > y ? 1 : 0) : (x > y ? -1 : x < y ? 1 : 0);
    });
    return rows;
  }
  async listExperiences() { return this._list('experiences', 'createdAt'); }
  async saveExperience(exp) { await this.b.put('experiences', exp); return exp; }
  async getExperience(id) { return this.b.get('experiences', id); }
  async deleteExperience(id) { return this.b.del('experiences', id); }

  async listCapabilities() { return this._list('capabilities', 'createdAt'); }
  async getCapability(id) { return this.b.get('capabilities', id); }
  async saveCapability(cap) { await this.b.put('capabilities', cap); return cap; }
  async deleteCapability(id) { return this.b.del('capabilities', id); }

  async listDirections() { return this._list('directions', 'createdAt'); }
  async getDirection(id) { return this.b.get('directions', id); }
  async saveDirection(d) { await this.b.put('directions', d); return d; }
  async deleteDirection(id) { return this.b.del('directions', id); }

  async listTargets() { return this._list('targets', 'createdAt'); }
  async getTarget(id) { return this.b.get('targets', id); }
  async getActiveTarget() {
    const all = await this.listTargets();
    return all.find((t) => t.active) || null;
  }
  async saveTarget(t) { await this.b.put('targets', t); return t; }

  async listJobs() { return this._list('jobs', 'capturedAt', false); }
  async getJob(id) { return this.b.get('jobs', id); }
  async saveJob(job) { await this.b.put('jobs', job); return job; }
  async deleteJob(id) { return this.b.del('jobs', id); }

  /** 清掉旧版静态快照写入的岗位（升级后不再展示静态岗位） */
  async removeSnapshotJobs() {
    const all = await this.b.getAll('jobs');
    let removed = 0;
    for (const j of all) {
      if (j.source === SNAPSHOT_SOURCE) { await this.b.del('jobs', j.id); removed += 1; }
    }
    return removed;
  }

  /** 把快照岗位写入 jobs 仓库（已有且版本一致则跳过） */
  async ensureSnapshotJobs() {
    if (!this.snapshot.length) return 0;
    const all = await this.b.getAll('jobs');
    const existing = all.filter((j) => j.source === SNAPSHOT_SOURCE);
    const ids = new Set(this.snapshot.map((j) => j.id || j.jobId));
    const existingIds = new Set(existing.map((j) => j.id));
    let changed = 0;
    if (existing.length !== ids.size) {
      for (const j of existing) if (!ids.has(j.id)) await this.b.del('jobs', j.id);
    }
    for (const j of this.snapshot) {
      const id = j.id || j.jobId;
      if (existingIds.has(id) && existing.length === ids.size) continue;
      const rec = {
        ...j, id, jobId: id, source: SNAPSHOT_SOURCE,
        jdSummary: j.jdSummary || String(j.jdText || '').replace(/\s+/g, ' ').slice(0, 90),
        jdTruncated: false, matchScoreRaw: null,
      };
      await this.b.put('jobs', rec);
      changed += 1;
    }
    return changed;
  }

  async listMatches({ jobId = null } = {}) {
    const rows = await this._list('matches', 'createdAt', false);
    return jobId ? rows.filter((m) => m.jobId === jobId) : rows;
  }
  async getMatch(id) { return this.b.get('matches', id); }
  async saveMatch(m) { await this.b.put('matches', m); return m; }
  async deleteMatch(id) { return this.b.del('matches', id); }

  async listResumes() { return this._list('resumes', 'createdAt', false); }
  async getResume(id) { return this.b.get('resumes', id); }
  async saveResume(r) { await this.b.put('resumes', r); return r; }
  async deleteResume(id) { return this.b.del('resumes', id); }

  async listApplications() { return this._list('applications', 'createdAt', false); }
  async getApplication(id) { return this.b.get('applications', id); }
  async saveApplication(a) { await this.b.put('applications', a); return a; }
  async deleteApplication(id) { return this.b.del('applications', id); }

  async listInterviews() { return this._list('interviews', 'createdAt', false); }
  async getInterview(id) { return this.b.get('interviews', id); }
  async saveInterview(x) { await this.b.put('interviews', x); return x; }
  async deleteInterview(id) { return this.b.del('interviews', id); }

  async addEvent(type, payload = {}, refId = null) {
    const evt = { id: nid('evt'), type, payload, refId, at: nowIso() };
    await this.b.put('events', evt);
    return evt;
  }
  async listEvents(limit = 30) {
    const rows = await this._list('events', 'at', false);
    return limit ? rows.slice(0, limit) : rows;
  }

  /* --- 整体导出 / 导入 / 清空 --- */
  async exportAll() {
    const data = {};
    for (const k of DATA_KEYS) data[k] = k === 'settings' || k === 'profile' ? await this.b.get(k, k) : await this.b.getAll(k);
    data.profile = data.profile || (await this.getProfile());
    return buildExport(data);
  }

  async importAll(migrated, { mode = 'replace' } = {}) {
    // 设置为“合并”：保留本机 Key，只更新非敏感字段
    const cur = (await this.getSettings()) || defaultSettings();
    const importedSettings = migrated.settings || defaultSettings();
    cur.onboarded = true;
    cur.model = { ...cur.model, baseUrl: cur.model.apiKey ? cur.model.baseUrl : (importedSettings.model?.baseUrl || cur.model.baseUrl), model: cur.model.apiKey ? cur.model.model : (importedSettings.model?.model || cur.model.model) };
    cur.updatedAt = nowIso();
    await this.b.put('settings', cur);
    await this.b.put('profile', { ...migrated.profile, id: 'profile' });
    for (const k of ['experiences', 'capabilities', 'directions', 'targets', 'matches', 'resumes', 'applications', 'interviews', 'events']) {
      if (mode === 'replace') await this.b.clear(k);
      for (const row of migrated[k] || []) await this.b.put(k, row);
    }
    // 岗位：旧版静态快照不导入，其余岗位（实时抓取 / 自己粘贴）一并恢复
    const importedUserJobs = (migrated.jobs || []).filter((j) => j.source !== SNAPSHOT_SOURCE);
    for (const j of importedUserJobs) await this.b.put('jobs', j);
    return true;
  }

  async clearAll({ keepSettings = true } = {}) {
    for (const k of ['experiences', 'capabilities', 'directions', 'targets', 'matches', 'resumes', 'applications', 'interviews', 'events', 'profile']) await this.b.clear(k);
    await this.b.clear('jobs');
    if (!keepSettings) await this.b.clear('settings');
    return true;
  }

  /** 本机统计（指标页用） */
  async stats() {
    const out = {};
    for (const k of ['experiences', 'capabilities', 'directions', 'targets', 'jobs', 'matches', 'resumes', 'applications', 'interviews', 'events']) out[k] = (await this.b.getAll(k)).length;
    return out;
  }
}

/* ---------- 内存后端（示例模式，不写 IndexedDB） ---------- */
export function memoryBackend(seed = {}) {
  const map = {};
  for (const s of STORE_NAMES) {
    map[s] = new Map();
    for (const row of seed[s] || []) map[s].set(row.id, JSON.parse(JSON.stringify(row)));
  }
  return {
    getAll: async (store) => [...map[store].values()].map((x) => JSON.parse(JSON.stringify(x))),
    get: async (store, id) => (map[store].has(id) ? JSON.parse(JSON.stringify(map[store].get(id))) : null),
    put: async (store, obj) => { map[store].set(obj.id, JSON.parse(JSON.stringify(obj))); return obj; },
    del: async (store, id) => { map[store].delete(id); return true; },
    clear: async (store) => { map[store].clear(); return true; },
  };
}

export function createMemoryRepo(seed) { return new BaseRepo(memoryBackend(seed), 'memory'); }

export async function createIdbRepo(db) {
  const { idbBackend } = await import('./db.js');
  return new BaseRepo(idbBackend(db), 'idb');
}
