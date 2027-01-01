// 页面共用的小组件（返回 HTML 字符串）
import { esc } from './dom.js';
import { STATUS_LABEL, VERDICT_LABEL, MATCH_STATUS, COPY } from '../shared/constants.js';

export function statusBadge(status) {
  return `<span class="badge badge-${esc(status)}">${esc(STATUS_LABEL[status] || status)}</span>`;
}

export function verdictBadge(v, big = false) {
  return `<span class="badge badge-${esc(v)}${big ? '' : ''}" style="${big ? 'font-size:13.5px;padding:4px 14px' : ''}">${esc(VERDICT_LABEL[v] || v)}</span>`;
}

export function demoBanner() {
  return `<div class="banner banner-demo"><b>示例模式：</b>${esc(COPY.demoBanner)}可以随便点，不会写入你的真实档案，也不会调用模型。</div>`;
}

export function coverageBar(stats) {
  if (!stats || !stats.total) return '';
  const p = (n) => `${(n / stats.total) * 100}%`;
  return `<div class="coverage" role="img" aria-label="要求覆盖情况">
      <i class="c-satisfied" style="width:${p(stats.satisfied)}"></i>
      <i class="c-partial" style="width:${p(stats.partial)}"></i>
      <i class="c-gap" style="width:${p(stats.gap)}"></i>
      <i class="c-unknown" style="width:${p(stats.unknown)}"></i>
    </div>
    <div class="coverage-legend">
      <span><i style="background:var(--accent)"></i>满足 ${stats.satisfied}</span>
      <span><i style="background:var(--partial)"></i>部分满足 ${stats.partial}</span>
      <span><i style="background:var(--gap)"></i>缺口 ${stats.gap}</span>
      <span><i style="background:var(--unknown-c)"></i>还不知道 ${stats.unknown}</span>
    </div>`;
}

/** 三档建议横幅：结论 + 依据 + 规则说明（每条匹配都可展开“怎么算出来的”） */
export function verdictBlock(match, { showRules = true } = {}) {
  const v = match?.verdict?.verdict || 'hold';
  const reasons = match?.verdict?.reasons || [];
  const stats = match?.verdict?.stats || {};
  const engineNote = match?.engine === 'rules-keyword'
    ? '<div class="banner banner-warn" style="margin:10px 0 0">这是<b>规则初筛</b>：没有用模型，只比对了 JD 原文与能力名称的字面重合，结果只供参考。在「设置与数据」填好模型 Key 后，点「用模型重新匹配」可以逐条判断四态并给出理由。</div>'
    : '';
  const override = match?.overridden && match?.originalVerdict
    ? `<div class="small muted" style="margin-top:8px">你改判过其中条目；改判前的结论是「${esc(VERDICT_LABEL[match.originalVerdict.verdict] || '')}」。</div>` : '';
  return `<div class="card" style="border-left:5px solid ${v === 'apply' ? 'var(--accent)' : v === 'hold' ? 'var(--partial)' : 'var(--ink-2)'}">
    <div class="row between">
      <div class="row"><span class="small muted">建议</span>${verdictBadge(v, true)}</div>
      <div class="row">${match?.model ? `<span class="tag">模型：${esc(match.model)}</span>` : ''}${match?.engine === 'rules-keyword' ? '<span class="tag">规则初筛</span>' : ''}</div>
    </div>
    <div style="margin:12px 0 8px">${coverageBar(stats)}</div>
    <ul style="margin:8px 0 0;padding-left:18px;font-size:13.5px">${reasons.map((r) => `<li>${esc(r.text)}</li>`).join('')}</ul>
    ${override}
    ${engineNote}
    ${showRules ? `<details class="fold" style="margin-top:12px"><summary>这个建议是怎么算出来的？</summary><div class="fold-body">
      <p>用<b>固定规则</b>判定（不调用模型），每次结果一致、可以复核：</p>
      <ul style="margin:4px 0;padding-left:18px;font-size:13px">
        <li>目标里的「工作类型」和岗位不符（例如只要实习、岗位是社招）→ 不建议投</li>
        <li>任何<b>硬性要求是缺口</b> → 不建议投</li>
        <li>任何<b>核心要求是缺口</b> → 不建议投</li>
        <li>还有 2 条及以上硬性要求是「还不知道」→ 暂缓</li>
        <li>所有要求都「还不知道」→ 暂缓</li>
        <li>在已经能判断的要求（满足 + 部分满足 + 缺口）里，满足 + 部分满足 &lt; 60% → 不建议投；≥ 60% → 建议投</li>
        <li>「还不知道」的原因只能是：档案未提供 / JD 未写明 / 证据不足；没有有效证据的「满足」会被强制降级为「还不知道」</li>
      </ul>
      <p class="muted">模型负责把 JD 拆成一条条要求、判断每条的对照结果并写明理由；最终的建议和覆盖比例由上面的规则算出。</p>
    </div></details>` : ''}
  </div>`;
}

