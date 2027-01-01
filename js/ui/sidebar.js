// 右侧 Agent 侧栏：档案页 = 建档 Agent（聊天→草稿卡→确认入档）；其它页 = 页面助手（只读当前页数据作答）
import App from '../app.js';
import { esc, toast, openModal, setBusy, copyText } from './dom.js';
import { w1Extract, w1ConfirmDraft, confirmCapability, updateCapabilityLevel } from '../core/workflows.js';
import { buildExplain } from '../llm/prompts.js';
import { friendlyError } from '../llm/errors.js';
import { nid, truncate, uniq } from '../shared/util.js';
import { CAP_LEVELS, COPY } from '../shared/constants.js';

const sb = () => App.sidebar;

export function toggleSidebar(force) {
  App.sidebar.open = typeof force === 'boolean' ? force : !App.sidebar.open;
  document.body.classList.toggle('sidebar-open', App.sidebar.open);
  renderSidebar();
  if (App.sidebar.open) setTimeout(() => document.getElementById('sb-input')?.focus(), 60);
}

export function renderSidebar() {
  const root = document.getElementById('sidebar');
  if (!root) return;
  const mode = App.sidebar.mode || 'explain';
  const msgs = App.sidebar.messages || [];
  const isDemo = App.isDemo();
  const modeLabel = mode === 'build' ? '建档 Agent' : '页面助手';
  const placeholder = mode === 'build'
    ? '说说你做过的事：课程项目、实习、科研、社团…'
    : '问问这个页面：这些数字什么意思？我下一步做什么？';
  const suggestions = mode === 'build'
    ? ['我做过一个课程项目：和 3 个同学一起研究康德的时间观，我负责查文献和写第三章', '我在一家创业公司实习过两个月，帮老板整理用户反馈、画原型、写需求文档']
    : ['这个页面是什么意思？', '我现在下一步该做什么？'];

  const listHtml = msgs.length ? msgs.map(renderMessage).join('') : renderEmpty(mode);
  root.innerHTML = `
    <div class="sidebar-head">
      <div><b>${esc(modeLabel)}</b><div class="mode-hint">${isDemo ? '示例模式 · 不调用模型' : (App.llm.configured ? `模型：${esc(App.settings?.model?.model || '')}` : '未配置模型 Key')}</div></div>
      <button class="btn btn-ghost btn-sm" data-act="sb-close" type="button">关闭</button>
    </div>
    <div class="sidebar-body" id="sb-body">${listHtml}</div>
    <div class="sidebar-foot">
      <textarea id="sb-input" placeholder="${esc(placeholder)}" rows="2">${esc(App.sidebar.input || '')}</textarea>
      <button class="btn" id="sb-send" type="button"><span class="spinner"></span><span class="btn-label">发送</span></button>
    </div>`;

  const body = root.querySelector('#sb-body');
  body.scrollTop = body.scrollHeight;
  const input = root.querySelector('#sb-input');
  input.addEventListener('input', () => { App.sidebar.input = input.value; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  root.querySelector('#sb-send').addEventListener('click', send);
  root.querySelectorAll('[data-act="sb-close"]').forEach((b) => b.addEventListener('click', () => toggleSidebar(false)));
  root.querySelectorAll('[data-act="sb-suggest"]').forEach((b) => b.addEventListener('click', () => { input.value = b.dataset.text; App.sidebar.input = input.value; send(); }));
  root.querySelectorAll('[data-act="draft-save"]').forEach((b) => b.addEventListener('click', () => saveDraft(b.dataset.msg, b.dataset.draft, b)));
  root.querySelectorAll('[data-act="draft-edit"]').forEach((b) => b.addEventListener('click', () => editDraft(b.dataset.msg, b.dataset.draft)));
  root.querySelectorAll('[data-act="draft-discard"]').forEach((b) => b.addEventListener('click', () => { const d = findDraft(b.dataset.msg, b.dataset.draft); if (d) { d.status = 'discarded'; renderSidebar(); } }));
  root.querySelectorAll('[data-act="skill-add"]').forEach((b) => b.addEventListener('click', () => addSkills(b.dataset.msg)));
  root.querySelectorAll('[data-act="sb-copy"]').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.text || '')));
}

function renderEmpty(mode) {
  const tips = mode === 'build'
    ? '我是建档 Agent：像聊天一样讲讲你做过的事（课程项目、实习、科研、社团都行）。我会把它们整理成经历草稿，<b>你点「确认入档」后才会写进档案</b>。'
    : `我只看得到当前页面的数据，可以帮你解释页面上的数字和下一步该做什么。<br>${App.isDemo() ? '示例模式下不调用模型。' : '回答会显示在这里。'}`;
  const sug = mode === 'build'
    ? ['我做过一个课程项目：和 3 个同学一起研究康德的时间观，我负责查文献和写第三章', '我在一家创业公司实习过两个月，帮老板整理用户反馈、画原型、写需求文档']
    : ['这个页面是什么意思？', '我现在下一步该做什么？'];
  return `<div class="sidebar-empty">${tips}${sug.map((s) => `<button class="sug" type="button" data-act="sb-suggest" data-text="${esc(s)}">“${esc(s)}”</button>`).join('')}</div>`;
}

