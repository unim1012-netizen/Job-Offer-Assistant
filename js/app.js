// 应用单例：模式（个人 / 示例）、仓库、模型客户端、弹窗与确认、侧栏上下文
import { LlmClient, hostOf, normalizeEndpoint } from './llm/client.js';
import { AppError, friendlyError } from './llm/errors.js';
import { openModal, toast, esc } from './ui/dom.js';
import { MODES, CONSENT_KEY, MODE_KEY, PENDING_RESUME_KEY, COPY } from './shared/constants.js';
import { nowIso } from './shared/util.js';
import { openIdb } from './store/db.js';
import { createIdbRepo, createMemoryRepo } from './store/repo.js';
import { buildDemoData } from './data/demo.js';
import * as workflows from './core/workflows.js';

export const App = {
  mode: MODES.PERSONAL,
  personal: null,
  demo: null,
  repo: null,
  settings: null,
  snapshotMeta: null,
  llm: new LlmClient(),
  consentHost: '',
  badges: { profile: 0 },
  pendingResume: null,
  sidebar: { open: false, messages: [], busy: false, input: '' },
  booted: false,

  get ctx() { return { repo: this.repo, llm: this.llm, now: nowIso }; },
  wf() { return workflows; },

  async boot() {
    // 1) 载入静态快照
    let snap;
    try {
      const res = await fetch('data/snapshot_2026-12-18.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      snap = await res.json();
    } catch (e) {
      throw new AppError('E_STORAGE', `读取快照数据集失败（${e.message}）。请通过本地静态服务器打开页面，例如在项目目录运行 python3 -m http.server 5173。`);
    }
    const { validateSnapshot } = await import('./core/validators.js');
    const valid = validateSnapshot(snap);
    this.snapshotMeta = { datasetId: valid.datasetId, capturedAt: valid.capturedAt, count: valid.jobs.length };
    const jobs = valid.jobs.map((j) => ({ ...j, id: j.jobId }));

    // 2) 个人仓库（IndexedDB）
    const db = await openIdb();
    this.personal = await createIdbRepo(db);
    this.personal.setSnapshot(jobs);
    await this.personal.ensureSettings();
    await this.personal.ensureSnapshotJobs();

    // 3) 示例仓库（内存，独立 demo_ 数据；不写 IndexedDB）
    this.demo = createMemoryRepo(buildDemoData());

    // 4) 模式
    let mode = MODES.PERSONAL;
    try { if (sessionStorage.getItem(MODE_KEY) === MODES.DEMO) mode = MODES.DEMO; } catch { /* ignore */ }
    try { this.consentHost = sessionStorage.getItem(CONSENT_KEY) || ''; } catch { this.consentHost = ''; }
    try { const pd = sessionStorage.getItem(PENDING_RESUME_KEY); if (pd) this.pendingResume = JSON.parse(pd); } catch { this.pendingResume = null; }
    await this.applyMode(mode);
    await this.updateBadges();
    this.booted = true;
  },

  async applyMode(mode) {
    this.mode = mode === MODES.DEMO ? MODES.DEMO : MODES.PERSONAL;
    this.repo = this.mode === MODES.DEMO ? this.demo : this.personal;
    this.settings = await this.repo.ensureSettings();
    this.llm.configure(this.mode === MODES.DEMO ? null : this.settings.model);
    try { sessionStorage.setItem(MODE_KEY, this.mode); } catch { /* ignore */ }
    document.body.dataset.mode = this.mode;
  },

  async enterDemo() {
    await this.applyMode(MODES.DEMO);
    await this.demo.addEvent('demo_entered', {});
    toast('已进入示例模式：接下来看到的是虚构示例', 'ok');
    this.nav('#/home');
  },

  async exitDemo() {
    await this.applyMode(MODES.PERSONAL);
    toast('已回到你自己的档案', 'ok');
    this.nav(this.settings.onboarded ? '#/home' : '#/onboarding');
  },

  async updateBadges() {
    try {
      const caps = await this.repo.listCapabilities();
      this.badges.profile = caps.filter((c) => c.status === 'pending').length;
    } catch { this.badges.profile = 0; }
    const p = document.querySelector('.nav a[href="#/profile"]');
    if (p) p.classList.toggle('needs-attn', this.badges.profile > 0);
  },

  nav(hash) {
    if (location.hash === hash) this.rerender();
    else location.hash = hash;
  },

  rerender() { window.dispatchEvent(new CustomEvent('joa:rerender')); },

  isDemo() { return this.mode === MODES.DEMO; },

  /** 示例模式只读：写操作前调用；返回 false 表示应中止 */
  requirePersonal(msg) {
    if (!this.isDemo()) return true;
    toast(msg || '示例模式只看不写。配置你自己的 Key 并切回「我的档案」后可用。', 'warn');
    return false;
  },

  /** 需要模型：没配 Key 时引导去设置页 */
  requireModel() {
    if (this.isDemo()) { toast('示例模式不调用模型。到「设置与数据」配置你自己的 Key 后可用。', 'warn'); return false; }
    if (!this.llm.configured) {
      toast('还没有配置模型 Key：去「设置与数据」填一个 OpenAI 兼容的 Key、模型名和 Base URL。', 'warn');
      this.nav('#/settings');
      return false;
    }
    return true;
  },

  /** 首次向某个 host 发送片段前的确认（每个会话一次） */
  async ensureConsent() {
    if (!this.llm.configured) { toast('还没有配置模型 Key。', 'warn'); return false; }
    const host = hostOf(this.settings.model.baseUrl);
    if (!host) { toast('Base URL 格式不对，请到设置里检查。', 'err'); return false; }
    if (this.consentHost === host) return true;
    return new Promise((resolve) => {
      let done = false;
      const m = openModal({
        title: '要不要把片段发给模型服务商？',
        body: `<p style="font-size:13.5px">点击「发送」后，<b>本次任务相关的片段</b>（例如你的经历要点、目标偏好、JD 文本）会发送到：</p>
          <p class="mono note-box">${esc(host)}</p>
          <p style="font-size:13px;color:var(--muted)">模型：${esc(this.settings.model.model || '—')} · 使用你填在本机的 Key。除了这个地址，应用不会把你的片段发给任何其它服务器（静态文件本身可以从任意静态托管加载）。</p>
          <p style="font-size:13px;color:var(--muted)">本次会话内不再重复询问；刷新页面后会重新确认。</p>`,
        actions: [
          { label: '取消', kind: 'ghost', onClick: (close) => { done = true; close(); resolve(false); } },
          {
            label: '发送', kind: 'primary',
            onClick: (close) => {
              done = true; this.consentHost = host;
              try { sessionStorage.setItem(CONSENT_KEY, host); } catch { /* ignore */ }
              close(); resolve(true);
            },
          },
        ],
        onClose: () => { if (!done) resolve(false); },
      });
    });
  },

  /** 统一的任务执行包装：按钮 loading、错误 toast、结束后刷新页面 */
  async run(btn, fn, { silent = false, refresh = true } = {}) {
    if (btn) { btn.classList.add('loading'); btn.disabled = true; }
    try {
      const r = await fn();
      if (refresh) { await this.updateBadges(); this.rerender(); }
      return r;
    } catch (e) {
      console.error(e);
      if (!silent) toast(friendlyError(e), 'err');
      return undefined;
    } finally {
      if (btn) { btn.classList.remove('loading'); btn.disabled = false; }
    }
  },

  async saveModelSettings({ baseUrl, apiKey, model }) {
    const cur = await this.repo.getSettings();
    const nextModel = {
      baseUrl: String(baseUrl || '').trim(),
      model: String(model || '').trim(),
      apiKey: apiKey ? String(apiKey).trim() : (cur.model?.apiKey || ''),
    };
    const next = await this.repo.saveSettings({ model: nextModel });
    this.settings = next;
    this.llm.configure(next.model);
    return next;
  },

  setPendingResume(draft) {
    this.pendingResume = draft;
    try { sessionStorage.setItem(PENDING_RESUME_KEY, JSON.stringify(draft)); } catch { /* ignore */ }
  },
  clearPendingResume() {
    this.pendingResume = null;
    try { sessionStorage.removeItem(PENDING_RESUME_KEY); } catch { /* ignore */ }
  },

  /* 定稿文案 */
  COPY, normalizeEndpoint,
};

export default App;
