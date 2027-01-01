// 简历：版本列表 + Markdown 编辑器（左编辑右预览）+ 导出 Markdown
import { esc, toast, confirmDialog, setBusy, download, renderMarkdown } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { w5TailorResume, w5SaveResume, markResumeExported } from '../../core/workflows.js';
import { emptyState } from '../components.js';
import { fmtDate, safeFileName, truncate } from '../../shared/util.js';
import { COPY } from '../../shared/constants.js';

function exportName(title) {
  return `简历_${safeFileName(title || '未命名')}_${fmtDate(new Date().toISOString())}.md`;
}

export async function render(params, App) {
  const repo = App.repo;
  const id = params.id;
  const readOnly = App.isDemo();

  /* ---------- 列表 ---------- */
  if (!id) {
    const [resumes, jobs] = await Promise.all([repo.listResumes(), repo.listJobs()]);
    const jobById = Object.fromEntries(jobs.map((j) => [j.id, j]));
    const html = `
    ${readOnly ? `<div class="banner banner-demo"><b>示例模式：</b>${esc(COPY.demoBanner)}可以随便点，不会写入你的档案，也不会调用模型。</div>` : ''}
    <div class="page-head">
      <div><h1>简历</h1><div class="sub">每份简历都是一个独立版本：可以对着某个岗位和匹配结论生成，也可以生成通用稿。改完点「另存为新版本」保留修改；目前支持导出 Markdown（.md）文件。</div></div>
      <div class="actions">
        <a class="btn btn-ghost" href="#/jobs">从岗位详情生成针对性简历</a>
        ${readOnly ? '' : `<button class="btn" id="rs-general" type="button"><span class="spinner"></span><span class="btn-label">生成通用简历草稿</span></button>`}
      </div>
    </div>
    ${resumes.length ? resumes.map((r) => {
      const job = r.jobId ? jobById[r.jobId] : null;
      return `<div class="card tight">
        <div class="row between top">
          <div style="flex:1;min-width:220px">
            <b style="font-size:15px">${esc(r.title)}</b>
            <div class="row" style="margin-top:5px">
              <span class="badge ${r.mode === 'general' ? 'badge-soft' : 'badge-source'}">${r.mode === 'general' ? '通用草稿' : '针对岗位'}</span>
              ${job ? `<a class="tag" href="#/jobs/${encodeURIComponent(job.id)}" title="打开对应岗位">${esc(job.company || '')} · ${esc(job.title)}</a>` : ''}
              <span class="tag">保存于 ${esc(fmtDate(r.createdAt))}</span>
              <span class="tag">${esc(r.model || '未知模型')}</span>
              ${r.exportedAt ? `<span class="tag">已导出 ${esc(fmtDate(r.exportedAt))}</span>` : ''}
            </div>
            <div class="small muted" style="margin-top:6px">${esc(truncate((r.markdown || '').replace(/[#*`>-]/g, ' '), 140))}</div>
          </div>
          <div class="row">
            <a class="btn btn-sm" href="#/resume/${encodeURIComponent(r.id)}">打开</a>
            <button class="btn btn-ghost btn-sm" type="button" data-rs-export="${r.id}">导出 Markdown</button>
            ${readOnly ? '' : `<button class="btn btn-danger btn-sm" type="button" data-rs-del="${r.id}">删除</button>`}
          </div>
        </div>
      </div>`;
    }).join('') : `<div class="card flat">${emptyState('还没有保存过简历版本', readOnly ? '' : '两种方式：① 打开一个已匹配的岗位，点「生成针对性简历草稿」；② 点右上角“生成通用简历草稿”。草稿会让你检查、修改后再保存。', '<a class="btn btn-sm" href="#/jobs">去岗位</a>')}</div>`}
    <p class="small muted">小提示：简历内容只取自你已确认的经历与能力。想投 Word 或 PDF 版本时，把导出的 .md 文件里的内容复制到你常用的排版工具里再导出即可。</p>`;

    return {
      title: '简历',
      html,
      sidebarCtx: { title: '简历', data: { count: resumes.length, items: resumes.map((r) => ({ title: r.title, jobId: r.jobId, mode: r.mode, exported: !!r.exportedAt })) } },
      mount(root) {
        root.querySelector('#rs-general')?.addEventListener('click', async (e) => {
          if (!App.requirePersonal()) return;
          if (!App.requireModel()) return;
          if (!(await App.ensureConsent())) return;
          const btn = e.currentTarget; setBusy(btn, true);
          try {
            const draft = await w5TailorResume(App.ctx, { mode: 'general' });
            App.setPendingResume(draft);
            toast('通用简历草稿已生成，检查后再保存', 'ok');
            App.nav('#/resume/new');
          } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
        });
        root.querySelectorAll('[data-rs-export]').forEach((btn) => btn.addEventListener('click', async () => {
          const r = await repo.getResume(btn.dataset.rsExport); if (!r) return;
          download(exportName(r.title), r.markdown || '', 'text/markdown');
          if (!readOnly) await markResumeExported(App.ctx, { id: r.id });
          toast('已导出 Markdown 文件', 'ok');
          App.rerender();
        }));
        root.querySelectorAll('[data-rs-del]').forEach((btn) => btn.addEventListener('click', async () => {
          if (!App.requirePersonal()) return;
          const r = await repo.getResume(btn.dataset.rsDel);
          const ok = await confirmDialog({ title: '删除这个简历版本？', text: `「${r?.title || ''}」删除后不可恢复。`, okLabel: '删除', danger: true });
          if (!ok) return;
          await repo.deleteResume(btn.dataset.rsDel);
          toast('已删除', 'ok'); App.rerender();
        }));
      },
    };
  }

  /* ---------- 编辑器（新建草稿 / 打开已保存版本） ---------- */
  let draft = null; let saved = null;
  if (id === 'new') {
    draft = App.pendingResume;
    if (!draft) {
      return { title: '简历草稿', html: `<div class="card">${emptyState('没有待保存的简历草稿', '草稿可能已过期或页面被刷新。请回到岗位详情重新生成，或在简历页生成通用草稿。', '<a class="btn btn-sm" href="#/resume">回到简历</a>')}</div>` };
    }
  } else {
    saved = await repo.getResume(id);
    if (!saved) return { title: '找不到简历', html: `<div class="card">${emptyState('找不到这份简历', '它可能已被删除。', '<a class="btn btn-sm" href="#/resume">回到简历</a>')}</div>` };
  }
  const title = draft ? draft.title : saved.title;
  const md = draft ? draft.markdown : saved.markdown;

  const html = `
  <div class="page-head">
    <div><div class="small"><a href="#/resume">← 简历</a></div><h1 style="margin-top:4px">${esc(title)}</h1>
      <div class="sub">${draft ? '这是刚生成的<b>草稿，尚未保存</b>。改完点「保存为新版本」。' : `已保存版本 · ${esc(fmtDate(saved.createdAt))} · ${esc(saved.model || '未知模型')}。直接改这里不会改坏已保存版本；要保留修改请点「另存为新版本」。`}</div>
    </div>
    <div class="actions">
      ${draft
        ? `<button class="btn" id="rs-save" type="button" ${readOnly ? 'disabled' : ''}><span class="spinner"></span><span class="btn-label">保存为新版本</span></button>
           <button class="btn btn-ghost" id="rs-discard" type="button">丢弃草稿</button>`
        : `<button class="btn" id="rs-save-new" type="button" ${readOnly ? 'disabled' : ''}><span class="spinner"></span><span class="btn-label">另存为新版本</span></button>`}
      <button class="btn btn-ghost" id="rs-export" type="button">导出 Markdown</button>
    </div>
  </div>
  ${draft && draft.jobId ? `<div class="banner banner-info">这份草稿对应岗位：<a href="#/jobs/${encodeURIComponent(draft.jobId)}">打开岗位与匹配</a>。草稿只使用你已确认的经历与能力，末尾「说明」一节会列出目前的缺口，保存前请逐条核对。</div>` : ''}
  <div class="grid-2">
    <div class="card">
      <h2>Markdown 源稿</h2>
      <p class="hint">左边改，右边实时预览。删改时注意：只写你真正做过的内容，不要新增没做过的职责或数字。</p>
      <textarea id="rs-md" class="markdown-edit" spellcheck="false" ${readOnly ? 'readonly' : ''}>${esc(md)}</textarea>
    </div>
    <div class="card">
      <h2>预览</h2>
      <p class="hint">右侧实时显示排版效果；改了左边，右边会跟着更新。</p>
      <div class="md-preview" id="rs-preview">${renderMarkdown(md)}</div>
    </div>
  </div>`;

  return {
    title: draft ? '简历草稿' : saved.title,
    html,
    sidebarCtx: { title: '简历编辑', data: { title, isDraft: !!draft, jobId: draft?.jobId || saved?.jobId || null, mode: draft?.mode || saved?.mode, chars: md.length } },
    mount(root) {
      const ta = root.querySelector('#rs-md'); const pv = root.querySelector('#rs-preview');
      ta.addEventListener('input', () => { pv.innerHTML = renderMarkdown(ta.value); });
      const doExport = async () => {
        download(exportName(title), ta.value, 'text/markdown');
        if (saved) { if (!readOnly) await markResumeExported(App.ctx, { id: saved.id }); toast('已导出 Markdown，并记录“已导出”', 'ok'); App.rerender(); }
        else toast('已导出当前编辑内容（草稿尚未保存为版本）', 'ok');
      };
      root.querySelector('#rs-export').addEventListener('click', doExport);

      root.querySelector('#rs-save')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const text = ta.value.trim();
          if (text.length < 80) { toast('简历内容太短，先补全再保存。', 'warn'); setBusy(btn, false); return; }
          const rec = await w5SaveResume(App.ctx, { draft: { ...draft, markdown: text }, title: draft.title });
          App.clearPendingResume();
          toast('已保存为新版本', 'ok');
          App.nav(`#/resume/${encodeURIComponent(rec.id)}`);
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });
      root.querySelector('#rs-discard')?.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: '丢弃这份草稿？', text: '丢弃后需要重新生成。', okLabel: '丢弃', danger: true });
        if (!ok) return;
        App.clearPendingResume(); App.nav('#/resume');
      });
      root.querySelector('#rs-save-new')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const text = ta.value.trim();
          if (text.length < 80) { toast('简历内容太短，先补全再保存。', 'warn'); setBusy(btn, false); return; }
          const rec = await w5SaveResume(App.ctx, { draft: { ...saved, markdown: text }, title: saved.title });
          toast('已另存为新版本', 'ok');
          App.nav(`#/resume/${encodeURIComponent(rec.id)}`);
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });
    },
  };
}
