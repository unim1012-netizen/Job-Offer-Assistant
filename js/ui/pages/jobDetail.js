// 岗位详情：四态匹配、证据回看、改判、生成简历、加入投递计划
import { esc, toast, setBusy } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { w4MatchJob, ruleBasedMatch, w4Override, w5TailorResume, addApplication, changeApplicationStatus } from '../../core/workflows.js';
import { verdictBlock, requirementCard, mountEvidenceToggles, buildIndex, emptyState, jobSourceBadge, trimTag } from '../components.js';
import { APPLICATION_STATUS, VERDICT_LABEL, COPY, SNAPSHOT_SOURCE, SNAPSHOT_LABEL } from '../../shared/constants.js';
import { fmtDateTime } from '../../shared/util.js';

export async function render(params, App) {
  const repo = App.repo;
  const id = params.id;
  const job = await repo.getJob(id);
  const view0 = (msg) => ({ title: '找不到岗位', html: `<div class="card">${emptyState('找不到这个岗位', msg, '<a class="btn btn-ghost btn-sm" href="#/jobs">回到岗位列表</a>')}</div>` });
  if (!job) return view0('它可能已被删除，或链接不完整。');

  const [matches, caps, exps, target, apps, resumes] = await Promise.all([
    repo.listMatches({ jobId: job.id }), repo.listCapabilities(), repo.listExperiences(), repo.getActiveTarget(), repo.listApplications(), repo.listResumes(),
  ]);
  const match = matches[0] || null;
  const app = apps.find((a) => a.jobId === job.id) || null;
  const jobResumes = resumes.filter((r) => r.jobId === job.id);
  const { capMap, expById } = buildIndex(caps, exps);
  const confirmedCaps = caps.filter((c) => c.status === 'confirmed');
  const readOnly = App.isDemo();
  const isSnapshot = job.source === SNAPSHOT_SOURCE;

  const needBlock = !match && !readOnly ? `<div class="card flat">
    <h3>怎么拿到匹配结论</h3>
    <p class="hint">点「开始匹配（用模型）」后，模型会把 JD 拆成 4–10 条要求 → 逐条对照你<b>已确认</b>的能力与经历 → 再由规则算出三档建议（建议投 / 暂缓 / 不建议）。还没有 Key 时，可以先点「不用模型，规则初筛」看个大概。</p>
    <ul class="small" style="margin:0;padding-left:18px">
      <li>已确认能力：<b>${confirmedCaps.length}</b> 条 ${confirmedCaps.length ? '' : '——先去<a href="#/profile">我的档案</a>确认至少 1 条'}</li>
      <li>模型 Key：<b>${App.llm.configured ? '已配置（' + esc(App.settings.model.model) + '）' : '未配置'}</b>${App.llm.configured ? '' : '——去<a href="#/settings">设置与数据</a>填写；或先用下面的「不用模型，规则初筛」'}</li>
    </ul>
  </div>` : '';

  const html = `
  ${readOnly ? `<div class="banner banner-demo"><b>示例模式：</b>${esc(COPY.demoBanner)}可以随便点，不会写入你的档案，也不会调用模型。</div>` : ''}
  <div class="page-head">
    <div>
      <div class="small"><a href="#/jobs">← 岗位</a></div>
      <h1 style="margin-top:4px">${esc(job.title)}</h1>
      <div class="sub"><b>${esc(job.company || '公司未写')}</b>${job.industry ? ` · ${esc(job.industry)}` : ''}${job.companySize ? ` · ${esc(job.companySize)}` : ''}</div>
      <div class="row" style="margin-top:8px">
        ${job.salaryDesc ? `<span class="salary" style="color:var(--warn);font-weight:700">${esc(job.salaryDesc)}</span>` : ''}
        ${job.city ? `<span class="tag">${esc(job.city)}${job.district ? `·${esc(job.district)}` : ''}</span>` : ''}
        ${job.isIntern === true ? '<span class="tag">实习</span>' : job.isIntern === false ? '<span class="tag">非实习</span>' : ''}
        ${job.expEdu ? `<span class="tag">${esc(trimTag(job.expEdu, 30))}</span>` : ''}
        ${job.bossActive ? `<span class="tag">${esc(job.bossActive)}</span>` : ''}
        ${isSnapshot ? '<span class="badge badge-source">快照岗位</span>' : jobSourceBadge(job)}
      </div>
    </div>
    <div class="actions">
      ${job.link ? `<a class="btn btn-ghost btn-sm" href="${esc(job.link)}" target="_blank" rel="noopener noreferrer">原页面 ↗</a>` : ''}
      ${readOnly ? '' : (match
        ? `<button class="btn btn-ghost" id="jd-match" data-force="1" type="button"><span class="spinner"></span><span class="btn-label">${match.engine === 'rules-keyword' ? '用模型重新匹配' : '重新匹配'}</span></button>`
        : `<button class="btn" id="jd-match" type="button"><span class="spinner"></span><span class="btn-label">开始匹配（用模型）</span></button><button class="btn btn-ghost" id="jd-rule" type="button"><span class="spinner"></span><span class="btn-label">不用模型，规则初筛</span></button>`)}
      ${match && !readOnly ? `<button class="btn" id="jd-resume" type="button"><span class="spinner"></span><span class="btn-label">生成针对性简历草稿</span></button>` : ''}
    </div>
  </div>

  ${needBlock}

  ${match ? `${verdictBlock(match)}
    ${match.summary ? `<div class="banner banner-muted"><b>模型对这份 JD 的概括：</b>${esc(match.summary)}</div>` : ''}
    <div class="section-title">逐条对照（${match.items.length} 条要求）</div>
    <div class="card">
      <p class="hint">每条要求都会判成四态之一：<b>满足</b>（有证据）/ <b>部分满足</b>（证据只覆盖一部分）/ <b>缺口</b>（档案里没有）/ <b>还不知道</b>（档案未提供、JD 未写明、或证据不足）。点「证据」能看到你档案里的原话；觉得判得不对，直接在每条下面改判，建议会跟着重新计算。</p>
      ${match.items.map((it, i) => requirementCard(it, i, { capMap, expById, canOverride: !readOnly })).join('')}
    </div>` : (readOnly ? '' : `<div class="card flat">${emptyState('这个岗位还没有匹配结论', '点上面的按钮开始；匹配需要你已确认的能力与模型 Key。')}</div>`)}

  ${jobResumes.length ? `<div class="section-title">我为这个岗位保存的简历（${jobResumes.length}）</div>
    <div class="card tight">${jobResumes.map((r) => `<div class="row between" style="padding:4px 0"><div><b>${esc(r.title)}</b><div class="small muted">${esc(fmtDateTime(r.createdAt))} · ${esc(r.model || '未知模型')}</div></div><a class="btn btn-ghost btn-sm" href="#/resume/${encodeURIComponent(r.id)}">打开</a></div>`).join('')}</div>` : ''}

  <div class="section-title">投递计划</div>
  <div class="card">
    ${app ? `<div class="row between"><div><b>已加入投递计划</b><div class="small muted">当前状态：<b>${esc(app.status)}</b> · 最近更新 ${esc(fmtDateTime(app.updatedAt))}</div></div>
        ${readOnly ? '' : `<div class="row"><select id="jd-app-status" style="width:auto">${APPLICATION_STATUS.map((s) => `<option ${s === app.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>`}</div>
      ${(app.history || []).length > 1 ? `<div class="divider"></div><ul class="timeline">${app.history.map((h) => `<li><time>${esc(fmtDateTime(h.at))}</time>${esc(h.status)}</li>`).join('')}</ul>` : ''}`
      : `<p class="hint" style="margin:0">投递由你自己去招聘平台完成，这里只帮你记录进度。点「加入投递计划」后，这条会先按当前建议记为「${match && match.verdict.verdict === 'apply' ? '建议投' : '暂缓'}」；真正投出去了，记得回来把状态改成「已投递」。</p>
        ${readOnly ? '' : `<div class="row" style="margin-top:10px"><button class="btn btn-ghost btn-sm" id="jd-add-app" type="button">加入投递计划</button></div>`}`}
  </div>

  <div class="section-title">JD 原文</div>
  <div class="card">
    <div class="doc-body">${esc(job.jdText || '（没有 JD 原文）')}</div>
    <details class="fold" style="margin-top:12px"><summary>这份 JD 是哪来的</summary><div class="fold-body">
      ${isSnapshot ? `<p>${esc(SNAPSHOT_LABEL)}。岗位于 2026-12-18 采集并脱敏（移除了招聘者姓名、联系方式与链接追踪参数）；岗位可能已下线或信息有变化，投递前请点右上角「原页面」核对。</p>` : job.source === 'demo_fictional' ? '<p>这是虚构示例岗位，公司、薪资、JD 全部为演示编写，不对应任何真实招聘信息。</p>' : `<p>这是你自己粘贴的 JD，保存时间 ${esc(fmtDateTime(job.capturedAt))}；投递前请以原始招聘页面为准。</p>`}
      <p class="muted">快照只包含 2026-12-18 当天的公开岗位；没收录到的岗位，点右上角「粘贴一个 JD」加进来即可。</p>
    </div></details>
  </div>`;

  return {
    title: job.title,
    html,
    sidebarCtx: {
      title: `岗位：${job.title}`,
      data: {
        job: { title: job.title, company: job.company, salary: job.salaryDesc, city: job.city, isIntern: job.isIntern, source: isSnapshot ? 'snapshot_2026-12-18' : 'user_paste' },
        match: match ? { verdict: match.verdict?.verdict, stats: match.verdict?.stats, reasons: match.verdict?.reasons?.map((r) => r.text), items: match.items.map((it) => `${it.requirement}:${it.status}`) } : null,
        application: app?.status || null,
        resumeCount: jobResumes.length,
      },
    },
    async mount(root) {
      mountEvidenceToggles(root);
      const jobId = job.id;

      root.querySelector('#jd-match')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        if (!App.requireModel()) return;
        if (!confirmedCaps.length) { toast('还没有已确认的能力：先去「我的档案」确认至少一条，再回来匹配。', 'warn'); App.nav('#/profile'); return; }
        if (!(await App.ensureConsent())) return;
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const m = await w4MatchJob(App.ctx, { jobId, force: btn.dataset.force === '1' });
          toast(`匹配完成：${VERDICT_LABEL[m.verdict.verdict]}`, 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });

      root.querySelector('#jd-rule')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const m = await ruleBasedMatch(App.ctx, { jobId, force: true });
          toast(`规则初筛完成：${VERDICT_LABEL[m.verdict.verdict]}（仅供参照）`, 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });

      root.querySelectorAll('[data-override]').forEach((sel) => sel.addEventListener('change', async () => {
        if (!App.requirePersonal()) { App.rerender(); return; }
        const idx = Number(sel.dataset.override);
        const status = sel.value;
        sel.disabled = true;
        try {
          const updated = await w4Override(App.ctx, { matchId: match.id, itemIndex: idx, status, unknownReason: '证据不足', note: `你手动把「${match.items[idx].requirement}」改判为${sel.options[sel.selectedIndex].text}` });
          toast(`已改判；新的建议：${VERDICT_LABEL[updated.verdict.verdict]}`, 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); sel.disabled = false; }
      }));

      root.querySelector('#jd-resume')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        if (!App.requireModel()) return;
        if (!(await App.ensureConsent())) return;
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const draft = await w5TailorResume(App.ctx, { jobId, matchId: match.id, mode: 'tailored' });
          App.setPendingResume(draft);
          toast('简历草稿已生成，打开编辑器检查后再保存', 'ok');
          App.nav('#/resume/new');
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });

      root.querySelector('#jd-add-app')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const status = match?.verdict?.verdict === 'apply' ? '建议投' : '暂缓';
          await addApplication(App.ctx, { jobId, matchId: match?.id || null, status });
          toast('已加入投递计划；投递后记得回来更新状态', 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });

      root.querySelector('#jd-app-status')?.addEventListener('change', async (e) => {
        if (!App.requirePersonal()) return;
        try {
          await changeApplicationStatus(App.ctx, { id: app.id, status: e.target.value });
          toast('投递状态已更新', 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); App.rerender(); }
      });
    },
  };
}
