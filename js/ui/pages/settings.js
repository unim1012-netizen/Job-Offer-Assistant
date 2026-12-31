// 设置与数据：模型（用户自带 Key）、模式切换、导出 / 导入 / 清空、隐私与边界
import { esc, toast, confirmDialog, setBusy, download } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { importAll, clearAllData, exportAll } from '../../core/workflows.js';
import { importSummary } from '../../core/schema.js';
import { exportJsonText, exportMarkdownName, buildExportMarkdown, EXPORT_JSON_NAME } from '../../core/exportImport.js';
import { COPY, APP_VERSION, SNAPSHOT_LABEL } from '../../shared/constants.js';
import { fmtDateTime, fmtDate } from '../../shared/util.js';

export async function render(_params, App) {
  const repo = App.repo;
  const demo = App.isDemo();
  const s = App.settings || {};
  const m = s.model || {};
  const hasKey = !!m.apiKey;
  const [stats, snapCount] = await Promise.all([repo.stats(), demo ? Promise.resolve(3) : repo.listJobs().then((j) => j.filter((x) => x.source === 'snapshot_boss_2026-12-18').length)]);
  const dataset = App.snapshotMeta?.count || snapCount;

  const html = `
  <div class="page-head"><div><h1>设置与数据</h1><div class="sub">模型用你自己的 Key；数据存在这台浏览器。这里也是“我到底存了你什么、什么东西会离开这台电脑”的说明页。</div></div></div>

  <div class="card">
    <h2>模型（OpenAI 兼容） ${hasKey ? '<span class="badge badge-satisfied">已填写 Key</span>' : '<span class="badge badge-unknown">未配置</span>'}</h2>
    <p class="hint">${esc(COPY.modelCall)} Key 只保存在这台浏览器的本地数据库里，不会写进导出包，也不会发到除你填写的 Base URL 之外的任何地方。</p>
    ${demo ? '<div class="banner banner-demo">当前是示例模式：不读取也不使用这里的模型设置；切回「我的档案」后才会生效。</div>' : ''}
    <div class="form-grid">
      <div class="field"><label>Base URL</label><input type="text" id="st-base" value="${esc(demo ? '' : m.baseUrl || '')}" placeholder="https://api.openai.com/v1" autocomplete="off" ${demo ? 'disabled' : ''}></div>
      <div class="field"><label>模型名</label><input type="text" id="st-model" value="${esc(demo ? '' : m.model || '')}" placeholder="例如 gpt-4o-mini / deepseek-chat" autocomplete="off" ${demo ? 'disabled' : ''}></div>
      <div class="field span-2"><label>API Key</label><input type="password" id="st-key" value="" placeholder="${hasKey ? '已保存（留空表示不修改）' : 'sk-…'}" autocomplete="off" ${demo ? 'disabled' : ''}><div class="help">必须是支持浏览器直接调用（CORS）且提供 OpenAI 兼容 /chat/completions 的服务。</div></div>
    </div>
    <div class="row" style="margin-top:12px">
      <button class="btn" id="st-save" type="button" ${demo ? 'disabled' : ''}>保存模型设置</button>
      <button class="btn btn-ghost" id="st-test" type="button" ${demo ? 'disabled' : ''}><span class="spinner"></span><span class="btn-label">测试连接</span></button>
      ${hasKey && !demo ? '<button class="btn btn-danger" id="st-clear-key" type="button">清除 Key</button>' : ''}
      <span class="small muted">${m.lastTestedAt ? `上次测试：${esc(fmtDateTime(m.lastTestedAt))} · ${m.lastTestOk ? '通过' : '失败'}` : ''}</span>
    </div>
  </div>

  <div class="card">
    <h2>使用模式</h2>
    <p class="hint">示例模式用一份<b>虚构数据</b>（林小满 + 3 个虚构岗位）演示完整链路，<b>只读、不调用模型、不改你的档案</b>。</p>
    <div class="row">
      ${demo ? '<button class="btn" id="st-exit-demo" type="button">退出示例，回到我的档案</button>' : '<button class="btn btn-ghost" id="st-enter-demo" type="button">进入示例模式（看虚构示例）</button>'}
      <span class="small muted">当前：${demo ? '示例模式' : '个人模式（你自己的档案）'}</span>
    </div>
  </div>

  <div class="card">
    <h2>数据：导出 / 导入 / 清空</h2>
    <p class="hint">本地存储可能被浏览器清理（清缓存、无痕结束、Safari 的 7 天限制等）。<b>请定期导出备份</b>；换电脑或换浏览器时用导入恢复。</p>
    <div class="table-wrap"><table class="table">
      <thead><tr><th>存在这台浏览器的内容</th><th>数量</th></tr></thead>
      <tbody>
        <tr><td>经历</td><td>${stats.experiences}</td></tr>
        <tr><td>能力（含待确认）</td><td>${stats.capabilities}</td></tr>
        <tr><td>方向假设</td><td>${stats.directions}</td></tr>
        <tr><td>目标</td><td>${stats.targets}</td></tr>
        <tr><td>岗位（快照 ${demo ? 3 : dataset} + 你粘贴的 ${Math.max(0, stats.jobs - (demo ? 3 : dataset))}）</td><td>${stats.jobs}</td></tr>
        <tr><td>匹配结论</td><td>${stats.matches}</td></tr>
        <tr><td>简历版本</td><td>${stats.resumes}</td></tr>
        <tr><td>投递记录</td><td>${stats.applications}</td></tr>
        <tr><td>面试准备与复盘</td><td>${stats.interviews}</td></tr>
        <tr><td>本机事件记录</td><td>${stats.events}</td></tr>
      </tbody>
    </table></div>
    <div class="row" style="margin-top:12px">
      <button class="btn" id="st-export-json" type="button">导出 JSON 备份</button>
      <button class="btn btn-ghost" id="st-export-md" type="button">导出 Markdown 可读备份</button>
      <button class="btn btn-ghost" id="st-import" type="button" ${demo ? 'disabled' : ''}>导入 JSON 备份</button>
      <input type="file" id="st-import-file" accept=".json,application/json" hidden>
      <button class="btn btn-danger" id="st-clear" type="button" ${demo ? 'disabled' : ''}>清空我的数据</button>
    </div>
    <p class="small muted" style="margin-top:10px">导出包：${esc(EXPORT_JSON_NAME)} 的格式（kind=joa_export，schemaVersion 1.0），<b>不含 API Key</b>，不含快照岗位。导入是“替换”：导入包里的经历/能力/方向/目标/匹配/简历/投递/面试会替换当前同名的全部记录；模型设置与你粘贴的岗位会保留合并。</p>
  </div>

  <div class="card">
    <h2>隐私与边界（请读完再决定信多少）</h2>
    <ul style="margin:6px 0 0;padding-left:18px;font-size:13.5px">
      <li><b>存在哪里：</b>所有档案数据存在这台浏览器的 IndexedDB（库名 joa_db）；没有账号、没有云同步、没有服务器接收你的档案。API Key 也只存在本地。</li>
      <li><b>唯一的对外发送：</b>点“生成 / 匹配 / 推断 / 总结”这类按钮时，<b>本次任务需要的片段</b>（例如经历要点、目标偏好、JD 文本、复盘文字）会发给你自己配置的模型服务商（用你的 Key）。第一次向某个地址发送前会弹窗确认，你可以取消。</li>
      <li><b>不说“永不出本机”：</b>一旦用模型，片段确实会离开这台电脑、到达你选的模型服务商；不配 Key 时应用不会发出任何模型请求。</li>
      <li><b>本地存储会丢：</b>清除浏览器数据、换浏览器/电脑、隐私模式、Safari 的站点数据清理都会让档案消失。请用上面的“导出备份”。</li>
      <li><b>你的权利靠功能实现：</b>看（各页面 + 首页变化记录）· 导出（JSON / Markdown）· 导入（换设备恢复）· 删除（清空我的数据）· 撤回（能力卡点“不是我的”即删除；模型服务商那边请按其政策处理）。</li>
      <li><b>岗位快照：</b>${esc(SNAPSHOT_LABEL)}，由本地采集脚本产出并脱敏（移除招聘者姓名与联系方式、链接追踪参数），仅用于演示与学习，不代表平台授权或全部在招岗位。</li>
      <li><b>不做的事：</b>不自动投递、不卖岗位、不做 Offer 比较与薪资预测、不做通过率承诺、不收集使用统计（本机统计只给你自己看）。</li>
    </ul>
  </div>

  <div class="card flat">
    <h2>关于</h2>
    <p class="small muted" style="margin:0">求职助手 Job-Offer-Assistant v${esc(APP_VERSION)} · 纯静态网页（原生 HTML / CSS / ES Modules，无框架、无构建、无后端）。<br>定位：不依赖任何平台的 AI 求职 Agent——记忆归你，证据可查，结论可改。<br>快照数据集：${esc(App.snapshotMeta?.datasetId || 'snapshot_2026-12-18')} · 采集日期 ${esc(App.snapshotMeta?.capturedAt || '2026-12-18')} · ${dataset} 条。 · <a href="#/offer">Offer 比较（暂未做）</a></p>
  </div>`;

  return {
    title: '设置与数据',
    html,
    sidebarCtx: { title: '设置与数据', data: { configured: App.llm.configured && !demo, mode: App.mode, model: demo ? null : { baseUrlHost: m.baseUrl || null, model: m.model || null, hasKey }, counts: stats } },
    mount(root) {
      root.querySelector('#st-save')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const baseUrl = root.querySelector('#st-base').value.trim();
          const model = root.querySelector('#st-model').value.trim();
          const apiKey = root.querySelector('#st-key').value.trim();
          if (!baseUrl || !model) { toast('Base URL 和模型名都要填。', 'warn'); setBusy(btn, false); return; }
          await App.saveModelSettings({ baseUrl, apiKey, model });
          await App.repo.addEvent('settings_saved', { section: 'model', model });
          if (apiKey) await App.repo.addEvent('api_key_set', {});
          toast('模型设置已保存在这台浏览器', 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });

      root.querySelector('#st-test')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const btn = e.currentTarget;
        const baseUrl = root.querySelector('#st-base').value.trim();
        const model = root.querySelector('#st-model').value.trim();
        const apiKey = root.querySelector('#st-key').value.trim();
        if (!baseUrl || !model || (!apiKey && !hasKey)) { toast('先把 Base URL、模型名、Key 都填上再测试。', 'warn'); return; }
        if (apiKey || baseUrl !== (m.baseUrl || '') || model !== (m.model || '')) {
          await App.saveModelSettings({ baseUrl, apiKey: apiKey || m.apiKey, model });
        }
        setBusy(btn, true);
        try {
          if (!(await App.ensureConsent())) { setBusy(btn, false); return; }
          const txt = await App.llm.testConnection();
          const cur = await App.repo.getSettings();
          await App.repo.saveSettings({ model: { ...cur.model, lastTestedAt: new Date().toISOString(), lastTestOk: true } });
          App.settings = await App.repo.getSettings();
          toast(`连接成功，模型回了：${txt}`, 'ok');
          App.rerender();
        } catch (err) {
          const cur = await App.repo.getSettings();
          await App.repo.saveSettings({ model: { ...cur.model, lastTestedAt: new Date().toISOString(), lastTestOk: false } });
          App.settings = await App.repo.getSettings();
          toast(friendlyError(err), 'err');
          setBusy(btn, false);
          App.rerender();
        }
      });

      root.querySelector('#st-clear-key')?.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const ok = await confirmDialog({ title: '清除模型 Key？', text: '清除后无法调用模型（匹配、简历、面试、建档 Agent 都需要 Key），重新填写即可恢复。', okLabel: '清除 Key', danger: true });
        if (!ok) return;
        await App.repo.saveSettings({ model: { baseUrl: m.baseUrl || '', model: m.model || '', apiKey: '', lastTestedAt: null, lastTestOk: null } });
        App.settings = await App.repo.getSettings();
        App.llm.configure(App.settings.model);
        toast('Key 已清除', 'ok'); App.rerender();
      });

      root.querySelector('#st-enter-demo')?.addEventListener('click', async () => { await App.enterDemo(); });
      root.querySelector('#st-exit-demo')?.addEventListener('click', async () => { await App.exitDemo(); });

      root.querySelector('#st-export-json')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const bundle = await exportAll(App.ctx);
          download(EXPORT_JSON_NAME, exportJsonText(bundle), 'application/json');
          await App.repo.addEvent('data_exported', { kind: 'json', counts: bundle.counts });
          toast(`已导出 ${EXPORT_JSON_NAME}${App.isDemo() ? '（示例模式的虚构数据）' : ''}`, 'ok');
        } catch (err) { toast(friendlyError(err), 'err'); } finally { setBusy(btn, false); }
      });
      root.querySelector('#st-export-md')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const bundle = await exportAll(App.ctx);
          const name = exportMarkdownName(bundle, fmtDate(new Date().toISOString()));
          download(name, buildExportMarkdown(bundle), 'text/markdown');
          await App.repo.addEvent('data_exported', { kind: 'markdown', counts: bundle.counts });
          toast('已导出 Markdown 可读备份', 'ok');
        } catch (err) { toast(friendlyError(err), 'err'); } finally { setBusy(btn, false); }
      });

      const fileInput = root.querySelector('#st-import-file');
      root.querySelector('#st-import')?.addEventListener('click', () => { if (!App.requirePersonal()) return; fileInput.value = ''; fileInput.click(); });
      fileInput?.addEventListener('change', async () => {
        const f = fileInput.files?.[0]; if (!f) return;
        let text = '';
        try { text = await f.text(); } catch { toast('读取文件失败', 'err'); return; }
        let bundle;
        try { bundle = JSON.parse(text); } catch { toast('这个文件不是合法的 JSON。', 'err'); return; }
        const sum = importSummary(bundle);
        const ok = await confirmDialog({ title: '导入这份备份？', text: `文件导出于 ${sum.exportedAt || '未知时间'}，包含：${sum.text}。\n\n导入会替换当前档案里的同类记录（模型设置与你粘贴的岗位保留合并）。`, okLabel: '导入并替换', danger: true });
        if (!ok) return;
        try {
          await importAll(App.ctx, text, { mode: 'replace' });
          App.settings = await App.repo.ensureSettings();
          await App.updateBadges();
          toast('导入完成', 'ok');
          App.rerender();
        } catch (err) { toast(friendlyError(err), 'err'); }
      });

      root.querySelector('#st-clear')?.addEventListener('click', async () => {
        if (!App.requirePersonal()) return;
        const ok = await confirmDialog({ title: '清空我的数据？', text: '会清空：档案（基本信息、偏好、经历、能力、方向、目标、匹配、简历、投递、面试、事件记录）以及你粘贴的岗位。保留：模型设置、快照岗位。\n\n建议先导出 JSON 备份。此操作不可恢复。', okLabel: '我确定，清空', danger: true });
        if (!ok) return;
        try {
          await clearAllData(App.ctx);
          await App.updateBadges();
          toast('已清空；模型设置保留', 'ok');
          App.nav('#/profile');
        } catch (err) { toast(friendlyError(err), 'err'); }
      });
    },
  };
}
