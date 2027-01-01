// 投递计划：只做计划和手动状态，不自动投递
import { esc, toast, confirmDialog, setBusy, promptDialog } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { changeApplicationStatus, removeApplication, w6PrepInterview } from '../../core/workflows.js';
import { APPLICATION_STATUS, KANBAN_COLUMNS, COPY } from '../../shared/constants.js';
import { emptyState } from '../components.js';
import { fmtDateTime, fmtDate } from '../../shared/util.js';

export async function render(_params, App) {
  const repo = App.repo;
  const [apps, resumes, ints] = await Promise.all([repo.listApplications(), repo.listResumes(), repo.listInterviews()]);
  const readOnly = App.isDemo();
  const latestResume = (jobId) => resumes.find((r) => r.jobId === jobId) || null;
  const interviewOf = (app) => ints.find((i) => i.applicationId === app.id) || ints.find((i) => i.jobId === app.jobId) || null;
  const active = apps.filter((a) => ['已投递', '面试中', '面试后'].includes(a.status));

  const html = `
  ${readOnly ? `<div class="banner banner-demo"><b>示例模式：</b>${esc(COPY.demoBanner)}可以随便点，不会写入你的档案，也不会调用模型。</div>` : ''}
  <div class="page-head">
    <div><h1>投递计划</h1><div class="sub">这里帮你记下每一次投递的进度：打算投 → 已投 → 面试 → 结果。投递需要你自己去招聘平台完成；投完或状态有变化时回来改一下状态，对应的简历版本和面试复盘都会挂在这一条下面。</div></div>
    <div class="actions"><a class="btn btn-ghost" href="#/jobs">从岗位里加进来</a></div>
  </div>

  ${apps.length ? `
  <div class="card">
    <h2>状态看板 <span class="small muted" style="font-weight:400">共 ${apps.length} 个 · 流程中 ${active.length} 个</span></h2>
    <div class="kanban" style="margin-top:10px">
      ${KANBAN_COLUMNS.map((col) => {
        const items = apps.filter((a) => a.status === col);
        return `<div class="col"><h4><span>${esc(col)}</span><span>${items.length}</span></h4>
          ${items.length ? items.map((a) => `<div class="k-card"><b><a href="#/jobs/${encodeURIComponent(a.jobId)}" style="color:inherit">${esc(a.jobTitle || '未命名岗位')}</a></b><span class="muted">${esc(a.company || '')}</span>${a.salaryDesc ? `<div class="small" style="color:var(--warn)">${esc(a.salaryDesc)}</div>` : ''}</div>`).join('') : '<div class="small muted" style="padding:4px 2px">—</div>'}
        </div>`;
      }).join('')}
    </div>
  </div>

  <div class="section-title">每条投递</div>
  ${apps.map((a) => {
    const r = latestResume(a.jobId);
    const it = interviewOf(a);
    const canPrep = ['已投递', '面试中', '面试后'].includes(a.status);
    return `<div class="card tight">
      <div class="row between top">
        <div style="flex:1;min-width:220px">
          <b style="font-size:15px"><a href="#/jobs/${encodeURIComponent(a.jobId)}" style="color:inherit">${esc(a.jobTitle || '未命名岗位')}</a></b>
          <div class="small muted">${esc(a.company || '公司未写')}${a.city ? ` · ${esc(a.city)}` : ''}${a.salaryDesc ? ` · ${esc(a.salaryDesc)}` : ''} · 加入于 ${esc(fmtDate(a.createdAt))}</div>
          ${a.note ? `<div class="small" style="margin-top:4px">备注：${esc(a.note)}</div>` : ''}
          <div class="row" style="margin-top:6px">
            ${r ? `<a class="tag" href="#/resume/${encodeURIComponent(r.id)}">简历：${esc(r.title)}</a>` : '<span class="tag">未绑定简历版本</span>'}
            ${it ? `<a class="tag" href="#/interview/${encodeURIComponent(it.id)}">面试：${it.review ? '已写复盘' : '有准备包'}</a>` : ''}
          </div>
        </div>
        <div class="row">
          ${readOnly ? `<span class="badge badge-soft">${esc(a.status)}</span>` : `<select data-app-status="${a.id}" style="width:auto" aria-label="投递状态">${APPLICATION_STATUS.map((s) => `<option ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`}
          ${readOnly ? '' : (canPrep
            ? (it ? `<a class="btn btn-sm" href="#/interview/${encodeURIComponent(it.id)}">${it.review ? '看复盘' : '继续准备'}</a>`
              : `<button class="btn btn-sm" data-app-prep="${a.id}" type="button"><span class="spinner"></span><span class="btn-label">生成面试准备包</span></button>`)
            : `<span class="small muted">改成「已投递」后可准备面试</span>`)}
          ${readOnly ? '' : `<button class="btn btn-ghost btn-sm" data-app-note="${a.id}" type="button">备注</button><button class="btn btn-danger btn-sm" data-app-del="${a.id}" type="button">移除</button>`}
        </div>
      </div>
      ${(a.history || []).length > 1 ? `<details class="fold" style="margin-top:10px"><summary>状态变化（${a.history.length}）</summary><div class="fold-body"><ul class="timeline">${a.history.map((h) => `<li><time>${esc(fmtDateTime(h.at))}</time>${esc(h.status)}</li>`).join('')}</ul></div></details>` : ''}
    </div>`;
  }).join('')}`
  : `<div class="card flat">${emptyState('投递计划还是空的', '先到岗位详情看匹配，再点「加入投递计划」。建议投的记为“建议投”，其余记为“暂缓”；真正投递后改成“已投递”。', '<a class="btn btn-sm" href="#/jobs">去看岗位</a>')}</div>`}`;

  return {
    title: '投递计划',
    html,
    sidebarCtx: { title: '投递计划', data: { total: apps.length, active: active.length, byStatus: Object.fromEntries(APPLICATION_STATUS.map((s) => [s, apps.filter((a) => a.status === s).length])) } },
    mount(root) {
      root.querySelectorAll('[data-app-status]').forEach((sel) => sel.addEventListener('change', async () => {
        if (!App.requirePersonal()) { App.rerender(); return; }
        try { await changeApplicationStatus(App.ctx, { id: sel.dataset.appStatus, status: sel.value }); toast('状态已更新', 'ok'); App.rerender(); }
        catch (e) { toast(friendlyError(e), 'err'); App.rerender(); }
      }));
      root.querySelectorAll('[data-app-note]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const a = await App.repo.getApplication(btn.dataset.appNote); if (!a) return;
        const v = await promptDialog({ title: '备注', desc: '例如：一面时间、内推人、投递渠道', value: a.note || '', placeholder: '写一句备注', multiline: true, okLabel: '保存备注' });
        if (v == null) return;
        await App.repo.saveApplication({ ...a, note: v.slice(0, 300), updatedAt: new Date().toISOString() });
        toast('备注已保存', 'ok'); App.rerender();
      }));
      root.querySelectorAll('[data-app-del]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const ok = await confirmDialog({ title: '从投递计划里移除？', text: '只移除这条投递记录；对应的简历版本、面试记录不会删除。', okLabel: '移除', danger: true });
        if (!ok) return;
        await removeApplication(App.ctx, { id: btn.dataset.appDel });
        toast('已移除', 'ok'); App.rerender();
      }));
      root.querySelectorAll('[data-app-prep]').forEach((btn) => btn.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        if (!App.requireModel()) return;
        if (!(await App.ensureConsent())) return;
        const b = e.currentTarget; setBusy(b, true);
        try {
          const a = apps.find((x) => x.id === btn.dataset.appPrep);
          const rec = await w6PrepInterview(App.ctx, { jobId: a.jobId, applicationId: a.id, force: true });
          toast('面试准备包已生成', 'ok');
          App.nav(`#/interview/${encodeURIComponent(rec.id)}`);
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(b, false); }
      }));
    },
  };
}
