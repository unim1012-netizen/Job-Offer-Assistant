// 方向与目标：最多 3 个方向假设（依据 / 不确定性 / 下一步），选一个设为目标
import { esc, toast, openModal, setBusy } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { w3ProposeDirections, setDirectionStatus, saveTarget } from '../../core/workflows.js';
import { WORK_TYPES, VERDICT_RULES } from '../../shared/constants.js';
import { COPY } from '../../shared/constants.js';
import { emptyState } from '../components.js';

function splitList(s) { return String(s || '').split(/[,，、;；]/).map((x) => x.trim()).filter(Boolean).slice(0, 10); }
const numOrNull = (s) => { const t = String(s ?? '').trim(); const n = Number(t); return t === '' || Number.isNaN(n) ? null : n; };

function openTargetModal({ direction, target, onSave }) {
  const base = target || { directionTitle: direction?.title || '', keywords: direction?.keywords || [], preferences: {} };
  const p = base.preferences || {};
  const body = `<div class="form-grid">
    <div class="field span-2"><label>目标名称（方向）</label><input type="text" id="tg-title" value="${esc(base.directionTitle || '')}" placeholder="例如：AI 产品经理（实习）"></div>
    <div class="field span-2"><label>搜索关键词（逗号分隔，用来筛岗位）</label><input type="text" id="tg-kw" value="${esc((base.keywords || []).join('、'))}" placeholder="AI 产品、产品助理"></div>
    <div class="field"><label>城市（逗号分隔）</label><input type="text" id="tg-city" value="${esc((p.city || []).join('、'))}" placeholder="上海"></div>
    <div class="field"><label>日薪下限（元/天，可空）</label><input type="number" id="tg-daily" value="${p.dailyMin ?? ''}" placeholder="200"></div>
    <div class="field span-2"><label>工作类型</label><div class="checks" id="tg-wt">${WORK_TYPES.map((w) => `<label><input type="checkbox" value="${w}" ${(p.workTypes || ['实习']).includes(w) ? 'checked' : ''}>${w}</label>`).join('')}</div></div>
    <div class="field"><label>每周可实习天数（可空）</label><input type="number" id="tg-days" value="${p.daysPerWeek ?? ''}" placeholder="4"></div>
    <div class="field"><label>可实习月数（可空）</label><input type="number" id="tg-months" value="${p.durationMonths ?? ''}" placeholder="6"></div>
    <div class="field"><label>排除关键词（可空）</label><input type="text" id="tg-ex" value="${esc((p.excludeKeywords || []).join('、'))}" placeholder="销售、电销"></div>
    <div class="field" style="align-self:end"><label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="tg-remote" ${p.remoteOk ? 'checked' : ''}>可接受远程</label></div>
  </div>
  <p class="small muted" style="margin-top:10px">目标只会有 1 个：设新目标会替换上一个。偏好同时会写进你的档案。</p>`;
  openModal({
    title: '设为目标', body, wide: true,
    actions: [
      { label: '取消', kind: 'ghost' },
      {
        label: '保存目标', kind: 'primary',
        onClick: async (close, bodyEl) => {
          const v = (id) => bodyEl.querySelector(`#${id}`).value.trim();
          const title = v('tg-title'); const kws = splitList(v('tg-kw'));
          if (!title) { toast('目标名称不能为空', 'warn'); return false; }
          if (!kws.length) { toast('至少填一个搜索关键词', 'warn'); return false; }
          const preferences = {
            city: splitList(v('tg-city')), dailyMin: numOrNull(v('tg-daily')),
            workTypes: [...bodyEl.querySelectorAll('#tg-wt input:checked')].map((x) => x.value),
            daysPerWeek: numOrNull(v('tg-days')), durationMonths: numOrNull(v('tg-months')),
            roleKeywords: kws, excludeKeywords: splitList(v('tg-ex')), remoteOk: bodyEl.querySelector('#tg-remote').checked,
          };
          await onSave({ directionTitle: title, keywords: kws, preferences, directionId: base.directionId || direction?.id || null });
          close();
        },
      },
    ],
  });
}

