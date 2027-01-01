// 我的档案：基本信息 / 偏好 / 上传与粘贴解析 / 经历 / 能力确认 / 证据表 / 待补清单
import { esc, toast, openModal, confirmDialog, setBusy, download } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { profileCompleteness } from '../../core/rules.js';
import { capabilityRow, emptyState, buildIndex } from '../components.js';
import { w1Extract, w1ExtractFromDocs, w1ConfirmDraft, w2Capabilities, confirmCapability, updateCapabilityLevel } from '../../core/workflows.js';
import { CAP_LEVELS, WORK_TYPES, COPY } from '../../shared/constants.js';
import { nid, nowIso, uniq, fmtDateTime } from '../../shared/util.js';
import { readTextFile, ACCEPT_ATTR } from '../../shared/fileText.js';

const paste = {
  text: '', drafts: null, skills: [], busy: false,
  parsing: false, phase: '',
  docs: [], // 已上传的经历文档：后续上传只追加，不覆盖前面的文件
  stale: false, // 上传了新文档但还没重新整合解析
  consolidated: null, // 预处理结果：{ text, removed, notes, originalChars, mergedChars, fileCount }
  profileDraft: null, // 简历识别到的基本信息：{ profile:{...}, roleKeywords:[], status:'pending'|'saved'|'discarded' }
};

/** 把已经梳理入档的经历整理成一份可读的 Markdown，方便贴到 Word / 简历里 */
export function buildExperiencesMarkdown(exps, profile = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const lines = ['# 我的经历', ''];
  const who = [profile.name, profile.school, profile.major].filter(Boolean).join(' · ');
  if (who) lines.push(`> ${who}`);
  lines.push(`> 导出时间：${today} · 共 ${exps.length} 段经历`, '');
  exps.forEach((e, i) => {
    lines.push(`## ${i + 1}. ${e.title || '未命名经历'}`);
    const meta = [];
    if (e.org) meta.push(`- **组织 / 课程 / 公司：** ${e.org}`);
    if (e.role) meta.push(`- **角色：** ${e.role}`);
    const span = [e.start, e.end].filter(Boolean).join(' – ');
    if (span) meta.push(`- **时间：** ${span}`);
    if (meta.length) lines.push(...meta);
    const actions = (e.actions || []).filter(Boolean);
    const results = (e.results || []).filter(Boolean);
    if (actions.length) {
      lines.push('', '**做了什么**', '');
      lines.push(...actions.map((a) => `- ${a}`));
    }
    if (results.length) {
      lines.push('', '**结果**', '');
      lines.push(...results.map((r) => `- ${r}`));
    }
    if (!actions.length && !results.length && e.rawText) {
      lines.push('', '**经历描述**', '', e.rawText);
    } else if (e.rawText) {
      lines.push('', '**补充原话**', '', `> ${String(e.rawText).replace(/\n/g, '\n> ')}`);
    }
    lines.push('');
  });
  return lines.join('\n').trim() + '\n';
}

function docListHtml() {
  if (!paste.docs.length) return '';
  const total = paste.docs.reduce((n, d) => n + (d.chars || 0), 0);
  const next = paste.docs.length + 1;
  return `<div class="note-box small" style="margin-top:10px" id="pf-doc-list">
    <div><b>已上传 ${paste.docs.length} 份经历文档</b>（共 ${total} 字）</div>
    <div class="muted" style="margin-top:4px">想再传第 ${next} 份？直接点上面的「继续上传经历文档」，新文件会追加到这个列表里，<b>不会覆盖前面已上传的文件</b>。全部传好后点「整合去重并解析」。</div>
    <ul style="margin:6px 0 0;padding-left:18px">${paste.docs.map((d, i) => `<li>${esc(d.name)}（${d.chars} 字） <button class="btn btn-quiet btn-sm" type="button" data-doc-remove="${i}">移出列表</button></li>`).join('')}</ul>
    ${paste.parsing ? `<div style="margin-top:6px">${paste.phase === 'consolidate' ? `正在整合 ${paste.docs.length} 份文档、合并重复内容并保留全部信息点…` : '正在把整合后的材料整理成经历草稿…'}</div>` : ''}
    ${paste.stale && !paste.parsing ? `<div style="margin-top:6px"><b>已新增文档：</b>点下方「重新整合去重并解析」，会按全部 ${paste.docs.length} 份文档重新整合并更新草稿；前面已上传的文件不会被覆盖。</div>` : ''}
  </div>`;
}

function consolidateHtml() {
  const c = paste.consolidated;
  if (!c) return '';
  const diff = Math.max(0, (c.originalChars || 0) - (c.mergedChars || 0));
  return `<div class="note-box small" style="margin-bottom:10px" id="pf-consolidate-box">
    <div><b>预处理完成：</b>已先整合 ${c.fileCount || paste.docs.length} 份文档、剔除重复内容（整合前 ${c.originalChars || 0} 字 → 去重后 ${c.mergedChars || 0} 字${diff ? `，减少 ${diff} 字重复` : ''}），保留全部信息点后，再在下面列出草稿供你逐条选择。</div>
    ${(c.removed || []).length ? `<div style="margin-top:4px"><b>已合并/剔除的重复内容：</b>${c.removed.map(esc).join('；')}</div>` : '<div class="muted" style="margin-top:4px">没有发现需要合并的重复内容。</div>'}
    <details style="margin-top:6px"><summary style="cursor:pointer">查看整合后的材料</summary><div class="quote" style="white-space:pre-wrap;max-height:260px;overflow:auto;margin-top:6px">${esc(c.text || '')}</div></details>
  </div>`;
}

const PROFILE_EVENTS = {
  experience_added: '新增经历', experience_updated: '更新经历', experience_deleted: '删除经历',
  capability_draft_created: '生成草稿', capability_confirmed: '确认能力', capability_rejected: '移除能力卡', capability_level_changed: '调整能力级别',
  data_imported: '导入数据', data_cleared: '清空数据', interview_suggestion_applied: '复盘回写', onboarding_completed: '完成引导',
};