/** 一条要求的四态卡：标题 + 徽章 + 为什么 + 证据条（可点开看原话） */
export function requirementCard(item, idx, { capMap = {}, expById = {}, canOverride = true } = {}) {
  const ev = item.evidence || [];
  const caps = ev.map((e) => {
    if (e.manual || e.capabilityId === '__manual__') return `<span class="evidence-chip none">你自己改判</span>`;
    const c = capMap[e.capabilityId];
    return `<button type="button" class="evidence-chip" data-ev-toggle="req-${idx}-${esc(e.capabilityId)}" title="点开看证据原文">证据 · ${esc(c?.name || '未知能力')}（${esc(c?.level || '')}）</button>`;
  }).join(' ');
  const quotes = ev.map((e) => {
    const c = capMap[e.capabilityId];
    const src = c ? `${c.source === '经历' ? '经历证据' : '自述能力'} · ${c.name}` : (e.manual ? '你手动改判' : '');
    return `<div class="evidence-quote" id="q-req-${idx}-${esc(e.capabilityId)}" hidden><span class="src">${esc(src)}</span>${esc(e.quote || '')}</div>`;
  }).join('');
  const unknown = item.status === MATCH_STATUS.UNKNOWN
    ? `<div class="req-meta"><span class="badge badge-unknown">还不知道</span><span>因为：${esc(item.unknownReason || '证据不足')}</span></div>`
    : '';
  return `<div class="req ${item.status === 'gap' ? 'is-gap' : item.status === 'unknown' ? 'is-unknown' : ''}">
    <div class="req-head">
      <div class="req-text">${esc(item.requirement)} ${item.isHard ? '<span class="tag" title="硬性门槛">硬性</span>' : ''}${item.core === false ? '<span class="tag">加分项</span>' : ''}${item.manual ? '<span class="tag">已改判</span>' : ''}</div>
      ${statusBadge(item.status)}
    </div>
    ${item.text ? `<div class="small muted" style="margin-top:3px">JD 原文：${esc(item.text)}</div>` : ''}
    <div class="req-reason">${esc(item.reason || '')}</div>
    ${unknown}
    ${ev.length ? `<div class="req-meta">${caps}</div>${quotes}` : ''}
    ${canOverride && !item.manual ? `<div class="req-edit"><label>觉得判得不对？在这里改判：</label>
      <select data-override="${idx}">
        ${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}" ${k === item.status ? 'selected' : ''}>${esc(v)}</option>`).join('')}
      </select>
      <span class="small">改成「还不知道」时，原因记为「证据不足」；改完建议会立刻重算</span>
    </div>` : ''}
  </div>`;
}

export function mountEvidenceToggles(root) {
  root.querySelectorAll('[data-ev-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.evToggle;
      const el = document.getElementById(`q-${id}`);
      if (!el) return;
      const open = el.hasAttribute('hidden');
      if (open) { el.removeAttribute('hidden'); btn.classList.add('open'); } else { el.setAttribute('hidden', ''); btn.classList.remove('open'); }
    });
  });
}