export async function render(_params, App) {
  const repo = App.repo;
  const [profile, exps, caps, dirs, target] = await Promise.all([
    repo.getProfile(), repo.listExperiences(), repo.listCapabilities(), repo.listDirections(), repo.getActiveTarget(),
  ]);
  const readOnly = App.isDemo();
  const confirmed = caps.filter((c) => c.status === 'confirmed');
  const ordered = [...dirs].sort((a, b) => ({ interested: 0, proposed: 1, dismissed: 2 }[a.status] - { interested: 0, proposed: 1, dismissed: 2 }[b.status]));
  const ready = exps.length > 0 || confirmed.length > 0;

  const dirCard = (d) => `<div class="dir-card ${d.status === 'dismissed' ? 'dismissed' : ''}">
    <div class="row between"><h3>${esc(d.title)}</h3><span>${d.status === 'interested' ? '<span class="badge badge-satisfied">想了解</span>' : d.status === 'dismissed' ? '<span class="badge badge-unknown">不考虑</span>' : '<span class="badge badge-partial">待你选择</span>'}</span></div>
    <div class="kv"><b>为什么可能适合：</b>${esc(d.fit || '')}</div>
    ${(d.basis || []).length ? `<div class="kv"><b>依据：</b><ul style="margin:4px 0 0;padding-left:18px">${d.basis.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
    <div class="kv"><b>还不确定：</b>${esc(d.uncertainty || '—')}</div>
    <div class="kv"><b>怎么验证：</b>${esc(d.nextStep || '—')}</div>
    <div class="row" style="gap:5px">${(d.keywords || []).map((k) => `<span class="tag">${esc(k)}</span>`).join('')}<span class="tag">${d.engine === 'rules' ? '规则生成（未用模型）' : '模型生成 · 需你确认'}</span></div>
    <div class="foot">
      ${readOnly ? '' : d.status === 'proposed' ? `<button class="btn btn-sm" type="button" data-dir-interest="${d.id}">想了解，用它设为目标</button><button class="btn btn-ghost btn-sm" type="button" data-dir-dismiss="${d.id}">不考虑</button>`
        : d.status === 'interested' ? `<button class="btn btn-sm" type="button" data-dir-target="${d.id}">用这个方向设为目标</button><button class="btn btn-ghost btn-sm" type="button" data-dir-dismiss="${d.id}">改主意，不考虑</button>`
          : `<button class="btn btn-ghost btn-sm" type="button" data-dir-reopen="${d.id}">重新考虑</button>`}
    </div>
  </div>`;

  const t = target;
  const html = `
  ${readOnly ? `<div class="banner banner-demo"><b>示例模式：</b>${esc(COPY.demoBanner)}可以随便点，不会写入你的档案，也不会调用模型。</div>` : ''}
  <div class="page-head">
    <div><h1>方向与目标</h1><div class="sub">这里最多放 3 个方向假设，每个都写明依据、还不确定的地方和下一步怎么验证。要不要立成目标由你点；有了目标，岗位页才好按你的标准判断「值不值得投」。</div></div>
    <div class="actions">${readOnly ? '' : `<button class="btn" id="dir-gen" type="button"><span class="spinner"></span><span class="btn-label">生成 3 个方向假设</span></button><button class="btn btn-ghost" id="dir-gen-rule" type="button" title="不调用模型，用固定规则给方向">不用模型，规则生成</button><button class="btn btn-ghost" id="dir-manual" type="button">我想好了，直接设目标</button>`}</div>
  </div>

  ${!ready && !readOnly ? `<div class="card flat">${emptyState('先让建档 Agent 认识你，再来定方向', '至少有一段经历或一条已确认能力，方向假设才有依据。', '<a class="btn btn-sm" href="#/profile">去我的档案</a>')}</div>` : ''}

  <div class="card" style="${t ? 'border-left:5px solid var(--accent)' : ''}">
    <div class="row between"><h2 style="margin:0">当前目标</h2>${t ? '<span class="badge badge-satisfied">已设定</span>' : '<span class="badge badge-unknown">还没设</span>'}</div>
    ${t ? `<div style="margin-top:8px"><b style="font-size:16px">${esc(t.directionTitle)}</b></div>
      <div class="row" style="margin-top:6px">${(t.keywords || []).map((k) => `<span class="tag">${esc(k)}</span>`).join('')}</div>
      <dl class="kv-list" style="margin-top:10px">
        <dt>城市</dt><dd>${esc((t.preferences?.city || []).join('、') || '不限')}</dd>
        <dt>工作类型</dt><dd>${esc((t.preferences?.workTypes || []).join('、') || '不限')}</dd>
        <dt>日薪下限</dt><dd>${t.preferences?.dailyMin != null ? `${esc(t.preferences.dailyMin)} 元/天` : '不限'}</dd>
        <dt>到岗</dt><dd>${t.preferences?.daysPerWeek ? `每周 ${esc(t.preferences.daysPerWeek)} 天` : '未填'}${t.preferences?.durationMonths ? ` · ${esc(t.preferences.durationMonths)} 个月` : ''}</dd>
      </dl>
      <div class="row" style="margin-top:12px">${readOnly ? '' : `<button class="btn btn-ghost btn-sm" type="button" id="dir-edit-target">编辑目标与偏好</button>`}<a class="btn btn-sm" href="#/jobs">去岗位页看匹配</a></div>`
      : `<p class="hint" style="margin-top:6px">还没有目标：从下面的假设里选一个“想了解”，或者直接点右上角“我想好了，直接设目标”。</p>`}
  </div>

  <div class="section-title">方向假设（${ordered.filter((d) => d.status !== 'dismissed').length} 个在考虑中${ordered.some((d) => d.status === 'dismissed') ? ` · ${ordered.filter((d) => d.status === 'dismissed').length} 个不考虑` : ''}）</div>
  ${ordered.length ? `<div class="grid-3">${ordered.map(dirCard).join('')}</div>` : emptyState('还没有方向假设', readOnly ? '' : '点右上角“生成 3 个方向假设”（需要模型 Key）；没有 Key 也可以先用“规则生成”看看固定规则会怎么给。')}

  <div class="card flat" style="margin-top:16px">
    <h3>怎么用方向假设</h3>
    <ul class="small muted" style="margin:6px 0 0;padding-left:18px">
      <li>先看每个假设的「为什么可能适合」和「还不确定」，再按「怎么验证」去做一次核对（比如打开 2 个相关岗位的 JD 对照一下），确定想做就点「想了解，用它设为目标」。</li>
      <li>点「不考虑」的方向，下次生成时不会再出现；改主意了点「重新考虑」就能恢复。</li>
      <li>目标只会保留最近设的 1 个：设新目标会替换上一个。目标里的关键词、城市、工作类型、日薪下限等会同步写进「我的档案 → 偏好与约束」，岗位页用它们来预筛和判断。</li>
      <li>${esc(`三档建议的规则（判断岗位时用）：硬性/核心要求有缺口 → 不建议；硬性要求「还不知道」超过 ${VERDICT_RULES.UNKNOWN_HARD_MAX} 条 → 暂缓；在已能判断的要求里「满足 + 部分满足」 ≥ ${Math.round(VERDICT_RULES.SAT_PART_MIN * 100)}% → 建议投；目标里的工作类型不符 → 不建议。`)}</li>
    </ul>
  </div>`;

  return {
    title: '方向与目标',
    html,
    sidebarCtx: { title: '方向与目标', data: { target: t ? { title: t.directionTitle, keywords: t.keywords, preferences: t.preferences } : null, directions: ordered.map((d) => ({ title: d.title, status: d.status })) } },
    mount(root) {
      const gen = async (btn, useFallback) => {
        if (!App.requirePersonal()) return;
        if (!useFallback) {
          if (!App.requireModel()) return;
          if (!(await App.ensureConsent())) return;
        }
        setBusy(btn, true);
        try {
          const r = await w3ProposeDirections(App.ctx, { useFallback });
          toast(r.directions.length ? `生成了 ${r.directions.length} 个方向假设，逐个看看要不要` : '没有新的方向假设（可能都被你标记过不考虑了）', r.directions.length ? 'ok' : 'warn');
          App.rerender();
        } catch (e) { toast(friendlyError(e), 'err'); setBusy(btn, false); }
      };
      root.querySelector('#dir-gen')?.addEventListener('click', (e) => gen(e.currentTarget, false));
      root.querySelector('#dir-gen-rule')?.addEventListener('click', (e) => gen(e.currentTarget, true));

      const saveT = async (payload, btn) => {
        if (!App.requirePersonal()) return;
        try {
          await saveTarget(App.ctx, payload);
          await App.repo.updateProfile({ preferences: payload.preferences });
          toast('目标已保存，可以去岗位页筛岗位了', 'ok');
          App.rerender();
        } catch (e) { toast(friendlyError(e), 'err'); if (btn) setBusy(btn, false); }
      };
      const openFor = (direction) => openTargetModal({ direction, onSave: saveT });
      root.querySelector('#dir-manual')?.addEventListener('click', () => openTargetModal({ direction: null, target: null, onSave: saveT }));
      root.querySelector('#dir-edit-target')?.addEventListener('click', () => { if (!App.requirePersonal()) return; openTargetModal({ direction: null, target: t, onSave: saveT }); });

      root.querySelectorAll('[data-dir-interest]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const d = ordered.find((x) => x.id === btn.dataset.dirInterest); if (!d) return;
        try { await setDirectionStatus(App.ctx, { id: d.id, status: 'interested' }); openTargetModal({ direction: d, onSave: saveT }); App.rerender(); }
        catch (e) { toast(friendlyError(e), 'err'); }
      }));
      root.querySelectorAll('[data-dir-target]').forEach((btn) => btn.addEventListener('click', () => {
        if (!App.requirePersonal()) return;
        const d = ordered.find((x) => x.id === btn.dataset.dirTarget); if (d) openTargetModal({ direction: d, target: t, onSave: saveT });
      }));
      root.querySelectorAll('[data-dir-dismiss]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        try { await setDirectionStatus(App.ctx, { id: btn.dataset.dirDismiss, status: 'dismissed' }); toast('已标记不考虑，下次生成不会再有它', 'ok'); App.rerender(); }
        catch (e) { toast(friendlyError(e), 'err'); }
      }));
      root.querySelectorAll('[data-dir-reopen]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        try { await setDirectionStatus(App.ctx, { id: btn.dataset.dirReopen, status: 'proposed' }); App.rerender(); }
        catch (e) { toast(friendlyError(e), 'err'); }
      }));
    },
  };
}
