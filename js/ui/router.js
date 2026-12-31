// hash 路由 + 顶栏
import App from '../app.js';
import { esc, toast } from './dom.js';
import { renderSidebar, toggleSidebar } from './sidebar.js';
import { friendlyError } from '../llm/errors.js';
import { COPY, MODES } from '../shared/constants.js';

const NAV = [
  ['#/home', '工作台'], ['#/profile', '我的档案'], ['#/direction', '方向与目标'], ['#/jobs', '岗位'],
  ['#/resume', '简历'], ['#/applications', '投递计划'], ['#/interview', '面试'], ['#/settings', '设置与数据'],
];

const ROUTES = [
  { re: /^\/$/, nav: '#/home', load: () => import('./pages/home.js') },
  { re: /^\/onboarding$/, nav: null, load: () => import('./pages/onboarding.js') },
  { re: /^\/home$/, nav: '#/home', load: () => import('./pages/home.js') },
  { re: /^\/profile$/, nav: '#/profile', load: () => import('./pages/profile.js'), sidebarMode: 'build' },
  { re: /^\/direction$/, nav: '#/direction', load: () => import('./pages/direction.js') },
  { re: /^\/jobs$/, nav: '#/jobs', load: () => import('./pages/jobs.js') },
  { re: /^\/jobs\/import$/, nav: '#/jobs', load: () => import('./pages/jobImport.js') },
  { re: /^\/jobs\/([^/]+)$/, keys: ['id'], nav: '#/jobs', load: () => import('./pages/jobDetail.js') },
  { re: /^\/resume$/, nav: '#/resume', load: () => import('./pages/resume.js') },
  { re: /^\/resume\/([^/]+)$/, keys: ['id'], nav: '#/resume', load: () => import('./pages/resume.js') },
  { re: /^\/applications$/, nav: '#/applications', load: () => import('./pages/applications.js') },
  { re: /^\/interview$/, nav: '#/interview', load: () => import('./pages/interview.js') },
  { re: /^\/interview\/([^/]+)$/, keys: ['id'], nav: '#/interview', load: () => import('./pages/interview.js') },
  { re: /^\/settings$/, nav: '#/settings', load: () => import('./pages/settings.js') },
  { re: /^\/offer$/, nav: null, load: () => import('./pages/offer.js') },
];

export function parseHash() {
  let raw = location.hash.replace(/^#/, '');
  if (!raw || raw === '/') raw = '/';
  try { raw = decodeURIComponent(raw); } catch { /* keep */ }
  return raw;
}

function matchRoute(path) {
  for (const r of ROUTES) {
    const m = path.match(r.re);
    if (!m) continue;
    const params = {};
    (r.keys || []).forEach((k, i) => { params[k] = m[i + 1]; });
    return { route: r, params };
  }
  return null;
}

export function renderTopbar() {
  const slot = document.getElementById('topbar-slot');
  if (!slot) return;
  const demo = App.isDemo();
  const modeLabel = demo ? '虚构示例' : '仅本机 · 无账号';
  slot.innerHTML = `<header class="topbar"><div class="topbar-inner">
    <a class="brand" href="#/home" aria-label="求职助手">
      <svg viewBox="0 0 64 64" aria-hidden="true"><rect x="4" y="4" width="56" height="56" rx="15" fill="#4f63d2"/><path d="M18 24h28v6H18zM18 34h18v6H18z" fill="#fff"/><circle cx="45" cy="42" r="7" fill="#f4d089"/><path d="M42 42l2.2 2.2L48 40" stroke="#3b4db4" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>
      <span>求职助手<small>Job-Offer-Assistant</small></span>
    </a>
    <nav class="nav" aria-label="主导航">
      ${NAV.map(([href, label]) => `<a href="${href}" data-href="${href}">${esc(label)}<span class="nav-dot"></span></a>`).join('')}
    </nav>
    <div class="topbar-actions">
      <span class="badge ${demo ? 'badge-hold' : 'badge-satisfied'}" title="${demo ? COPY.demoBanner : COPY.privacyHome}">${esc(modeLabel)}</span>
      ${demo ? '<button class="btn btn-ghost btn-sm" id="btn-exit-demo" type="button">回到我的档案</button>' : ''}
      <button class="btn btn-ghost btn-sm" id="btn-agent" type="button" title="打开 / 收起右侧 Agent">Agent</button>
    </div>
  </div></header>`;
  slot.querySelector('#btn-agent').addEventListener('click', () => toggleSidebar());
  const ex = slot.querySelector('#btn-exit-demo');
  if (ex) ex.addEventListener('click', async () => { await App.exitDemo(); });
  setActiveNav();
}

export function setActiveNav(navHash) {
  const cur = navHash ?? App.currentNav ?? null;
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.href === cur));
}

let resolving = false;
export async function resolve() {
  if (resolving) return;
  resolving = true;
  const view = document.getElementById('view');
  renderTopbar();
  const path = parseHash();
  const matched = matchRoute(path);

  // 首次使用：未完成引导 → 去 onboarding（示例模式除外）
  if (!App.isDemo() && !App.settings?.onboarded && path !== '/onboarding' && path !== '/offer') {
    resolving = false;
    location.hash = '#/onboarding';
    return;
  }
  if (!matched) {
    view.innerHTML = `<div class="card"><h2>没有这个页面</h2><p class="muted">地址 <span class="mono">#${esc(path)}</span> 找不到对应页面。</p><p><a class="btn btn-ghost btn-sm" href="#/home">回到工作台</a></p></div>`;
    App.currentNav = null; setActiveNav(null);
    resolving = false;
    return;
  }
  App.currentNav = matched.route.nav;
  setActiveNav();
  if (!view.dataset.first) view.innerHTML = '<div class="boot"><p>正在打开…</p></div>';
  try {
    const mod = await matched.route.load();
    const page = await mod.render(matched.params, App);
    document.title = `${page.title ? `${page.title} · ` : ''}求职助手 Job-Offer-Assistant`;
    view.innerHTML = page.html || '';
    App.sidebar.mode = matched.route.sidebarMode || 'explain';
    App.sidebar.ctx = page.sidebarCtx || { title: page.title, data: {} };
    if (page.mount) await page.mount(view, App);
    renderSidebar();
    window.scrollTo(0, 0);
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="card"><h2>这个页面没能打开</h2><p class="muted">${esc(friendlyError(e))}</p><p><a class="btn btn-ghost btn-sm" href="#/home">回到工作台</a></p></div>`;
  }
  resolving = false;
}

export function startRouter() {
  renderTopbar();
  window.addEventListener('hashchange', () => resolve());
  window.addEventListener('joa:rerender', () => resolve());
  resolve();
}
