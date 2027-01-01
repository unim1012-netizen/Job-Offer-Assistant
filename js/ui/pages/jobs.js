// 岗位列表：按求职意向调用本机抓取服务获取最新岗位，也可以粘贴自己看到的 JD
import { esc, toast } from '../dom.js';
import { filterJobs, salaryRank } from '../../core/rules.js';
import { jobCardHtml, emptyState } from '../components.js';
import { COPY } from '../../shared/constants.js';
import { getCrawlerStatus, openCrawlerLogin, startCrawl, getCrawlTask } from '../../core/crawlerClient.js';

const state = { q: null, city: '', dailyMin: '', onlyIntern: false, sort: 'smart', inited: false };
const crawl = {
  status: null,        // { connected, available, cdpReady, message }
  checking: false,
  intent: null,        // 当前求职意向：{ keywords, city, minDaily, workTypes, excludeKeywords }
  pages: 1,
  detail: true,
  running: false,
  polling: false,
  taskId: null,
  message: '',
  lastShown: '',
  doneCount: 0,
};

function isJobsRoute() { return (location.hash || '').startsWith('#/jobs'); }

function readIntent(target, profile) {
  const p = target?.preferences || profile?.preferences || {};
  const rawKws = (target?.keywords?.length ? target.keywords : (p.roleKeywords || []));
  const keywords = [...new Set(rawKws.map((s) => String(s || '').trim()).filter(Boolean))].slice(0, 4);
  const city = String((p.city || [])[0] || '').trim();
  const minDaily = p.dailyMin != null && p.dailyMin !== '' && !Number.isNaN(Number(p.dailyMin)) ? Number(p.dailyMin) : 0;
  const excludeKeywords = (p.excludeKeywords || []).map((s) => String(s || '').trim()).filter(Boolean);
  return { keywords, city, minDaily, workTypes: p.workTypes || [], excludeKeywords, targetTitle: target?.directionTitle || target?.title || '' };
}

async function checkStatus(force = false) {
  if (crawl.checking && !force) return;
  crawl.checking = true;
  try { crawl.status = await getCrawlerStatus(); }
  catch { crawl.status = { ok: false, connected: false, available: false, cdpReady: false, message: '没有连接到本机抓取服务。' }; }
  crawl.checking = false;
}