function renderMessage(m, idx) {
  if (m.loading) return `<div class="msg assistant"><span class="muted">正在想…</span></div>`;
  if (m.role === 'user') return `<div class="msg user">${esc(m.text)}</div>`;
  let html = `<div class="msg ${m.role}">${esc(m.text || '')}`;
  if (m.drafts && m.drafts.length) html += m.drafts.map((d) => renderDraft(m.id, d)).join('');
  if (m.skills && m.skills.length) {
    html += `<div class="draft-foot" style="margin-top:8px">${m.skills.map((s) => `<span class="tag">${esc(s)}</span>`).join('')}</div>`;
    html += `<div class="msg-actions"><button class="btn btn-ghost btn-sm" type="button" data-act="skill-add" data-msg="${m.id}">把这些线索加到偏好关键词</button></div>`;
  }
  html += '</div>';
  return html;
}

function renderDraft(msgId, d) {
  const e = d.experience;
  const st = d.status;
  return `<div class="draft ${st === 'discarded' ? 'rejected' : ''}">
    <div class="draft-head">${esc(e.title)} ${e.org ? `<span class="tag">${esc(e.org)}</span>` : ''}${e.role ? `<span class="tag">${esc(e.role)}</span>` : ''}${st === 'saved' ? '<span class="badge badge-satisfied">已入档</span>' : st === 'discarded' ? '<span class="badge badge-unknown">已丢弃</span>' : ''}</div>
    <div class="small muted">${esc(e.start || '时间未填')} – ${esc(e.end || '')}</div>
    <ul>${(e.actions || []).map((a) => `<li>${esc(a)}</li>`).join('')}</ul>
    ${(e.results || []).length ? `<div class="small"><b>结果：</b>${(e.results || []).map(esc).join('；')}</div>` : ''}
    ${e.rawText ? `<div class="quote">原话：${esc(e.rawText)}</div>` : ''}
    ${st === 'pending' ? `<div class="draft-foot">
      <button class="btn btn-sm" type="button" data-act="draft-save" data-msg="${msgId}" data-draft="${d.key}">确认入档</button>
      <button class="btn btn-ghost btn-sm" type="button" data-act="draft-edit" data-msg="${msgId}" data-draft="${d.key}">先改一改</button>
      <button class="btn btn-quiet btn-sm" type="button" data-act="draft-discard" data-msg="${msgId}" data-draft="${d.key}">这不是我做的 / 丢弃</button>
    </div>` : ''}
  </div>`;
}

function findMsg(id) { return (App.sidebar.messages || []).find((m) => m.id === id); }
function findDraft(msgId, key) { return findMsg(msgId)?.drafts?.find((d) => d.key === key); }

async function send() {
  const input = document.getElementById('sb-input');
  const text = (input?.value || '').trim();
  if (!text) { toast('先写点什么再发送', 'warn'); return; }
  if (App.sidebar.busy) return;
  App.sidebar.input = '';
  const mode = App.sidebar.mode || 'explain';
  if (mode === 'build') await sendBuild(text); else await sendExplain(text);
}

async function sendBuild(text) {
  if (!App.requireModel()) return;
  if (!(await App.ensureConsent())) return;
  const list = App.sidebar.messages;
  list.push({ id: nid('m'), role: 'user', text });
  const msg = { id: nid('m'), role: 'assistant', text: '', loading: true };
  list.push(msg);
  App.sidebar.busy = true; renderSidebar();
  try {
    const drafts = await w1Extract(App.ctx, { text, source: 'sidebar' });
    msg.loading = false;
    msg.drafts = drafts.experiences.map((e, i) => ({ key: `d${i}`, experience: { ...e }, status: 'pending' }));
    msg.skills = drafts.skills || [];
    msg.text = drafts.experiences.length
      ? `我从这段话里整理出 ${drafts.experiences.length} 段经历草稿${drafts.skills.length ? `，还有 ${drafts.skills.length} 个技能线索` : ''}。确认后才会写进档案：`
      : '这段话里没有整理出可入档的经历。你可以再说具体一点：做了什么、怎么做、结果是什么。';
  } catch (e) {
    msg.loading = false; msg.text = friendlyError(e);
  } finally {
    App.sidebar.busy = false;
  }
  renderSidebar();
}

