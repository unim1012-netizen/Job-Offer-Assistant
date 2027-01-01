// 岗位列表：快照岗位 + 你粘贴的 JD，本地筛选（不联网）
import { esc, toast } from '../dom.js';
import { filterJobs, salaryRank } from '../../core/rules.js';
import { jobCardHtml, emptyState } from '../components.js';
import { COPY, SNAPSHOT_LABEL } from '../../shared/constants.js';

const state = { q: null, city: '', dailyMin: '', onlyIntern: false, sort: 'smart', inited: false };

export async function render(_params, App) {
  const repo = App.repo;
  const [jobs, matches, target, apps] = await Promise.all([repo.listJobs(), repo.listMatches(), repo.getActiveTarget(), repo.listApplications()]);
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

  const filtered = filterJobs(jobs, { q: state.q || '', city: state.city, dailyMin: state.dailyMin, onlyIntern: state.onlyIntern, sort: state.sort === 'salary' ? 'salary' : undefined });
  const order = { apply: 0, hold: 1, skip: 2 };
  const list = [...filtered].sort((a, b) => {
    const ma = matchByJob[a.id]?.verdict?.verdict; const mb = matchByJob[b.id]?.verdict?.verdict;
    const d = (ma != null ? order[ma] : 3) - (mb != null ? order[mb] : 3);
    if (d) return d;
    if (state.sort === 'smart') return salaryRank(b) - salaryRank(a);
    return 0;
  });
  const snapCount = jobs.filter((j) => j.source === 'snapshot_boss_2026-12-18').length;
  const userCount = jobs.length - snapCount;

  const html = `
  ${App.isDemo() ? '<div class="banner banner-demo"><b>示例模式：</b>这里只有 3 个虚构岗位，用来演示匹配、简历、投递和面试复盘；可以随便点，不会写入你的档案，也不会调用模型。</div>' : ''}
  <div class="page-head">
    <div><h1>岗位</h1><div class="sub">${App.isDemo() ? '虚构示例岗位' : `${esc(SNAPSHOT_LABEL)} · 共 ${jobs.length} 个（快照 ${snapCount} + 你粘贴的 ${userCount}）`}</div></div>
    <div class="actions"><a class="btn" href="#/jobs/import">＋ 粘贴一个 JD</a></div>
  </div>
  ${App.isDemo() ? '' : `<div class="banner banner-info">${esc(COPY.snapshotPaste)} <a href="#/jobs/import">粘贴 JD →</a></div>`}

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
  }).join('')}</div>` : `<div class="card flat">${emptyState('没有符合条件的岗位', state.q || state.city || state.dailyMin || state.onlyIntern ? '放宽筛选条件，或者粘贴一个你看到的 JD。' : COPY.emptyJobs, '<a class="btn btn-sm" href="#/jobs/import">粘贴 JD</a>')}</div>`}`;

  return {
    title: '岗位',
    html,
    sidebarCtx: { title: '岗位', data: { total: jobs.length, filtered: list.length, filters: { ...state }, target: target?.directionTitle || null, top: list.slice(0, 5).map((j) => `${j.company || ''}·${j.title}`) } },
    mount(root) {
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
        const p = target.preferences || {};
        state.q = (target.keywords || [])[0] || '';
        state.city = (p.city || [])[0] || '';
        state.dailyMin = p.dailyMin != null ? String(p.dailyMin) : '';
        state.onlyIntern = (p.workTypes || []).includes('实习');
        toast('已按当前目标预筛；觉得太窄可以清掉关键词', 'ok');
        App.rerender();
      });
    },
  };
}