function profileDraftHtml(pd) {
  const p = pd.profile || {};
  const rows = [
    ['姓名/昵称', p.name], ['学校', p.school], ['专业', p.major], ['毕业年份', p.graduationYear], ['当前年级', p.grade],
  ].filter(([, v]) => v);
  const kws = pd.roleKeywords || [];
  if (!rows.length && !kws.length) return '';
  return `<div class="draft">
    <div class="draft-head">识别到的基本信息 ${pd.status === 'saved' ? '<span class="badge badge-satisfied">已写入</span>' : pd.status === 'discarded' ? '<span class="badge badge-unknown">已忽略</span>' : '<span class="badge badge-partial">待你确认</span>'}</div>
    ${rows.length ? `<div class="small">${rows.map(([k, v]) => `<b>${k}：</b>${esc(v)}`).join('　')}</div>` : ''}
    ${kws.length ? `<div class="small" style="margin-top:4px"><b>求职意向关键词：</b>${kws.map(esc).join('、')}</div>` : ''}
    ${pd.status === 'pending' ? `<div class="draft-foot">
      <button class="btn btn-sm" type="button" id="pf-apply-profile">写入基本信息</button>
      <button class="btn btn-quiet btn-sm" type="button" id="pf-discard-profile">不写入</button>
    </div>` : ''}
  </div>`;
}

function pasteResultHtml() {
  const has = paste.consolidated || paste.profileDraft || paste.drafts;
  if (!has) return '';
  const merged = consolidateHtml();
  const prof = paste.profileDraft ? profileDraftHtml(paste.profileDraft) : '';
  const exps = paste.drafts ? paste.drafts.map((d, i) => draftCardHtml(i, d)).join('') : '';
  const skills = paste.skills.length
    ? `<div class="draft-foot" style="margin-top:8px">${paste.skills.map((s) => `<span class="tag">${esc(s)}</span>`).join('')}
        <button class="btn btn-ghost btn-sm" type="button" id="pf-add-skill-kws">把这些线索加到偏好关键词</button></div>`
    : '';
  return merged + prof + exps + skills;
}

function draftCardHtml(i, d) {
  const e = d.experience;
  return `<div class="draft ${d.status === 'discarded' ? 'rejected' : ''}">
    <div class="draft-head">${esc(e.title)} ${e.org ? `<span class="tag">${esc(e.org)}</span>` : ''}${e.role ? `<span class="tag">${esc(e.role)}</span>` : ''}${e.start ? `<span class="tag">${esc(e.start)}–${esc(e.end || '')}</span>` : ''}${d.status === 'saved' ? '<span class="badge badge-satisfied">已入档</span>' : d.status === 'discarded' ? '<span class="badge badge-unknown">已丢弃</span>' : '<span class="badge badge-partial">草稿 · 待你确认</span>'}</div>
    <ul>${(e.actions || []).map((a) => `<li>${esc(a)}</li>`).join('')}</ul>
    ${(e.results || []).length ? `<div class="small"><b>结果：</b>${(e.results || []).map(esc).join('；')}</div>` : ''}
    ${e.rawText ? `<div class="quote">原话：${esc(e.rawText)}</div>` : ''}
    ${d.status === 'pending' ? `<div class="draft-foot">
      <button class="btn btn-sm" type="button" data-paste-act="confirm" data-i="${i}">确认入档</button>
      <button class="btn btn-ghost btn-sm" type="button" data-paste-act="edit" data-i="${i}">先改一改</button>
      <button class="btn btn-quiet btn-sm" type="button" data-paste-act="discard" data-i="${i}">丢弃</button>
    </div>` : ''}
  </div>`;
}

function openExperienceModal({ existing = null, onSave }) {
  const e = existing || { title: '', org: '', role: '', start: '', end: '', actions: [''], results: [], rawText: '' };
  const body = `<div class="form-grid">
    <div class="field span-2"><label>一句话概括（必填）</label><input type="text" id="ex-title" value="${esc(e.title)}" placeholder="例如：校园二手交易小程序改版（课程项目）"></div>
    <div class="field"><label>组织 / 课程 / 公司（可空）</label><input type="text" id="ex-org" value="${esc(e.org || '')}"></div>
    <div class="field"><label>你的角色（可空）</label><input type="text" id="ex-role" value="${esc(e.role || '')}"></div>
    <div class="field"><label>开始时间（可空）</label><input type="text" id="ex-start" value="${esc(e.start || '')}" placeholder="2025.03"></div>
    <div class="field"><label>结束时间（可空）</label><input type="text" id="ex-end" value="${esc(e.end || '')}" placeholder="2025.06"></div>
    <div class="field span-2"><label>你具体做了什么（一行一条，只写真实做过的）</label><textarea id="ex-actions" rows="4">${esc((e.actions || []).join('\n'))}</textarea></div>
    <div class="field span-2"><label>结果 / 产出（一行一条，可空；没有数字就不写数字）</label><textarea id="ex-results" rows="2">${esc((e.results || []).join('\n'))}</textarea></div>
    <div class="field span-2"><label>你当时说过的一句原话（可空，作为证据原文）</label><input type="text" id="ex-raw" value="${esc(e.rawText || '')}"></div>
  </div>`;
  openModal({
    title: existing ? '编辑经历' : '新增一段经历', desc: '只写你真正做过的事。写完后能力推断会从这些要点里找证据。', body, wide: true,
    actions: [
      { label: '取消', kind: 'ghost' },
      {
        label: '保存', kind: 'primary',
        onClick: async (close, bodyEl) => {
          const v = (id) => bodyEl.querySelector(`#${id}`).value.trim();
          const title = v('ex-title');
          const actions = v('ex-actions').split('\n').map((s) => s.trim()).filter(Boolean);
          if (!title) { toast('概括不能为空', 'warn'); return false; }
          if (!actions.length) { toast('至少写一条你做了什么', 'warn'); return false; }
          const now = nowIso();
          const rec = {
            id: existing?.id || nid('exp'), title, org: v('ex-org'), role: v('ex-role'), start: v('ex-start'), end: v('ex-end'),
            actions: actions.slice(0, 8), results: v('ex-results').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 5),
            rawText: v('ex-raw').slice(0, 500), locked: false, createdAt: existing?.createdAt || now, updatedAt: now,
          };
          await onSave(rec, !!existing);
          close();
        },
      },
    ],
  });
}