async function saveDraft(msgId, key, btn) {
  const d = findDraft(msgId, key);
  if (!d || d.status !== 'pending') return;
  if (!App.requirePersonal()) return;
  setBusy(btn, true);
  try {
    await w1ConfirmDraft(App.ctx, { experience: d.experience });
    d.status = 'saved';
    const m = findMsg(msgId);
    if (m) m.text = m.text.replace(/确认后才会写进档案：?/, '已入档。还可以继续补充，或到下面「推断能力」：');
    toast('已写进你的档案', 'ok');
    await App.updateBadges(); App.rerender(); renderSidebar();
  } catch (e) { toast(friendlyError(e), 'err'); setBusy(btn, false); }
}

function editDraft(msgId, key) {
  const d = findDraft(msgId, key);
  if (!d) return;
  const e = d.experience;
  const body = `<div class="form-grid">
    <div class="field span-2"><label>一句话概括</label><input type="text" id="ed-title" value="${esc(e.title)}"></div>
    <div class="field"><label>组织 / 课程 / 公司（可空）</label><input type="text" id="ed-org" value="${esc(e.org || '')}"></div>
    <div class="field"><label>你的角色（可空）</label><input type="text" id="ed-role" value="${esc(e.role || '')}"></div>
    <div class="field"><label>开始（可空）</label><input type="text" id="ed-start" value="${esc(e.start || '')}"></div>
    <div class="field"><label>结束（可空）</label><input type="text" id="ed-end" value="${esc(e.end || '')}"></div>
    <div class="field span-2"><label>你做了什么（一行一条）</label><textarea id="ed-actions" rows="4">${esc((e.actions || []).join('\n'))}</textarea></div>
    <div class="field span-2"><label>结果 / 产出（一行一条，可空）</label><textarea id="ed-results" rows="2">${esc((e.results || []).join('\n'))}</textarea></div>
  </div>`;
  openModal({
    title: '改一改草稿', desc: '只写你真的做过的事；改完仍要点「确认入档」才会写进档案。', body, wide: true,
    actions: [
      { label: '取消', kind: 'ghost' },
      {
        label: '保存草稿', kind: 'primary',
        onClick: (close, bodyEl) => {
          const v = (id) => bodyEl.querySelector(`#${id}`).value.trim();
          if (!v('ed-title')) { toast('概括不能为空', 'warn'); return false; }
          const acts = v('ed-actions').split('\n').map((s) => s.trim()).filter(Boolean);
          if (!acts.length) { toast('至少写一条你做了什么', 'warn'); return false; }
          d.experience = {
            title: v('ed-title'), org: v('ed-org'), role: v('ed-role'), start: v('ed-start'), end: v('ed-end'),
            actions: acts.slice(0, 8), results: v('ed-results').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 5), rawText: e.rawText || '',
          };
          renderSidebar();
        },
      },
    ],
  });
}

async function addSkills(msgId) {
  const m = findMsg(msgId);
  if (!m || !m.skills?.length) return;
  if (!App.requirePersonal()) return;
  try {
    const p = await App.repo.getProfile();
    const kws = uniq([...(p.preferences.roleKeywords || []), ...m.skills]).slice(0, 12);
    await App.repo.updateProfile({ preferences: { roleKeywords: kws } });
    await App.repo.addEvent('experience_updated', { action: 'skills_added_to_preferences', skills: m.skills });
    toast('已加到「偏好关键词」', 'ok');
    App.rerender();
  } catch (e) { toast(friendlyError(e), 'err'); }
}

async function sendExplain(text) {
  const list = App.sidebar.messages;
  list.push({ id: nid('m'), role: 'user', text });
  const msg = { id: nid('m'), role: 'assistant', text: '', loading: true };
  list.push(msg);
  App.sidebar.busy = true; renderSidebar();
  const ctx = App.sidebar.ctx || { title: '当前页面', data: {} };
  try {
    if (App.isDemo()) {
      msg.loading = false;
      msg.text = `示例模式下不调用模型。下面是当前页面的数据摘要：\n${truncate(JSON.stringify(ctx.data || {}), 500)}`;
    } else if (!App.llm.configured) {
      msg.loading = false;
      msg.text = '还没有配置模型 Key。到「设置与数据」填好 Key、模型名和 Base URL 后，就可以基于当前页面回答你。';
    } else if (!(await App.ensureConsent())) {
      msg.loading = false; msg.text = '已取消发送。';
    } else {
      const hist = list.filter((m) => m.id !== msg.id && !m.loading && m.text && (m.role === 'user' || m.role === 'assistant')).map((m) => ({ role: m.role, content: m.text })).slice(-6);
      const p = buildExplain({ pageTitle: ctx.title, context: ctx.data || {}, question: text, history: hist });
      const { text: ans } = await App.llm.chat([{ role: 'system', content: p.system }, { role: 'user', content: p.user }], { temperature: 0.3, maxTokens: 600 });
      msg.loading = false; msg.text = ans.trim();
    }
  } catch (e) {
    msg.loading = false; msg.text = friendlyError(e);
  } finally {
    App.sidebar.busy = false;
  }
  renderSidebar();
}
