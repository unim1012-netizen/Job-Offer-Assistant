// 面试：准备包（重点 / 可能被追问 / 可能被问 / 清单）+ 复盘总结 → 建议 → 确认回写
import { esc, toast, setBusy } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { w6PrepInterview, w7SummarizeReview, applyReviewSuggestion, ignoreReviewSuggestion } from '../../core/workflows.js';
import { emptyState } from '../components.js';
import { APPLICATION_STATUS, COPY } from '../../shared/constants.js';
import { fmtDate, fmtDateTime } from '../../shared/util.js';

const TYPE_LABEL = { new_gap: '新缺口 → 加入待补清单', update_preference: '偏好调整 → 改档案偏好', note: '经验教训 → 写入档案备注' };
const PREF_LABEL = { city: '期望城市', dailyMin: '日薪下限', workTypes: '工作类型', daysPerWeek: '每周天数', durationMonths: '可实习月数', roleKeywords: '方向关键词', excludeKeywords: '排除关键词', remoteOk: '是否接受远程' };
const showVal = (v) => (Array.isArray(v) ? (v.length ? v.join('、') : '（空）') : v === null || v === undefined ? '（空）' : typeof v === 'boolean' ? (v ? '是' : '否') : String(v));

export async function render(params, App) {
  const repo = App.repo;
  const readOnly = App.isDemo();
  const id = params.id;

  /* ---------- 列表 ---------- */
  if (!id) {
    const recs = await repo.listInterviews();
    const html = `
    ${readOnly ? `<div class="banner banner-demo"><b>示例模式：</b>${esc(COPY.demoBanner)}可以随便点，不会写入你的档案，也不会调用模型。</div>` : ''}
    <div class="page-head">
      <div><h1>面试</h1><div class="sub">面试前：针对某个岗位生成一份准备包，写清最可能考察的重点、可能被追问的点，以及怎么用你的经历回答。面试后：把复盘写下来，会总结成几条可以<b>回写进长期记忆</b>的建议，你逐条点「采纳并写入档案」才会生效。</div></div>
      <div class="actions"><a class="btn btn-ghost" href="#/applications">去投递计划生成准备包</a></div>
    </div>
    ${recs.length ? recs.map((r) => {
      const sug = r.suggestions || [];
      return `<div class="card tight">
        <div class="row between top">
          <div>
            <b style="font-size:15px">${esc(r.company || '')} · ${esc(r.jobTitle || '岗位')}</b>
            <div class="row" style="margin-top:5px">
              ${r.plan ? '<span class="badge badge-satisfied">有准备包</span>' : ''}
              ${r.summary ? '<span class="badge badge-hold">已复盘</span>' : '<span class="badge badge-unknown">未复盘</span>'}
              ${sug.length ? `<span class="tag">建议 ${sug.length} 条（待定 ${sug.filter((s) => s.status === 'pending').length}）</span>` : ''}
              <span class="tag">${esc(fmtDate(r.createdAt))}</span>
            </div>
          </div>
          <div class="row"><a class="btn btn-sm" href="#/interview/${encodeURIComponent(r.id)}">打开</a>${r.jobId ? `<a class="btn btn-ghost btn-sm" href="#/jobs/${encodeURIComponent(r.jobId)}">看岗位</a>` : ''}</div>
        </div>
      </div>`;
    }).join('') : `<div class="card flat">${emptyState('还没有面试记录', '到「投递计划」把某个岗位的状态改成“已投递”或“面试中”，就能为它生成面试准备包。', '<a class="btn btn-sm" href="#/applications">去投递计划</a>')}</div>`}`;
    return {
      title: '面试',
      html,
      sidebarCtx: { title: '面试', data: { records: recs.map((r) => ({ company: r.company, jobTitle: r.jobTitle, hasPlan: !!r.plan, hasReview: !!r.review, suggestions: (r.suggestions || []).length })) } },
    };
  }

  /* ---------- 详情 ---------- */
  const rec = await repo.getInterview(id);
  if (!rec) return { title: '找不到面试记录', html: `<div class="card">${emptyState('找不到这条面试记录', '它可能已被删除。', '<a class="btn btn-sm" href="#/interview">回到面试</a>')}</div>` };
  const [profile, job] = await Promise.all([repo.getProfile(), repo.getJob(rec.jobId).catch(() => null)]);
  const plan = rec.plan || {};
  const rv = rec.review || {};
  const sug = rec.suggestions || [];
  const pending = sug.filter((s) => s.status === 'pending').length;

  const html = `
  ${readOnly ? `<div class="banner banner-demo"><b>示例模式：</b>${esc(COPY.demoBanner)}这里的复盘与建议都是虚构示例，不能回写。</div>` : ''}
  <div class="page-head">
    <div><div class="small"><a href="#/interview">← 面试</a></div><h1 style="margin-top:4px">${esc(rec.company || '')} · ${esc(rec.jobTitle || '岗位')}</h1>
      <div class="sub">${job ? `<a href="#/jobs/${encodeURIComponent(rec.jobId)}">打开岗位与匹配</a> · ` : ''}生成于 ${esc(fmtDateTime(rec.createdAt))}${rec.updatedAt ? ` · 更新于 ${esc(fmtDateTime(rec.updatedAt))}` : ''}</div></div>
    <div class="actions">${readOnly ? '' : `<button class="btn btn-ghost" id="iv-regen" type="button"><span class="spinner"></span><span class="btn-label">重新生成准备包</span></button>`}</div>
  </div>

  <div class="section-title">面试准备包</div>
  <div class="grid-2">
    <div class="card">
      <h2>最可能考察的重点</h2>
      ${(plan.mustKnow || []).length ? `<ul style="margin:6px 0 0;padding-left:18px">${plan.mustKnow.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<div class="small muted">无</div>'}
      <div class="divider"></div>
      <h3>可能被追问的点（来自匹配里的缺口 / 还不知道）</h3>
      ${(plan.gaps || []).length ? `<ul style="margin:6px 0 0;padding-left:18px">${plan.gaps.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<div class="small muted">无</div>'}
      <div class="divider"></div>
      <h3>面试前准备清单</h3>
      ${(plan.checklist || []).length ? `<ul style="margin:6px 0 0;padding-left:18px">${plan.checklist.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<div class="small muted">无</div>'}
      ${(plan.facts || []).length ? `<div class="divider"></div><h3>来自 JD 的事实</h3><ul class="small muted" style="margin:6px 0 0;padding-left:18px">${plan.facts.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    </div>
    <div class="card">
      <h2>最可能被问的问题（${(plan.questions || []).length}）</h2>
      ${(plan.questions || []).length ? plan.questions.map((q, i) => `<div class="req" style="margin-bottom:10px">
        <div class="req-text">Q${i + 1}. ${esc(q.q)}</div>
        ${q.why ? `<div class="small muted" style="margin-top:3px">为什么问：${esc(q.why)}</div>` : ''}
        ${q.hint ? `<div class="req-reason" style="margin-top:5px"><b>怎么用你的经历答：</b>${esc(q.hint)}</div>` : ''}
      </div>`).join('') : '<div class="small muted">暂无问题</div>'}
    </div>
  </div>

  <div class="section-title">面试复盘 ${rec.summary ? '（已总结）' : ''}</div>
  <div class="card">
    ${readOnly ? '' : `<p class="hint">面试完趁热写下来：被问了什么、哪里答得好、哪里被问住、面试官反复关注什么。写完点「保存复盘并请模型总结」，总结和建议只依据你写下的内容。</p>`}
    <div class="form-grid">
      <div class="field span-2"><label>被问了什么（尽量写原话）</label><textarea id="iv-q" rows="3" ${readOnly ? 'disabled' : ''}>${esc(rv.questions || '')}</textarea></div>
      <div class="field"><label>哪里答得好</label><textarea id="iv-good" rows="3" ${readOnly ? 'disabled' : ''}>${esc(rv.answeredWell || '')}</textarea></div>
      <div class="field"><label>哪里被问住 / 没答上来</label><textarea id="iv-stuck" rows="3" ${readOnly ? 'disabled' : ''}>${esc(rv.gotStuck || '')}</textarea></div>
      <div class="field"><label>面试官反复关注什么</label><input type="text" id="iv-focus" value="${esc(rv.interviewerFocus || '')}" ${readOnly ? 'disabled' : ''}></div>
      <div class="field"><label>这场面试目前的结果</label><select id="iv-result" ${readOnly ? 'disabled' : ''}><option value="">（暂不填）</option>${APPLICATION_STATUS.map((s) => `<option ${s === rv.result ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    </div>
    ${readOnly ? '' : `<div class="row" style="margin-top:12px"><button class="btn" id="iv-summarize" type="button"><span class="spinner"></span><span class="btn-label">保存复盘并请模型总结</span></button><span class="small muted">点这个按钮时，上面的复盘内容会发给你配置的模型服务商（用你的 Key）。</span></div>`}
  </div>

  ${rec.summary ? `<div class="card" style="border-left:5px solid var(--accent)">
    <h2>复盘总结</h2>
    <p class="pre" style="margin:6px 0 0">${esc(rec.summary)}</p>
  </div>` : ''}

  ${sug.length ? `<div class="section-title">可以回写进长期记忆的建议（待你定：${pending}）</div>
  <div class="card">
    <p class="hint">建议不会自动写入档案：逐条点「采纳并写入档案」才会生效，改动前后会标出改了哪里；不需要的点「忽略」即可。</p>
    ${sug.map((s) => {
      const cur = s.type === 'update_preference' && s.key ? profile.preferences?.[s.key] : undefined;
      return `<div class="draft" style="margin-bottom:10px">
        <div class="draft-head"><span>${esc(TYPE_LABEL[s.type] || s.type)}</span>${s.status === 'applied' ? '<span class="badge badge-satisfied">已采纳</span>' : s.status === 'ignored' ? '<span class="badge badge-unknown">已忽略</span>' : '<span class="badge badge-partial">待你决定</span>'}</div>
        <div style="margin-top:6px">${esc(s.text)}</div>
        ${s.detail ? `<div class="small muted" style="margin-top:3px">${esc(s.detail)}</div>` : ''}
        ${s.type === 'update_preference' && s.key ? `<div class="small" style="margin-top:6px"><b>改动明细：</b>偏好「${esc(PREF_LABEL[s.key] || s.key)}」 从 <code>${esc(showVal(s.status === 'applied' && s.diff ? s.diff.from : cur))}</code> → <code>${esc(showVal(s.value))}</code></div>` : ''}
        ${s.type === 'new_gap' ? '<div class="small muted" style="margin-top:6px">采纳后写入：我的档案 → 待补清单</div>' : ''}
        ${s.type === 'note' ? '<div class="small muted" style="margin-top:6px">采纳后写入：我的档案 → 备注</div>' : ''}
        ${!readOnly && s.status === 'pending' ? `<div class="draft-foot"><button class="btn btn-sm" type="button" data-sug-apply="${s.id}">采纳并写入档案</button><button class="btn btn-ghost btn-sm" type="button" data-sug-ignore="${s.id}">忽略</button></div>` : ''}
        ${s.status === 'applied' && s.appliedAt ? `<div class="small muted" style="margin-top:6px">采纳于 ${esc(fmtDateTime(s.appliedAt))}</div>` : ''}
      </div>`;
    }).join('')}
  </div>` : ''}

  <p class="small muted">准备包怎么用：面试前把「最可能考察的重点」和问题清单过一遍，用「怎么用你的经历答」准备自己的话术；面完回到本页填写复盘，把被问住的点变成下一轮的准备。</p>`;

  return {
    title: '面试详情',
    html,
    sidebarCtx: { title: `面试：${rec.company || ''} ${rec.jobTitle || ''}`, data: { hasPlan: !!rec.plan, questions: (plan.questions || []).map((q) => q.q), hasSummary: !!rec.summary, suggestions: sug.map((s) => ({ type: s.type, text: s.text, status: s.status })) } },
    mount(root) {
      root.querySelector('#iv-regen')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        if (!App.requireModel()) return;
        if (!(await App.ensureConsent())) return;
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          await w6PrepInterview(App.ctx, { jobId: rec.jobId, applicationId: rec.applicationId || null, force: true });
          toast('准备包已重新生成', 'ok'); App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });

      root.querySelector('#iv-summarize')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        if (!App.requireModel()) return;
        if (!(await App.ensureConsent())) return;
        const v = (id) => root.querySelector(`#${id}`).value.trim();
        const review = { questions: v('iv-q'), answeredWell: v('iv-good'), gotStuck: v('iv-stuck'), interviewerFocus: v('iv-focus'), result: root.querySelector('#iv-result').value };
        if (!review.questions && !review.answeredWell && !review.gotStuck) { toast('至少写几句：被问了什么、哪里答得好、哪里被问住。', 'warn'); return; }
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const next = await w7SummarizeReview(App.ctx, { interviewId: rec.id, review });
          toast(`总结好了，有 ${next.suggestions.length} 条建议等你决定`, 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });

      root.querySelectorAll('[data-sug-apply]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        setBusy(btn, true);
        try {
          await applyReviewSuggestion(App.ctx, { interviewId: rec.id, suggestionId: btn.dataset.sugApply });
          toast('已写入你的长期记忆（档案里有记录）', 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      }));
      root.querySelectorAll('[data-sug-ignore]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        try { await ignoreReviewSuggestion(App.ctx, { interviewId: rec.id, suggestionId: btn.dataset.sugIgnore }); App.rerender(); }
        catch (err) { toast(friendlyError(err), 'err'); }
      }));
    },
  };
}