export async function render(_params, App) {
  const repo = App.repo;
  const [profile, exps, caps, events, target] = await Promise.all([
    repo.getProfile(), repo.listExperiences(), repo.listCapabilities(), repo.listEvents(60), repo.getActiveTarget(),
  ]);
  const comp = profileCompleteness(profile, exps, caps, { target });
  const pending = caps.filter((c) => c.status === 'pending');
  const confirmed = caps.filter((c) => c.status === 'confirmed');
  const { capMap } = buildIndex(caps, exps);
  const p = profile.preferences || {};
  const readOnly = App.isDemo();
  const evs = events.filter((e) => PROFILE_EVENTS[e.type]).slice(0, 10);

  const html = `
  ${readOnly ? `<div class="banner banner-demo"><b>示例模式：</b>${esc(COPY.demoBanner)}这里的能力、经历都是虚构示例，只能浏览，不能编辑。</div>` : ''}
  <div class="page-head">
    <div><h1>我的档案</h1><div class="sub">你的长期记忆都放在这里，只保存在这台浏览器里，不用注册账号。${readOnly ? '' : '点右上角「打开建档 Agent」，像聊天一样把经历讲给它听；也可以在下面上传整理好的经历文档、现成简历，或直接粘贴一段文字。'}</div></div>
    <div class="actions">
      ${readOnly ? '' : '<button class="btn" id="pf-open-agent" type="button">打开建档 Agent</button>'}
      ${readOnly ? '' : '<button class="btn btn-ghost" id="pf-add-exp" type="button">＋ 手动新增经历</button>'}
      ${readOnly ? '' : `<button class="btn btn-ghost" id="pf-export-exp" type="button" ${exps.length ? '' : 'disabled'}>导出经历</button>`}
    </div>
  </div>

  <div class="card">
    <div class="row between"><h2 style="margin:0">档案完整度 <span class="badge ${comp.score >= 70 ? 'badge-satisfied' : comp.score >= 40 ? 'badge-partial' : 'badge-unknown'}">${comp.score} / 100</span></h2><span class="small muted">${exps.length} 段经历 · ${confirmed.length} 条已确认能力${pending.length ? ` · ${pending.length} 条待确认` : ''}</span></div>
    <div class="bar" style="margin:10px 0"><i style="width:${comp.score}%"></i></div>
    <div class="steps">${comp.steps.map((s) => `<span class="st ${s.done ? 'done' : ''}">${s.done ? '✓ ' : ''}${esc(s.label)}（${s.weight}）</span>`).join('')}</div>
  </div>

  ${!exps.length && !readOnly ? `<div class="card flat">${emptyState(COPY.emptyProfile, '三种方式：① 点右上角「打开建档 Agent」，像聊天一样讲；② 在下面上传整理好的经历文档或现成简历，也可以粘贴一段文字；③ 点「＋ 手动新增经历」。', '<button class="btn" id="pf-empty-agent" type="button">打开建档 Agent</button>')}</div>` : ''}

  <div class="grid-2">
    <div class="card">
      <h2>基本信息</h2>
      <p class="hint">只用于简历抬头和判断“年级/专业”类要求；不填也能用。</p>
      <div class="form-grid" id="pf-basic">
        <div class="field"><label>姓名 / 昵称</label><input type="text" name="name" value="${esc(profile.name)}" ${readOnly ? 'disabled' : ''}></div>
        <div class="field"><label>学校</label><input type="text" name="school" value="${esc(profile.school)}" ${readOnly ? 'disabled' : ''}></div>
        <div class="field"><label>专业</label><input type="text" name="major" value="${esc(profile.major)}" ${readOnly ? 'disabled' : ''}></div>
        <div class="field"><label>毕业年份</label><input type="text" name="graduationYear" value="${esc(profile.graduationYear)}" placeholder="例如 2029" ${readOnly ? 'disabled' : ''}></div>
        <div class="field"><label>当前年级</label><input type="text" name="grade" value="${esc(profile.grade)}" placeholder="例如 研一" ${readOnly ? 'disabled' : ''}></div>
      </div>
      ${readOnly ? '' : '<div class="row" style="margin-top:12px"><button class="btn btn-sm" id="pf-save-basic" type="button">保存基本信息</button></div>'}
    </div>

    <div class="card">
      <h2>偏好与约束</h2>
      <p class="hint">用来筛岗位和判断「这个岗位值不值得投」。面试复盘的建议经你确认后，也可以更新这里。</p>
      <div class="form-grid" id="pf-prefs">
        <div class="field"><label>期望城市（逗号分隔）</label><input type="text" name="city" value="${esc((p.city || []).join('、'))}" placeholder="上海、杭州" ${readOnly ? 'disabled' : ''}></div>
        <div class="field"><label>日薪下限（元/天）</label><input type="number" name="dailyMin" value="${p.dailyMin ?? ''}" placeholder="200" ${readOnly ? 'disabled' : ''}></div>
        <div class="field span-2"><label>工作类型</label><div class="checks">${WORK_TYPES.map((w) => `<label><input type="checkbox" name="wt" value="${w}" ${(p.workTypes || []).includes(w) ? 'checked' : ''} ${readOnly ? 'disabled' : ''}>${w}</label>`).join('')}</div></div>
        <div class="field"><label>每周可实习天数</label><input type="number" name="daysPerWeek" value="${p.daysPerWeek ?? ''}" placeholder="4" ${readOnly ? 'disabled' : ''}></div>
        <div class="field"><label>可实习月数</label><input type="number" name="durationMonths" value="${p.durationMonths ?? ''}" placeholder="6" ${readOnly ? 'disabled' : ''}></div>
        <div class="field"><label>想找的方向关键词</label><input type="text" name="roleKeywords" value="${esc((p.roleKeywords || []).join('、'))}" placeholder="AI 产品、产品助理" ${readOnly ? 'disabled' : ''}></div>
        <div class="field"><label>排除关键词</label><input type="text" name="excludeKeywords" value="${esc((p.excludeKeywords || []).join('、'))}" placeholder="销售、电销" ${readOnly ? 'disabled' : ''}></div>
        <div class="field span-2"><div class="checks"><label><input type="checkbox" name="remoteOk" ${p.remoteOk ? 'checked' : ''} ${readOnly ? 'disabled' : ''}>可接受远程</label></div></div>
      </div>
      ${readOnly ? '' : '<div class="row" style="margin-top:12px"><button class="btn btn-sm" id="pf-save-prefs" type="button">保存偏好</button></div>'}
    </div>
  </div>

  ${readOnly ? '' : `<div class="card">
    <h2>上传文档 / 简历，或粘贴文字建档</h2>
    <p class="hint">有<b>整理好的经历文档</b>时按三步来：① 点「上传经历文档」选第 1 份（一次可以多选几份）；② 传完后下面会出现「已上传」列表，再点「继续上传经历文档」加第 2 份、第 3 份，<b>新文件会追加到列表里，不会覆盖前面已上传的文件</b>；③ 全部传好后点「整合去重并解析」，系统会先把重复内容整合剔除、保留全部信息点，再在下面列出草稿供你逐条选择。有<b>现成的简历</b>就点「上传简历，自动识别」（会同时识别基本信息、经历和技能线索）；也可以直接粘贴文字。所有草稿都要你点「确认入档」才会写进档案。</p>
    <div class="row" style="gap:10px;flex-wrap:wrap;align-items:center">
      <input type="file" id="pf-file-exp" accept="${ACCEPT_ATTR}" multiple hidden>
      <input type="file" id="pf-file-resume" accept="${ACCEPT_ATTR}" hidden>
      <button class="btn" id="pf-upload-exp" type="button" ${App.llm.configured && !paste.parsing ? '' : 'disabled'}><span class="spinner"></span><span class="btn-label">${paste.docs.length ? `继续上传经历文档（第 ${paste.docs.length + 1} 份，可多选）` : '上传经历文档（可多选，.docx / .txt / .md）'}</span></button>
      <button class="btn" id="pf-upload-resume" type="button" ${App.llm.configured && !paste.parsing ? '' : 'disabled'}><span class="spinner"></span><span class="btn-label">上传简历，自动识别（.docx / .txt / .md）</span></button>
    </div>
    <div class="small muted" style="margin-top:8px">文件内容只在这台浏览器里读取，点解析时才会发给你配置的模型服务商（用你的 Key）。经历文档不设字数上限，也不会分批截断；可以分多次上传，每次都会追加到已上传列表，不会覆盖之前的文件。旧版 .doc 和 PDF 请先另存为 Word（.docx）或 .txt 再上传，或者直接复制文字粘贴到下面。${App.llm.configured ? '' : ' 需要先在「设置与数据」配置模型 Key 才能解析。'}</div>
    ${docListHtml()}
    <div class="row" style="margin-top:10px">
      <button class="btn btn-primary ${paste.parsing && paste.phase ? 'loading' : ''}" id="pf-parse-docs" type="button" ${App.llm.configured && !paste.parsing && paste.docs.length ? '' : 'disabled'}><span class="spinner"></span><span class="btn-label">${paste.docs.length ? `整合去重并解析（${paste.docs.length} 份文档，共 ${paste.docs.reduce((n, d) => n + (d.chars || 0), 0)} 字）` : '整合去重并解析'}</span></button>
      <span class="small muted">${paste.docs.length ? '先整合重复内容，再生成草稿；不会覆盖已上传的文件。' : '先上传经历文档，按钮会亮起。'}</span>
    </div>
    <div class="divider"></div>
    <div class="field span-2"><label>或者直接粘贴文字</label>
      <textarea id="pf-paste-text" rows="4" placeholder="例如：2025 年我参加了学校的创新创业项目，做校园二手交易小程序改版。我访谈了 12 位同学……" ${App.llm.configured && !paste.parsing ? '' : 'disabled'}>${esc(paste.text)}</textarea></div>
    <div class="row" style="margin-top:10px">
      <button class="btn btn-ghost" id="pf-parse" type="button" ${App.llm.configured && !paste.parsing ? '' : 'disabled'}><span class="spinner"></span><span class="btn-label">把粘贴的文字解析成经历草稿</span></button>
      <span class="small muted">${App.llm.configured ? '只整理成草稿，确认后才入档。' : '需要先在「设置与数据」配置模型 Key；也可以直接点「手动新增经历」或让建档 Agent 陪你聊。'}</span>
    </div>
    <div id="pf-paste-result" style="margin-top:12px">${pasteResultHtml()}</div>
  </div>`}

  <div class="section-title">经历（${exps.length}）</div>
  ${exps.length ? exps.map((e) => `<div class="card tight">
      <div class="row between top">
        <div>
          <b>${esc(e.title)}</b> ${e.org ? `<span class="tag">${esc(e.org)}</span>` : ''}${e.role ? `<span class="tag">${esc(e.role)}</span>` : ''}${e.start ? `<span class="tag">${esc(e.start)}${e.end ? `–${esc(e.end)}` : ''}</span>` : ''}
          <ul style="margin:6px 0 4px;padding-left:18px;font-size:13.5px">${(e.actions || []).map((a) => `<li>${esc(a)}</li>`).join('')}</ul>
          ${(e.results || []).length ? `<div class="small"><b>结果：</b>${(e.results || []).map(esc).join('；')}</div>` : ''}
          ${e.rawText ? `<div class="quote small" style="border-left:2px solid var(--accent-line);padding-left:8px;color:var(--muted)">原话：${esc(e.rawText)}</div>` : ''}
        </div>
        ${readOnly ? '' : `<div class="row"><button class="btn btn-ghost btn-sm" type="button" data-exp-edit="${e.id}">编辑</button><button class="btn btn-danger btn-sm" type="button" data-exp-del="${e.id}">删除</button></div>`}
      </div>
    </div>`).join('') : emptyState('还没有经历', '一段课程项目、一次社团工作、一份实习都算。')}

  <div class="section-title">能力（待确认 ${pending.length} · 已确认 ${confirmed.length}）</div>
  <div class="card">
    <div class="row between" style="margin-bottom:10px">
      <div class="hint" style="margin:0">模型会从你的经历里推断能力，清单里的草稿<b>只有你点「确认」后才会被匹配引用</b>；级别也可以随时手动调整。</div>
      ${readOnly ? '' : `<button class="btn btn-sm btn-ghost" id="pf-infer" type="button" ${!exps.length ? 'disabled' : ''}><span class="spinner"></span><span class="btn-label">让我从经历里推断能力</span></button>`}
    </div>
    ${pending.length ? `<h3>待你确认（${pending.length}）</h3>${pending.map((c) => capabilityRow(c, { pending: true })).join('')}<div class="divider"></div>` : ''}
    ${confirmed.length ? confirmed.map((c) => capabilityRow(c, { pending: false })).join('') : emptyState('还没有已确认的能力', exps.length ? '点右上角“让我从经历里推断能力”，或在下方先补一条自述能力。' : '先录一段经历。')}
    ${readOnly ? '' : `<div class="divider"></div>
    <div class="row"><input type="text" id="pf-cap-name" placeholder="也可以直接写一条自述能力，例如：英语文献阅读" style="max-width:340px"><select id="pf-cap-level" style="max-width:120px">${CAP_LEVELS.map((l) => `<option>${l}</option>`).join('')}</select><button class="btn btn-ghost btn-sm" id="pf-cap-add" type="button">添加自述能力</button></div>
    <div class="small muted" style="margin-top:6px">自述能力没有经历原文引用，匹配时会标注「来自自述」。</div>`}
  </div>

  <div class="section-title">能力证据表</div>
  <div class="card"><div class="table-wrap"><table class="table">
    <thead><tr><th>能力</th><th>级别</th><th>来源</th><th>证据（来自哪段经历的原话）</th></tr></thead>
    <tbody>${caps.length ? caps.map((c) => `<tr><td><b>${esc(c.name)}</b> ${c.status === 'pending' ? '<span class="badge badge-partial">待确认</span>' : ''}</td><td>${esc(c.level)}</td><td>${esc(c.source)}</td><td>${(c.evidence || []).length ? c.evidence.map((ev) => `<div class="small">· ${esc(ev.quote)}</div>`).join('') : '<span class="small muted">自述，无经历证据</span>'}</td></tr>`).join('') : '<tr><td colspan="4" class="muted">还没有能力条目</td></tr>'}</tbody>
  </table></div></div>

  <div class="section-title">待补清单</div>
  <div class="card">
    <p class="hint">“还不知道”或“缺口”的地方记在这里；面试复盘的建议采纳后也会出现在这里。</p>
    ${(profile.gaps || []).length ? `<ul style="margin:0 0 10px;padding-left:18px">${profile.gaps.map((g) => `<li>${esc(g)} ${readOnly ? '' : `<button class="btn btn-quiet btn-sm" type="button" data-gap-del="${esc(g)}">×</button>`}</li>`).join('')}</ul>` : '<div class="small muted" style="margin-bottom:10px">暂无</div>'}
    ${readOnly ? '' : `<div class="row"><input type="text" id="pf-gap-new" placeholder="例如：补一节 AI 评测基础" style="max-width:380px"><button class="btn btn-ghost btn-sm" id="pf-gap-add" type="button">加入待补清单</button></div>`}
  </div>

  <div class="card flat">
    <h2>这份档案的变化记录</h2>
    ${evs.length ? `<ul class="timeline">${evs.map((e) => `<li><time>${esc(fmtDateTime(e.at))}</time>${esc(PROFILE_EVENTS[e.type] || e.type)}${e.payload && e.payload.name ? `：${esc(e.payload.name)}` : e.payload && e.payload.title ? `：${esc(e.payload.title)}` : ''}</li>`).join('')}</ul>` : '<div class="small muted">暂无记录</div>'}
  </div>`;

  return {
    title: '我的档案',
    html,
    sidebarCtx: { title: '我的档案', data: { completeness: comp.score, name: profile.name || null, experiences: exps.map((e) => e.title), confirmedCapabilities: confirmed.map((c) => `${c.name}(${c.level})`), pendingCapabilities: pending.map((c) => c.name), preferences: p, gaps: profile.gaps } },
    async mount(root) {
      const openAgent = async () => { const { toggleSidebar } = await import('../sidebar.js'); App.sidebar.mode = 'build'; toggleSidebar(true); };
      root.querySelector('#pf-open-agent')?.addEventListener('click', openAgent);
      root.querySelector('#pf-empty-agent')?.addEventListener('click', openAgent);
      root.querySelector('#pf-export-exp')?.addEventListener('click', () => {
        if (!exps.length) { toast('还没有可以导出的经历，先录入至少一段经历。', 'warn'); return; }
        const md = buildExperiencesMarkdown(exps, profile);
        download(`我的经历-${new Date().toISOString().slice(0, 10)}.md`, md, 'text/markdown;charset=utf-8');
        toast(`已导出 ${exps.length} 段经历（Markdown，可直接用 Word 打开或复制到简历里）`, 'ok');
      });
      root.querySelector('#pf-add-exp')?.addEventListener('click', () => openExperienceModal({
        onSave: async (rec, isEdit) => {
          if (!App.requirePersonal()) return;
          await App.repo.saveExperience(rec);
          await App.repo.addEvent(isEdit ? 'experience_updated' : 'experience_added', { title: rec.title }, rec.id);
          toast(isEdit ? '经历已更新' : '经历已加入档案', 'ok');
          App.rerender();
        },
      }));

      // 基本信息
      root.querySelector('#pf-save-basic')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const b = e.currentTarget; setBusy(b, true);
        try {
          const f = root.querySelector('#pf-basic');
          const val = (n) => f.querySelector(`[name="${n}"]`).value.trim();
          await App.repo.updateProfile({ name: val('name'), school: val('school'), major: val('major'), graduationYear: val('graduationYear'), grade: val('grade') });
          toast('基本信息已保存', 'ok'); App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(b, false); }
      });

      // 偏好
      root.querySelector('#pf-save-prefs')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const b = e.currentTarget; setBusy(b, true);
        try {
          const f = root.querySelector('#pf-prefs');
          const split = (s) => String(s || '').split(/[,，、;；]/).map((x) => x.trim()).filter(Boolean).slice(0, 10);
          const num = (s) => { const n = Number(String(s || '').trim()); return String(s || '').trim() === '' || Number.isNaN(n) ? null : n; };
          const prefs = {
            city: split(f.querySelector('[name="city"]').value),
            dailyMin: num(f.querySelector('[name="dailyMin"]').value),
            workTypes: [...f.querySelectorAll('input[name="wt"]:checked')].map((x) => x.value),
            daysPerWeek: num(f.querySelector('[name="daysPerWeek"]').value),
            durationMonths: num(f.querySelector('[name="durationMonths"]').value),
            roleKeywords: split(f.querySelector('[name="roleKeywords"]').value),
            excludeKeywords: split(f.querySelector('[name="excludeKeywords"]').value),
            remoteOk: f.querySelector('[name="remoteOk"]').checked,
          };
          await App.repo.updateProfile({ preferences: prefs });
          await App.repo.addEvent('settings_saved', { section: 'preferences' });
          toast('偏好已保存', 'ok'); App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(b, false); }
      });

      // 粘贴文字解析（W1）
      const parseFrom = async (mode, btn) => {
        if (paste.parsing) return;
        if (!App.requireModel()) return;
        const text = String(paste.text || '').trim();
        if (text.length < 12) { toast('内容太短了：至少要有 12 个字，多写几句你做过的事。', 'warn'); return; }
        if (!(await App.ensureConsent())) return;
        if (btn) setBusy(btn, true);
        paste.parsing = true;
        paste.phase = 'extract';
        App.rerender();
        try {
          const drafts = await w1Extract(App.ctx, {
            text,
            source: mode === 'resume' ? 'resume_upload' : 'paste',
            mode: mode === 'resume' ? 'resume' : 'experiences',
          });
          paste.drafts = drafts.experiences.map((x, i) => ({ key: `p${i}`, experience: { ...x }, status: 'pending' }));
          paste.skills = drafts.skills;
          paste.consolidated = null;
          paste.stale = false;
          paste.profileDraft = (mode === 'resume' && ((drafts.profile && Object.keys(drafts.profile).length) || (drafts.roleKeywords || []).length))
            ? { profile: drafts.profile || {}, roleKeywords: drafts.roleKeywords || [], status: 'pending' }
            : null;
          if (!drafts.experiences.length && mode === 'resume' && paste.profileDraft) toast('没有识别到经历草稿，但提取到了基本信息，确认后可写入档案。', 'warn');
          else if (!drafts.experiences.length) toast('没有整理出可入档的经历，但记下了技能线索。', 'warn');
          paste.text = '';
          paste.parsing = false;
          paste.phase = '';
          App.rerender();
        } catch (err) {
          paste.parsing = false;
          paste.phase = '';
          toast(friendlyError(err), 'err');
          App.rerender();
        }
      };

      // 简历上传：单份解析，识别基本信息和经历
      const parseResumeDoc = async (doc, btn) => {
        if (paste.parsing) return;
        if (!App.requireModel()) return;
        if (!(await App.ensureConsent())) return;
        if (btn) setBusy(btn, true);
        paste.parsing = true;
        paste.phase = 'extract';
        App.rerender();
        try {
          const drafts = await w1Extract(App.ctx, { text: doc.text, source: 'resume_upload', mode: 'resume' });
          paste.drafts = drafts.experiences.map((x, i) => ({ key: `p${i}`, experience: { ...x }, status: 'pending' }));
          paste.skills = drafts.skills;
          paste.consolidated = null;
          paste.stale = false;
          paste.profileDraft = ((drafts.profile && Object.keys(drafts.profile).length) || (drafts.roleKeywords || []).length)
            ? { profile: drafts.profile || {}, roleKeywords: drafts.roleKeywords || [], status: 'pending' }
            : null;
          if (!drafts.experiences.length && paste.profileDraft) toast('没有识别到经历草稿，但提取到了基本信息，确认后可写入档案。', 'warn');
          else if (!drafts.experiences.length) toast('没有整理出可入档的经历，但记下了技能线索。', 'warn');
          paste.parsing = false;
          paste.phase = '';
          App.rerender();
        } catch (err) {
          paste.parsing = false;
          paste.phase = '';
          toast(friendlyError(err), 'err');
          App.rerender();
        }
      };

      // 上传的经历文档：先把全部已上传文档整合去重，再抽取成经历草稿
      const parseUploadedDocs = async () => {
        if (paste.parsing) return;
        if (!App.requireModel()) return;
        if (!paste.docs.length) { toast('先上传至少一份经历文档。', 'warn'); return; }
        if (!(await App.ensureConsent())) return;
        const docs = paste.docs.map((d) => ({ name: d.name, text: d.text }));
        const prevSaved = new Map((paste.drafts || []).filter((d) => d.status === 'saved').map((d) => [`${d.experience.title}|${d.experience.org || ''}`, true]));
        paste.parsing = true;
        paste.phase = 'consolidate';
        paste.stale = false;
        App.rerender();
        try {
          const res = await w1ExtractFromDocs(App.ctx, {
            docs, source: 'doc_upload', mode: 'experiences',
            onPhase: async (phase) => { paste.phase = phase; App.rerender(); },
          });
          paste.drafts = (res.experiences || []).map((x, i) => ({
            key: `p${i}`, experience: { ...x },
            status: prevSaved.has(`${x.title}|${x.org || ''}`) ? 'saved' : 'pending',
          }));
          paste.skills = res.skills || [];
          paste.profileDraft = null;
          paste.consolidated = {
            text: res.mergedText || '', removed: res.removed || [], notes: res.consolidateNotes || '',
            originalChars: res.originalChars || 0, mergedChars: res.mergedChars || 0, fileCount: res.fileCount || docs.length,
          };
          paste.parsing = false;
          paste.phase = '';
          if (!paste.drafts.length) toast('没有整理出可入档的经历，但记下了技能线索。', 'warn');
          else toast(`已整合 ${docs.length} 份文档并去重，生成 ${paste.drafts.length} 条经历草稿，逐条确认后入档`, 'ok');
          App.rerender();
        } catch (err) {
          paste.parsing = false;
          paste.phase = '';
          toast(friendlyError(err), 'err');
          App.rerender();
        }
      };

      // 选择经历文档：只追加到已上传列表，不覆盖前面已上传的文件
      const handleDocFiles = async (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length) return;
        if (!App.requirePersonal()) return;
        if (!App.requireModel()) return;
        if (paste.parsing) return;
        try {
          const added = [];
          for (const f of files) {
            try {
              const r = await readTextFile(f);
              if (!r.text.trim()) { toast(`${f.name} 里没有读到文字，已跳过。`, 'warn'); continue; }
              const dup = paste.docs.some((d) => d.name === f.name && d.text === r.text);
              if (dup) { toast(`${f.name} 已经在已上传列表里了，没有重复添加。`, 'warn'); continue; }
              added.push({ name: f.name, text: r.text, chars: r.text.length });
            } catch (err) {
              toast(`${f.name}：${err?.message || friendlyError(err)}`, 'err');
            }
          }
          if (!added.length) return;
          paste.docs.push(...added);
          if (paste.drafts || paste.consolidated) paste.stale = true;
          toast(`已追加 ${added.length} 份文档，当前共 ${paste.docs.length} 份。可继续上传第 ${paste.docs.length + 1} 份，或点「整合去重并解析」。`, 'ok');
          App.rerender();
        } catch (err) {
          toast(err?.message || friendlyError(err), 'err');
        }
      };

      // 选择简历：单份上传并立即识别
      const handleResumeFile = async (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length) return;
        if (!App.requirePersonal()) return;
        if (!App.requireModel()) return;
        if (paste.parsing) return;
        try {
          const f = files[0];
          const r = await readTextFile(f);
          if (!r.text.trim()) { toast(`${f.name} 里没有读到文字，已跳过。`, 'warn'); return; }
          await parseResumeDoc({ name: f.name, text: r.text, chars: r.text.length }, e.target.closest('.card')?.querySelector('#pf-upload-resume'));
        } catch (err) {
          toast(`${files[0]?.name || '文件'}：${err?.message || friendlyError(err)}`, 'err');
        }
      };

      const fileExp = root.querySelector('#pf-file-exp');
      const fileResume = root.querySelector('#pf-file-resume');
      root.querySelector('#pf-upload-exp')?.addEventListener('click', () => { if (!App.requirePersonal()) return; fileExp.value = ''; fileExp.click(); });
      root.querySelector('#pf-upload-resume')?.addEventListener('click', () => { if (!App.requirePersonal()) return; fileResume.value = ''; fileResume.click(); });
      fileExp?.addEventListener('change', handleDocFiles);
      fileResume?.addEventListener('change', handleResumeFile);
      root.querySelector('#pf-parse-docs')?.addEventListener('click', parseUploadedDocs);
      root.querySelectorAll('[data-doc-remove]').forEach((btn) => btn.addEventListener('click', () => {
        if (paste.parsing) return;
        const i = Number(btn.dataset.docRemove);
        if (!Number.isInteger(i) || !paste.docs[i]) return;
        paste.docs.splice(i, 1);
        if (paste.docs.length) paste.stale = !!(paste.drafts || paste.consolidated);
        else { paste.stale = false; paste.consolidated = null; }
        App.rerender();
      }));

      const pasteTa = root.querySelector('#pf-paste-text');
      pasteTa?.addEventListener('input', () => { paste.text = pasteTa.value; });
      root.querySelector('#pf-parse')?.addEventListener('click', async (e) => {
        paste.text = pasteTa?.value ?? paste.text;
        await parseFrom('paste', e.currentTarget);
      });

      // 简历识别到的基本信息：写入 / 忽略
      root.querySelector('#pf-apply-profile')?.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const pd = paste.profileDraft; if (!pd || pd.status !== 'pending') return;
        try {
          const p = pd.profile || {};
          const patch = {};
          for (const k of ['name', 'school', 'major', 'graduationYear', 'grade']) if (p[k]) patch[k] = p[k];
          const kws = pd.roleKeywords || [];
          if (kws.length) {
            const cur = await App.repo.getProfile();
            patch.preferences = { roleKeywords: uniq([...(cur.preferences?.roleKeywords || []), ...kws]).slice(0, 12) };
          }
          await App.repo.updateProfile(patch);
          await App.repo.addEvent('settings_saved', { section: 'resume_profile' });
          pd.status = 'saved';
          toast('基本信息已写入档案', 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); }
      });
      root.querySelector('#pf-discard-profile')?.addEventListener('click', () => {
        if (paste.profileDraft) { paste.profileDraft.status = 'discarded'; App.rerender(); }
      });

      // 技能线索 → 偏好关键词
      root.querySelector('#pf-add-skill-kws')?.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        if (!paste.skills?.length) return;
        try {
          const cur = await App.repo.getProfile();
          const kws = uniq([...(cur.preferences?.roleKeywords || []), ...paste.skills]).slice(0, 12);
          await App.repo.updateProfile({ preferences: { roleKeywords: kws } });
          toast('已加到「偏好关键词」', 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); }
      });
      root.querySelectorAll('[data-paste-act]').forEach((btn) => btn.addEventListener('click', async () => {
        const i = Number(btn.dataset.i); const d = paste.drafts?.[i]; if (!d) return;
        const act = btn.dataset.pasteAct;
        if (act === 'discard') { d.status = 'discarded'; App.rerender(); return; }
        if (act !== 'confirm') return;
        if (!App.requirePersonal()) return;
          setBusy(btn, true);
          try {
            await w1ConfirmDraft(App.ctx, { experience: d.experience });
            d.status = 'saved';
            toast('已入档；可以继续点“推断能力”', 'ok');
            App.rerender();
          } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      }));

      // 推断能力 W2
      root.querySelector('#pf-infer')?.addEventListener('click', async (e) => {
        if (!App.requireModel()) return;
        if (!(await App.ensureConsent())) return;
        const b = e.currentTarget; setBusy(b, true);
        try {
          const r = await w2Capabilities(App.ctx);
          toast(r.saved.length ? `新增 ${r.saved.length} 张能力确认卡，等你逐条确认` : '没有新的能力可推断（已有的都跳过了）', r.saved.length ? 'ok' : 'warn');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(b, false); }
      });

      // 能力确认 / 拒绝 / 改级别
      root.querySelectorAll('[data-cap-act]').forEach((btn) => btn.addEventListener('click', async () => {
        const id = btn.dataset.id; const act = btn.dataset.capAct;
        if (!App.requirePersonal()) return;
        try {
          if (act === 'reject') {
            const ok = await confirmDialog({ title: '删除这条能力？', text: '删除后匹配不会再引用它；你可以之后重新推断。', okLabel: '删除', danger: true });
            if (!ok) return;
            await confirmCapability(App.ctx, { id, action: 'reject' });
            toast('已删除', 'ok');
          } else {
            const sel = root.querySelector(`[data-cap-level="${id}"]`);
            await confirmCapability(App.ctx, { id, action: 'confirm', level: sel?.value });
            toast('已确认，这次匹配可以引用它了', 'ok');
          }
          await App.updateBadges(); App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); }
      }));
      root.querySelectorAll('[data-cap-level]').forEach((sel) => sel.addEventListener('change', async () => {
        if (!App.requirePersonal()) { App.rerender(); return; }
        try { await updateCapabilityLevel(App.ctx, { id: sel.dataset.capLevel, level: sel.value }); toast('级别已更新', 'ok'); App.rerender(); }
        catch (err) { toast(friendlyError(err), 'err'); App.rerender(); }
      }));

      // 自述能力
      root.querySelector('#pf-cap-add')?.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const nameEl = root.querySelector('#pf-cap-name'); const name = nameEl.value.trim();
        if (!name) { toast('先写能力名称', 'warn'); return; }
        const level = root.querySelector('#pf-cap-level').value;
        try {
          const now = nowIso();
          await App.repo.saveCapability({ id: nid('cap'), name: name.slice(0, 40), level: CAP_LEVELS.includes(level) ? level : '了解', source: '自述', status: 'confirmed', evidence: [], evidenceText: '', reason: '自述能力：用户手动添加，没有经历原文引用', createdAt: now, updatedAt: now, confirmedAt: now });
          await App.repo.addEvent('capability_confirmed', { name, level, source: '自述' });
          toast('已添加为自述能力', 'ok'); App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); }
      });

      // 待补清单
      root.querySelector('#pf-gap-add')?.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const el = root.querySelector('#pf-gap-new'); const g = el.value.trim();
        if (!g) return;
        const prof = await App.repo.getProfile();
        await App.repo.updateProfile({ gaps: uniq([...(prof.gaps || []), g]).slice(0, 30) });
        toast('已加入待补清单', 'ok'); App.rerender();
      });
      root.querySelectorAll('[data-gap-del]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const prof = await App.repo.getProfile();
        await App.repo.updateProfile({ gaps: (prof.gaps || []).filter((g) => g !== btn.dataset.gapDel) });
        App.rerender();
      }));

      // 经历编辑 / 删除
      root.querySelectorAll('[data-exp-edit]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const e = await App.repo.getExperience(btn.dataset.expEdit);
        if (!e) { toast('这段经历找不到了', 'err'); return; }
        openExperienceModal({
          existing: e,
          onSave: async (rec) => {
            await App.repo.saveExperience({ ...rec, createdAt: e.createdAt });
            await App.repo.addEvent('experience_updated', { title: rec.title }, rec.id);
            toast('经历已更新', 'ok'); App.rerender();
          },
        });
      }));
      root.querySelectorAll('[data-exp-del]').forEach((btn) => btn.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const e = await App.repo.getExperience(btn.dataset.expDel);
        const ok = await confirmDialog({ title: '删除这段经历？', text: `「${e?.title || ''}」删除后不可恢复；引用它的能力证据会保留文字，但不再有对应经历。`, okLabel: '删除', danger: true });
        if (!ok) return;
        await App.repo.deleteExperience(btn.dataset.expDel);
        await App.repo.addEvent('experience_deleted', { title: e?.title || '' }, btn.dataset.expDel);
        toast('已删除', 'ok'); await App.updateBadges(); App.rerender();
      }));

      // 粘贴草稿编辑
      root.querySelectorAll('[data-paste-act="edit"]').forEach((btn) => btn.addEventListener('click', () => {
        const i = Number(btn.dataset.i); const d = paste.drafts?.[i]; if (!d) return;
        openExperienceModal({
          existing: d.experience,
          onSave: async (rec) => { d.experience = { ...d.experience, ...rec }; App.rerender(); },
        });
      }));
    },
  };
}