async function pollTask(App) {
  if (crawl.polling) return;
  crawl.polling = true;
  try {
    while (crawl.running && crawl.taskId) {
      let t;
      try { t = await getCrawlTask(crawl.taskId); }
      catch (err) {
        crawl.running = false;
        crawl.message = err?.message || '查询抓取进度失败，请重试。';
        toast(crawl.message, 'err');
        if (isJobsRoute()) App.rerender();
        break;
      }
      crawl.message = t.message || crawl.message;
      if (t.state === 'done') {
        const jobs = (t.jobs || []).map((j) => ({ ...j, id: j.jobId, jobId: j.jobId }));
        for (const j of jobs) await App.repo.saveJob(j);
        await App.repo.addEvent('job_imported', { count: jobs.length, source: 'live_crawl', keywords: t.params?.keywords || [] }, jobs[0]?.id || null);
        crawl.running = false;
        crawl.doneCount = jobs.length;
        crawl.taskId = null;
        crawl.message = t.message || `抓取完成：共 ${jobs.length} 个岗位，已保存到下面列表。`;
        toast(crawl.message, 'ok');
        try { crawl.status = await getCrawlerStatus(); } catch { /* 保持原状态 */ }
        if (isJobsRoute()) App.rerender();
        break;
      }
      if (t.state === 'error') {
        crawl.running = false;
        crawl.taskId = null;
        crawl.message = t.message || '抓取失败。';
        toast(crawl.message, 'err');
        if (isJobsRoute()) App.rerender();
        break;
      }
      if (crawl.message !== crawl.lastShown) {
        crawl.lastShown = crawl.message;
        if (isJobsRoute()) App.rerender();
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  } finally {
    crawl.polling = false;
  }
}

function intentLineHtml(intent) {
  const bits = [];
  bits.push(`关键词：<b>${intent.keywords.length ? intent.keywords.map(esc).join('、') : '未设置'}</b>`);
  bits.push(`城市：<b>${intent.city ? esc(intent.city) : '未设置'}</b>`);
  if (intent.minDaily) bits.push(`实习日薪 ≥ <b>${intent.minDaily}</b> 元/天`);
  if (intent.excludeKeywords.length) bits.push(`排除：<b>${intent.excludeKeywords.map(esc).join('、')}</b>`);
  return bits.join(' · ');
}

function crawlPanelHtml(App, intent) {
  const st = crawl.status;
  const connected = !!st?.connected;
  const available = !!(st?.connected && st?.available);
  const localPage = ['127.0.0.1', 'localhost'].includes(location.hostname);
  const onlinePage = /^https?:$/.test(location.protocol) && !localPage;
  const ready = intent.keywords.length > 0 && intent.city.length > 0;
  const badge = crawl.checking || (!st && !crawl.checking)
    ? '<span class="badge badge-unknown">正在检查本机服务…</span>'
    : available
      ? (st.cdpReady ? '<span class="badge badge-satisfied">本机抓取服务已连接</span>' : '<span class="badge badge-partial">已连接 · 待打开专用浏览器</span>')
      : connected
        ? '<span class="badge badge-partial">已连接 · 抓取工具未就绪</span>'
        : onlinePage
          ? '<span class="badge badge-partial">当前是在线版 · 抓取请打开本地版</span>'
          : '<span class="badge badge-unknown">未连接本机服务</span>';

  let setupBox = '';
  if (connected && !available) {
    setupBox = `<div class="note-box small" style="margin-top:10px"><b>抓取工具没有找到。</b>${esc(st?.message || '请确认项目文件夹里的「11_岗位抓取服务」完整存在。')} 也可以先点右上角「粘贴一个 JD」手动加岗位。</div>`;
  } else if (!connected && !crawl.checking && onlinePage) {
    setupBox = `<div class="note-box" style="margin-top:10px;border-color:var(--accent-line)">
      <b>当前打开的是在线网页版，抓取工具在你自己的电脑上，在线版访问不到它。</b>
      <ol style="margin:6px 0 0;padding-left:20px">
        <li>打开项目文件夹里的「08_Demo源代码」，双击 <b>「启动 Demo.command」</b>，保持弹出的终端窗口开着。</li>
        <li>点下面的「打开本地版岗位页」。地址栏变成 <span class="mono">http://127.0.0.1:5174</span> 后，这里会显示「本机抓取服务已连接」，再点「按意向抓取岗位」。</li>
      </ol>
      <div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap">
        <a class="btn btn-primary btn-sm" href="http://127.0.0.1:5174/index.html#/jobs">打开本地版岗位页</a>
        <a class="btn btn-ghost btn-sm" href="http://127.0.0.1:5175/index.html#/jobs">5174 被占用时点这里</a>
      </div>
      <div class="small muted" style="margin-top:6px">本地版和在线版是同一份代码；只有本地版能调用抓取服务。打开本地版后即可继续用你的求职意向抓取。</div>
    </div>`;
  } else if (!connected && !crawl.checking) {
    setupBox = `<div class="note-box small" style="margin-top:10px">
      <b>这个页面没有连接上抓取服务。</b>请确认你是双击 <b>「启动 Demo.command」</b> 打开的本地页面，并且终端窗口还开着。
      <div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap">
        <a class="btn btn-primary btn-sm" href="http://127.0.0.1:5174/index.html#/jobs">重新打开本地版岗位页</a>
        <button class="btn btn-ghost btn-sm" id="jc-refresh-inline" type="button">重新检查连接</button>
      </div>
      <div class="small muted" style="margin-top:6px">如果 5174 端口被占用，启动窗口里会显示另一个端口，按窗口里显示的地址打开即可。</div>
    </div>`;
  } else if (available && !st.cdpReady) {
    setupBox = `<div class="note-box small" style="margin-top:10px"><b>第一次抓取前：</b>点「打开专用浏览器登录」，在弹出的浏览器窗口里登录 BOSS 直聘；登录后不用关窗口，回到这里点「按意向抓取岗位」。</div>`;
  }

  return `<div class="card" id="jc-card">
    <div class="row between top">
      <div>
        <h2 style="margin:0">按求职意向抓取最新岗位</h2>
        <div class="sub" style="margin-top:4px">从「方向与目标」里读取你的关键词和城市，调用本机抓取服务到 BOSS 直聘获取在招岗位；抓到的岗位会直接保存到下面的列表。</div>
      </div>
      <div>${badge}</div>
    </div>
    <div class="note-box small" style="margin-top:10px">
      <b>本次抓取条件：</b>${intentLineHtml(intent)}
      ${!ready ? `<div style="margin-top:6px;color:var(--warn)"><b>还差求职意向：</b>${!intent.keywords.length ? '没有关键词' : ''}${!intent.keywords.length && !intent.city.length ? '、' : ''}${!intent.city.length ? '没有城市' : ''}。请先到 <a href="#/direction">方向与目标</a> 设置关键词和城市（或在「我的档案 → 偏好与约束」填写）。</div>` : ''}
    </div>
    ${setupBox}
    <div class="row" style="margin-top:12px;gap:10px;flex-wrap:wrap;align-items:flex-end">
      <div class="field" style="width:130px"><label>抓取页数</label><select id="jc-pages" ${crawl.running ? 'disabled' : ''}><option value="1" ${crawl.pages === 1 ? 'selected' : ''}>1 页（约 15–30 条）</option><option value="2" ${crawl.pages === 2 ? 'selected' : ''}>2 页</option><option value="3" ${crawl.pages === 3 ? 'selected' : ''}>3 页</option></select></div>
      <div class="field" style="width:auto"><label>&nbsp;</label><label class="small" style="display:inline-flex;gap:6px;align-items:center;margin:0;height:34px"><input type="checkbox" id="jc-detail" ${crawl.detail ? 'checked' : ''} ${crawl.running ? 'disabled' : ''}>抓取 JD 详情（更准，耗时更久）</label></div>
      <button class="btn btn-primary" id="jc-start" type="button" ${(!available || !ready || crawl.running) ? 'disabled' : ''}>${crawl.running ? '正在抓取…' : '按意向抓取岗位'}</button>
      <button class="btn btn-ghost" id="jc-login" type="button" ${(!available || crawl.running) ? 'disabled' : ''}>打开专用浏览器登录</button>
      <button class="btn btn-quiet" id="jc-refresh" type="button" ${crawl.running ? 'disabled' : ''}>重新检查连接</button>
    </div>
    <div class="small muted" style="margin-top:8px">勾选「抓取 JD 详情」时每个关键词约 2–8 分钟（岗位多时更久），抓到的 JD 可以直接用于匹配；不勾选只抓岗位列表，几十秒完成，但打开岗位后需要自己补 JD。抓取时请保持本页面打开，进度会显示在下面。</div>
    ${crawl.running ? `<div class="note-box" style="margin-top:10px" id="jc-progress"><b>正在抓取：</b>${esc(crawl.message || '任务已启动…')}<div class="small muted" style="margin-top:4px">请保持页面打开；抓到后会提示并自动存入下面列表。</div></div>` : ''}
    ${!crawl.running && crawl.message ? `<div class="small muted" style="margin-top:8px" id="jc-last-msg">${esc(crawl.message)}</div>` : ''}
  </div>`;
}

export async function render(_params, App) {
  const repo = App.repo;
  const [allJobs, matches, target, apps, profile] = await Promise.all([
    repo.listJobs(), repo.listMatches(), repo.getActiveTarget(), repo.listApplications(), repo.getProfile(),
  ]);
  const jobs = App.isDemo() ? allJobs : allJobs.filter((j) => j.source !== 'snapshot_boss_2026-12-18');
  const matchByJob = {};
  for (const m of matches) if (!matchByJob[m.jobId]) matchByJob[m.jobId] = m; // listMatches 已按时间倒序
  const appByJob = Object.fromEntries(apps.map((a) => [a.jobId, a]));

  if (!state.inited) {
    state.inited = true;
    state.q = '';
    state.city = target?.preferences?.city?.[0] || '';
    state.dailyMin = target?.preferences?.dailyMin != null ? String(target.preferences.dailyMin) : '';
    state.onlyIntern = (target?.preferences?.workTypes || []).includes('实习');
  }

  const intent = readIntent(target, profile);
  crawl.intent = intent;

  const filtered = filterJobs(jobs, { q: state.q || '', city: state.city, dailyMin: state.dailyMin, onlyIntern: state.onlyIntern, sort: state.sort === 'salary' ? 'salary' : undefined });
  const order = { apply: 0, hold: 1, skip: 2 };
  const list = [...filtered].sort((a, b) => {
    const ma = matchByJob[a.id]?.verdict?.verdict; const mb = matchByJob[b.id]?.verdict?.verdict;
    const d = (ma != null ? order[ma] : 3) - (mb != null ? order[mb] : 3);
    if (d) return d;
    if (state.sort === 'smart') return salaryRank(b) - salaryRank(a);
    return 0;
  });
  const liveCount = jobs.filter((j) => j.source === 'live_boss_crawl').length;
  const pastedCount = jobs.filter((j) => j.source !== 'live_boss_crawl' && j.source !== 'demo_fictional').length;
  const countText = App.isDemo()
    ? '3 个虚构示例岗位'
    : `共 ${jobs.length} 个（实时抓取 ${liveCount} + 你粘贴的 ${pastedCount}）`;

  const html = `
  ${App.isDemo() ? '<div class="banner banner-demo"><b>示例模式：</b>这里只有 3 个虚构岗位，用来演示匹配、简历、投递和面试复盘；可以随便点，不会写入你的档案，也不会调用模型。</div>' : ''}
  <div class="page-head">
    <div><h1>岗位</h1><div class="sub">${App.isDemo() ? '虚构示例岗位' : countText}</div></div>
    <div class="actions"><a class="btn" href="#/jobs/import">＋ 粘贴一个 JD</a></div>
  </div>
  ${App.isDemo() ? '' : crawlPanelHtml(App, intent)}
  ${App.isDemo() ? '' : `<div class="banner banner-info">看到别的平台或内推群里的岗位，可以点「粘贴一个 JD」加进来，和抓取到的岗位一样做筛选、匹配、简历和投递记录。</div>`}

  <div class="card tight">
    <div class="row" style="gap:10px;align-items:flex-end">
      <div class="field" style="flex:1;min-width:180px"><label>关键词（岗位 / 公司 / JD 正文）</label><input type="search" id="jf-q" value="${esc(state.q || '')}" placeholder="例如：AI 产品、Agent、评测"></div>
      <div class="field" style="width:130px"><label>城市</label><input type="text" id="jf-city" value="${esc(state.city)}" placeholder="上海"></div>
      <div class="field" style="width:140px"><label>日薪 ≥（元/天）</label><input type="number" id="jf-daily" value="${esc(state.dailyMin)}" placeholder="200"></div>
      <div class="field" style="width:120px"><label>排序</label><select id="jf-sort"><option value="smart" ${state.sort === 'smart' ? 'selected' : ''}>建议优先</option><option value="salary" ${state.sort === 'salary' ? 'selected' : ''}>日薪从高到低</option></select></div>
      <div class="field" style="width:auto"><label>&nbsp;</label><label class="small" style="display:inline-flex;gap:6px;align-items:center;margin:0"><input type="checkbox" id="jf-intern" ${state.onlyIntern ? 'checked' : ''}>只看实习</label></div>
    </div>
    <div class="row" style="margin-top:10px">
      <button class="btn btn-sm" id="jf-apply" type="button">筛选</button>
      ${target ? '<button class="btn btn-ghost btn-sm" id="jf-target" type="button">用当前目标预筛</button>' : ''}
      <button class="btn btn-ghost btn-sm" id="jf-reset" type="button">重置</button>
    </div>
  </div>

  <div class="row between" style="margin:6px 0 12px"><div class="small muted">符合条件 <b>${list.length}</b> / ${jobs.length} 个岗位${state.q ? ` · 关键词「${esc(state.q)}」` : ''}</div>
  <div class="small muted">匹配结论在你点开某个岗位后才生成，一次只处理当前这一个岗位。</div></div>

  ${list.length ? `<div class="grid-2">${list.map((j) => {
    const m = matchByJob[j.id];
    const app = appByJob[j.id];
    return `<div>${jobCardHtml(j, { match: m })}${app ? `<div class="small muted" style="margin-top:5px">投递计划：<b>${esc(app.status)}</b></div>` : ''}</div>`;
  }).join('')}</div>` : `<div class="card flat">${emptyState(
    jobs.length ? '没有符合条件的岗位' : '还没有岗位',
    jobs.length
      ? (state.q || state.city || state.dailyMin || state.onlyIntern ? '放宽筛选条件，或者粘贴一个你看到的 JD。' : COPY.emptyJobs)
      : (App.isDemo() ? '示例岗位暂时不可用。' : '点上方「按意向抓取岗位」获取最新岗位，或者粘贴一个你自己看到的 JD。'),
    App.isDemo() ? '' : '<a class="btn btn-sm" href="#/jobs/import">粘贴 JD</a>'
  )}</div>`}`;

  return {
    title: '岗位',
    html,
    sidebarCtx: { title: '岗位', data: { total: jobs.length, live: liveCount, pasted: pastedCount, filtered: list.length, filters: { ...state }, target: target?.directionTitle || null, top: list.slice(0, 5).map((j) => `${j.company || ''}·${j.title}`) } },
    mount(root) {
      if (!App.isDemo() && crawl.status === null && !crawl.checking) {
        crawl.checking = true;
        checkStatus(true).then(() => { if (isJobsRoute()) App.rerender(); });
      }
      if (!App.isDemo() && crawl.running && crawl.taskId && !crawl.polling) pollTask(App);

      const read = () => {
        state.q = root.querySelector('#jf-q').value.trim();
        state.city = root.querySelector('#jf-city').value.trim();
        state.dailyMin = root.querySelector('#jf-daily').value.trim();
        state.onlyIntern = root.querySelector('#jf-intern').checked;
        state.sort = root.querySelector('#jf-sort').value;
      };
      root.querySelector('#jf-apply').addEventListener('click', () => { read(); App.rerender(); });
      root.querySelector('#jf-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { read(); App.rerender(); } });
      root.querySelector('#jf-reset').addEventListener('click', () => { Object.assign(state, { q: '', city: '', dailyMin: '', onlyIntern: false, sort: 'smart' }); App.rerender(); });
      root.querySelector('#jf-target')?.addEventListener('click', () => {
        const p = target?.preferences || {};
        state.q = (target?.keywords || [])[0] || '';
        state.city = (p.city || [])[0] || '';
        state.dailyMin = p.dailyMin != null ? String(p.dailyMin) : '';
        state.onlyIntern = (p.workTypes || []).includes('实习');
        toast('已按当前目标预筛；觉得太窄可以清掉关键词', 'ok');
        App.rerender();
      });

      root.querySelector('#jc-pages')?.addEventListener('change', (e) => { crawl.pages = Math.max(1, Math.min(5, Number(e.target.value) || 1)); });
      root.querySelector('#jc-detail')?.addEventListener('change', (e) => { crawl.detail = e.target.checked; });
      const recheck = async (btn) => {
        if (btn) { btn.disabled = true; btn.textContent = '正在检查…'; }
        await checkStatus(true);
        if (!isJobsRoute()) return;
        const onlinePage = /^https?:$/.test(location.protocol) && !['127.0.0.1', 'localhost'].includes(location.hostname);
        if (crawl.status?.connected) toast(crawl.status.available ? '已连接本机抓取服务' : '已连接，但抓取工具未就绪', crawl.status.available ? 'ok' : 'warn');
        else if (onlinePage) toast('当前是在线版；请点上方「打开本地版岗位页」，在本地页面里抓取。', 'warn');
        else toast('还没有连接到本机抓取服务：请确认终端窗口开着，然后点「重新打开本地版岗位页」。', 'warn');
        App.rerender();
      };
      root.querySelector('#jc-refresh')?.addEventListener('click', (e) => recheck(e.currentTarget));
      root.querySelector('#jc-refresh-inline')?.addEventListener('click', (e) => recheck(e.currentTarget));
      root.querySelector('#jc-login')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget; btn.disabled = true; btn.textContent = '正在打开…';
        try {
          const r = await openCrawlerLogin();
          crawl.message = r.message || '专用浏览器已开始启动，请登录后回来抓取。';
          toast(crawl.message, 'ok');
          App.rerender();
          setTimeout(async () => { await checkStatus(true); if (isJobsRoute()) App.rerender(); }, 3500);
        } catch (err) {
          btn.disabled = false; btn.textContent = '打开专用浏览器登录';
          toast(err?.message || '打不开专用浏览器', 'err');
        }
      });
      root.querySelector('#jc-start')?.addEventListener('click', async () => {
        if (crawl.running) return;
        const curIntent = crawl.intent;
        if (!curIntent?.keywords?.length || !curIntent?.city) {
          toast('还缺求职意向的关键词或城市，请先到「方向与目标」设置。', 'warn');
          return;
        }
        if (!crawl.status?.connected || !crawl.status?.available) {
          toast('本机抓取服务还没就绪，请先按页面提示启动并连接。', 'warn');
          return;
        }
        crawl.running = true;
        crawl.taskId = null;
        crawl.doneCount = 0;
        crawl.message = '正在启动抓取任务…';
        crawl.lastShown = crawl.message;
        App.rerender();
        try {
          const id = await startCrawl({
            keywords: curIntent.keywords,
            city: curIntent.city,
            pages: crawl.pages,
            detail: crawl.detail,
            minDaily: curIntent.minDaily || 0,
            excludeKeywords: curIntent.excludeKeywords || [],
          });
          crawl.taskId = id;
          pollTask(App);
        } catch (err) {
          crawl.running = false;
          crawl.message = err?.message || '启动抓取任务失败';
          toast(crawl.message, 'err');
          if (isJobsRoute()) App.rerender();
        }
      });
    },
  };
}