export function trimTag(s, n = 22) {
  const t = String(s || '').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

export function jobSourceBadge(job) {
  if (!job) return '';
  if (job.source === 'live_boss_crawl') return '<span class="badge badge-satisfied">实时抓取</span>';
  if (job.source === 'demo_fictional') return '<span class="badge badge-soft">虚构示例</span>';
  return '<span class="badge badge-source">你粘贴的 JD</span>';
}
export function jobSourceNote(job) {
  if (!job) return '';
  if (job.source === 'live_boss_crawl') return `抓取于 ${esc(String(job.capturedAt || '').replace('T', ' ').slice(0, 16))}`;
  if (job.source === 'demo_fictional') return '虚构示例';
  return `你粘贴于 ${esc((job.capturedAt || '').slice(0, 10))}`;
}

export function jobCardHtml(job, { match = null, href = null } = {}) {
  const link = href || `#/jobs/${encodeURIComponent(job.id || job.jobId)}`;
  const v = match?.verdict?.verdict;
  return `<div class="job-card">
    <h3><a href="${link}" style="color:inherit">${esc(job.title)}</a>${v ? verdictBadge(v) : ''}${jobSourceBadge(job)}</h3>
    <div class="co">${esc(job.company || '公司未写')}${job.industry ? ` · ${esc(job.industry)}` : ''}${job.companySize ? ` · ${esc(job.companySize)}` : ''}</div>
    <div class="meta">
      ${job.salaryDesc ? `<span class="salary">${esc(job.salaryDesc)}</span>` : ''}
      ${job.city ? `<span class="tag">${esc(job.city)}${job.district ? `·${esc(job.district)}` : ''}</span>` : ''}
      ${job.isIntern === true ? '<span class="tag">实习</span>' : job.isIntern === false ? '<span class="tag">非实习</span>' : ''}
      ${job.expEdu ? `<span class="tag">${esc(trimTag(job.expEdu))}</span>` : ''}
      ${job.bossActive ? `<span class="tag">${esc(job.bossActive)}</span>` : ''}
    </div>
    <div class="jd-sum">${esc(job.jdSummary || '')}</div>
    <div class="foot">
      <a class="btn btn-sm btn-ghost" href="${link}">查看岗位</a>
      <span class="small muted">${jobSourceNote(job)}</span>
    </div>
  </div>`;
}

export function emptyState(title, text = '', actionHtml = '') {
  return `<div class="empty"><b>${esc(title)}</b>${text ? esc(text) : ''}${actionHtml ? `<div style="margin-top:10px">${actionHtml}</div>` : ''}</div>`;
}

/** 从“经历 → 能力”的证据查找索引 */
export function buildIndex(capabilities, experiences) {
  const capMap = Object.fromEntries(capabilities.map((c) => [c.id, c]));
  const expById = Object.fromEntries(experiences.map((e) => [e.id, e]));
  return { capMap, expById };
}

/** 能力卡（档案页 / 确认队列共用）：返回 HTML + 需要绑定的 data 属性由页面处理 */
export function capabilityRow(cap, { pending = false } = {}) {
  const exps = (cap.evidence || []).map((ev) => ev.quote).filter(Boolean);
  return `<div class="req" data-cap="${cap.id}">
    <div class="req-head">
      <div class="req-text">${esc(cap.name)}</div>
      <span class="badge ${cap.source === '经历' ? 'badge-satisfied' : 'badge-unknown'}">${cap.source === '经历' ? '来自经历' : '来自自述'}</span>
      ${pending ? '<span class="badge badge-partial">待你确认</span>' : '<span class="badge badge-satisfied">已确认</span>'}
    </div>
    ${cap.reason ? `<div class="req-reason">${esc(cap.reason)}</div>` : ''}
    ${exps.length ? `<div class="req-meta"><span class="small muted">证据：</span>${exps.map((q) => `<span class="tag">${esc(q)}</span>`).join('')}</div>` : '<div class="req-meta small muted">自述能力：没有经历原文引用，匹配时会标注「来自自述」</div>'}
    <div class="req-edit">
      <label>能力级别</label>
      <select data-cap-level="${cap.id}">${['了解', '能上手', '熟练', '能教别人'].map((l) => `<option ${l === cap.level ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${pending
        ? `<button class="btn btn-sm" type="button" data-cap-act="confirm" data-id="${cap.id}">确认这条能力</button><button class="btn btn-ghost btn-sm" type="button" data-cap-act="reject" data-id="${cap.id}">不是我的 / 删除</button>`
        : `<button class="btn btn-danger btn-sm" type="button" data-cap-act="reject" data-id="${cap.id}">删除</button>`}
    </div>
  </div>`;
}
