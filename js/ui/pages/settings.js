// 设置与数据：模型（用户自带 Key）、模式切换、导出 / 导入 / 清空、数据使用说明
import { esc, toast, confirmDialog, setBusy, download } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { importAll, clearAllData, exportAll } from '../../core/workflows.js';
import { importSummary } from '../../core/schema.js';
import { exportJsonText, exportMarkdownName, buildExportMarkdown, EXPORT_JSON_NAME } from '../../core/exportImport.js';
import { COPY, APP_VERSION } from '../../shared/constants.js';
import { fmtDateTime, fmtDate } from '../../shared/util.js';
import { providerById } from '../../llm/providers.js';

export async function render(_params, App) {
  const repo = App.repo;
  const demo = App.isDemo();
  const s = App.settings || {};
  const m = s.model || {};
  const hasKey = !!m.apiKey;
  const [stats, jobList] = await Promise.all([repo.stats(), repo.listJobs()]);
  const liveCount = demo ? 0 : jobList.filter((x) => x.source === 'live_boss_crawl').length;
  const pastedCount = demo ? 0 : jobList.filter((x) => x.source !== 'live_boss_crawl' && x.source !== 'snapshot_boss_2026-12-18').length;
  const jobSummary = demo ? '虚构示例 3' : `实时抓取 ${liveCount} + 你粘贴的 ${pastedCount}`;

  const html = `
  <div class="page-head"><div><h1>设置与数据</h1><div class="sub">在这里配置模型 Key、切换使用模式、导出或清空数据；页面最下方可以查到这份档案都存了哪些内容、什么时候会联网发请求。</div></div></div>

  <div class="card">
    <h2>模型 ${hasKey ? '<span class="badge badge-satisfied">已填写 Key</span>' : '<span class="badge badge-unknown">未配置</span>'}</h2>
    <p class="hint">${esc(COPY.modelCall)} Key 只保存在这台浏览器的本地数据库里，不会写进导出包，也只会发送到你填写的接口地址。填好后先点「测试连接」，通过了再使用其它功能。</p>
    ${demo ? '<div class="banner banner-demo">当前是示例模式：这里的模型设置暂不生效；切回「我的档案」后即可使用。</div>' : ''}
    <div class="row" style="margin-bottom:10px;gap:8px;align-items:center">
      <button class="btn btn-ghost" id="st-fill-deepseek" type="button" ${demo ? 'disabled' : ''}>DeepSeek 一键填入</button>
      <span class="small muted">自动填好接口地址和模型名，你只要贴上自己的 API Key</span>
    </div>
    <div class="form-grid">
      <div class="field span-2"><label>接口地址（Base URL）</label><input type="text" id="st-base" value="${esc(demo ? '' : m.baseUrl || '')}" placeholder="https://api.deepseek.com" autocomplete="off" ${demo ? 'disabled' : ''}><div class="help">用 DeepSeek 就填 https://api.deepseek.com（平台页面只给 Key，不显示地址）；其它服务商填它文档里的 Base URL，一般以 /v1 结尾，不用写到 /chat/completions。</div></div>
      <div class="field"><label>模型名</label><input type="text" id="st-model" value="${esc(demo ? '' : m.model || '')}" placeholder="例如 deepseek-flash / deepseek-v4-pro" autocomplete="off" ${demo ? 'disabled' : ''}></div>
      <div class="field span-2"><label>API Key</label><input type="password" id="st-key" value="" placeholder="${hasKey ? '已保存（留空表示不修改）' : 'sk-…'}" autocomplete="off" ${demo ? 'disabled' : ''}><div class="help">Key 在模型服务商后台的「API 密钥」页面创建。测试失败时先核对三项：404 多为接口地址或模型名写错，401 多为 Key 不对；若提示连不上或 CORS，换一个支持浏览器直接调用的服务商。</div></div>
    </div>
    <details class="fold" style="margin-top:10px"><summary>接口地址（Base URL）是什么？DeepSeek 怎么填？</summary><div class="fold-body">
      <p><b>接口地址</b>就是模型服务对外接收请求的地址——你点「生成 / 匹配」时，程序把内容发到这个地址。它一般长这样：<span class="mono">https://服务商域名/v1</span>，整段复制进来即可；如果服务商给的地址已经带了 /chat/completions，也照原样粘贴。</p>
      <p><b>DeepSeek：</b>接口地址固定是 <span class="mono">https://api.deepseek.com</span>（开放平台页面只显示 API Key，不显示这个地址）；模型名填 <span class="mono">deepseek-flash</span> 或 <span class="mono">deepseek-v4-pro</span>；Key 在 <span class="mono">platform.deepseek.com</span> 的「API keys」页面创建。旧模型名 deepseek-chat / deepseek-reasoner 已停用，填了会报 404。</p>
      <p><b>其它服务商：</b>登录后台，在「API 密钥 / API Keys」页面新建 Key，再在它的接入文档里找到「接口地址 / Base URL」和模型列表，分别填进上面三格，点「测试连接」。</p>
    </div></details>
    <div class="row" style="margin-top:12px">
      <button class="btn" id="st-save" type="button" ${demo ? 'disabled' : ''}>保存模型设置</button>
      <button class="btn btn-ghost" id="st-test" type="button" ${demo ? 'disabled' : ''}><span class="spinner"></span><span class="btn-label">测试连接</span></button>
      ${hasKey && !demo ? '<button class="btn btn-danger" id="st-clear-key" type="button">清除 Key</button>' : ''}
      <span class="small muted">${m.lastTestedAt ? `上次测试：${esc(fmtDateTime(m.lastTestedAt))} · ${m.lastTestOk ? '通过' : '失败'}` : ''}</span>
    </div>
  </div>

  <div class="card">
    <h2>使用模式</h2>
    <p class="hint">示例模式是一份<b>虚构数据</b>（林小满 + 3 个虚构岗位），可以自由点击查看完整流程；在示例模式下不能编辑，也不会调用模型、不会改动你的档案。想用自己的档案时，点下面的按钮切回来。</p>
    <div class="row">
      ${demo ? '<button class="btn" id="st-exit-demo" type="button">退出示例，回到我的档案</button>' : '<button class="btn btn-ghost" id="st-enter-demo" type="button">进入示例模式（看虚构示例）</button>'}
      <span class="small muted">当前：${demo ? '示例模式' : '个人模式（你自己的档案）'}</span>
    </div>
  </div>

  <div class="card">
    <h2>数据：导出 / 导入 / 清空</h2>
    <p class="hint">浏览器清理缓存、使用无痕窗口或 Safari 的站点数据保留期到期，都可能让本地数据失效。建议<b>定期点「导出 JSON 备份」</b>存一份；换电脑或换浏览器时，用「导入 JSON 备份」恢复。</p>
    <div class="table-wrap"><table class="table">
      <thead><tr><th>存在这台浏览器的内容</th><th>数量</th></tr></thead>
      <tbody>
        <tr><td>经历</td><td>${stats.experiences}</td></tr>
        <tr><td>能力（含待确认）</td><td>${stats.capabilities}</td></tr>
        <tr><td>方向假设</td><td>${stats.directions}</td></tr>
        <tr><td>目标</td><td>${stats.targets}</td></tr>
        <tr><td>岗位（${jobSummary}）</td><td>${stats.jobs}</td></tr>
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
    <p class="small muted" style="margin-top:10px">导出的 JSON 备份文件名为 ${esc(EXPORT_JSON_NAME)}，<b>不含 API Key</b>；经历、能力、方向、目标、岗位、匹配、简历、投递、面试都会一并导出。导入是「替换」：备份里的档案记录会替换当前档案里的同名记录；模型设置和本机已有的岗位会保留。</p>
  </div>

  <div class="card">
    <h2>数据与联网说明</h2>
    <ul style="margin:6px 0 0;padding-left:18px;font-size:13.5px">
      <li><b>数据存在哪里：</b>你的档案（基本信息、偏好、经历、能力、方向、目标、匹配、简历、投递、面试和变化记录）都保存在这台浏览器的本地数据库 IndexedDB（库名 joa_db）里。不用注册账号，也没有云同步；API Key 也只保存在这里。</li>
      <li><b>什么时候会联网：</b>点「生成 / 匹配 / 推断 / 总结」这类按钮时，<b>本次任务需要的片段</b>（例如经历要点、目标偏好、JD 文本、复盘文字）才会发给你在「模型」里配置的服务商（用你的 Key）；第一次向某个地址发送前会弹出确认框，你可以取消。点「按意向抓取岗位」时，本机抓取服务会访问 BOSS 直聘获取公开岗位信息。其余时间不会自动联网。</li>
      <li><b>备份与换设备：</b>浏览器清理数据、换浏览器或换电脑、使用无痕窗口、Safari 的站点数据到期，都会让档案失效。定期用上面的「导出 JSON 备份」保存；换设备后来这里点「导入 JSON 备份」即可恢复。</li>
      <li><b>查看、导出、删除与撤回：</b>各页面都能看到存了什么，首页的「最近发生的事」记录每次改动；「导出 JSON / Markdown 备份」把档案带走；「清空我的数据」删除档案和岗位（保留模型设置）；在能力卡上点「不是我的 / 删除」即可撤回那条能力。已经发给模型服务商的内容，按其服务政策处理。</li>
      <li><b>岗位抓取：</b>「岗位」页的「按意向抓取岗位」由本机抓取服务完成：它会连接你已登录的专用浏览器，从 BOSS 直聘公开岗位页面获取与你求职意向相关的岗位，并移除联系方式与链接追踪参数。抓取结果保存在这台浏览器；招聘信息会随时变化，投递前请点岗位页右上角「原页面」核对。</li>
      <li><b>怎么用更靠谱：</b>投递由你自己完成，本工具只帮你记录进度；「建议投 / 暂缓 / 不建议」和面试准备材料是辅助参考，最终判断请结合 JD 原文；页面上的统计都在本机计算，只给你自己看。</li>
    </ul>
  </div>

  <div class="card flat">
    <h2>关于</h2>
    <p class="small muted" style="margin:0">求职助手 Job-Offer-Assistant v${esc(APP_VERSION)}：一个在浏览器里运行的求职工作台，不用注册账号，打开网页就能用。<br>岗位来源：按你的求职意向从 BOSS 直聘实时抓取，或由你粘贴 JD。 · <a href="#/offer">Offer 比较（暂未开放）</a></p>
  </div>`;

  return {
    title: '设置与数据',
    html,
    sidebarCtx: { title: '设置与数据', data: { configured: App.llm.configured && !demo, mode: App.mode, model: demo ? null : { baseUrlHost: m.baseUrl || null, model: m.model || null, hasKey }, counts: stats } },
    mount(root) {
      root.querySelector('#st-fill-deepseek')?.addEventListener('click', () => {
        if (!App.requirePersonal()) return;
        const p = providerById('deepseek');
        root.querySelector('#st-base').value = p.baseUrl;
        root.querySelector('#st-model').value = p.defaultModel;
        root.querySelector('#st-key').focus();
        toast(`已填好 DeepSeek 的接口地址和模型名，贴上你的 API Key 后点「测试连接」`, 'ok');
      });

      root.querySelector('#st-save')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const baseUrl = root.querySelector('#st-base').value.trim();
          const model = root.querySelector('#st-model').value.trim();
          const apiKey = root.querySelector('#st-key').value.trim();
          if (!baseUrl || !model) { toast('接口地址和模型名都要填。', 'warn'); setBusy(btn, false); return; }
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
        if (!baseUrl || !model || (!apiKey && !hasKey)) { toast('先把接口地址、模型名、Key 都填上再测试。', 'warn'); return; }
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
        const ok = await confirmDialog({ title: '清空我的数据？', text: '会清空：档案（基本信息、偏好、经历、能力、方向、目标、匹配、简历、投递、面试、事件记录）以及岗位（实时抓取和粘贴的）。保留：模型设置。\n\n建议先导出 JSON 备份。此操作不可恢复。', okLabel: '我确定，清空', danger: true });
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
