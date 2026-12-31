// 首次打开：选“用自己的 Key”还是“看虚构示例”
import { esc, toast, setBusy } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { COPY, MODES } from '../../shared/constants.js';

export async function render(_params, App) {
  const demo = App.isDemo();
  const html = `
  <div class="hero">
    <h1>求职助手 · Job-Offer-Assistant</h1>
    <p>一个<b>不依赖任何平台</b>的 AI 求职 Agent：长期记忆存在你自己的浏览器里，每一条“建议投 / 暂缓 / 不建议”都带着你档案里的证据。</p>
    <div class="privacy">${esc(COPY.privacyHome)}</div>
  </div>
  <div class="grid-2">
    <div class="card">
      <h2>① 用我自己的 Key <span class="badge badge-satisfied">正式使用</span></h2>
      <p class="hint">生成方向、能力推断、匹配、简历都用你自己的 OpenAI 兼容 Key；数据只存在这个浏览器。第一次调用前会再次询问你要发送到哪个地址。</p>
      <div class="form-grid">
        <div class="field span-2"><label>Base URL（OpenAI 兼容）</label><input type="text" id="ob-base" placeholder="https://api.openai.com/v1" autocomplete="off"></div>
        <div class="field"><label>模型名</label><input type="text" id="ob-model" placeholder="例如 gpt-4o-mini / deepseek-chat" autocomplete="off"></div>
        <div class="field"><label>API Key（只存在这台浏览器）</label><input type="password" id="ob-key" placeholder="sk-…" autocomplete="off"></div>
      </div>
      <p class="small muted" style="margin-top:10px">${esc(COPY.modelCall)} 没有 Key 也可以先用下面的示例看看它怎么工作。</p>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="ob-save" type="button"><span class="spinner"></span><span class="btn-label">保存并开始</span></button>
        <button class="btn btn-ghost" id="ob-skip" type="button">先不填 Key，直接进自己的工作台</button>
      </div>
    </div>
    <div class="card">
      <h2>② 看虚构示例 <span class="badge badge-hold">不需要 Key</span></h2>
      <p class="hint">虚构人物「林小满」和 3 个虚构岗位，把整条链路走了一遍：档案 → 方向 → 匹配（满足/部分满足/缺口/还不知道）→ 简历 → 投递 → 面试复盘回写。</p>
      <div class="banner banner-demo">你正在看虚构示例，不是你自己的档案。</div>
      <div style="margin-top:10px"><button class="btn btn-ghost" id="ob-demo" type="button">进入示例模式</button></div>
    </div>
  </div>
  <p class="small muted" style="margin-top:16px">关于边界：本地存储会随浏览器清理而丢失，请定期在「设置与数据」导出备份；点“生成”时相关片段会发给上面这个服务商（用你的 Key），所以这里不说“永不出本机”。</p>`;

  return {
    title: '开始',
    html,
    sidebarCtx: { title: '开始', data: { mode: App.mode, onboarded: App.settings?.onboarded } },
    mount(root) {
      const save = async (btn, skipKey) => {
        setBusy(btn, true);
        try {
          const baseUrl = root.querySelector('#ob-base').value.trim();
          const model = root.querySelector('#ob-model').value.trim();
          const apiKey = root.querySelector('#ob-key').value.trim();
          if (!skipKey) {
            if (!baseUrl || !model || !apiKey) { toast('三格都要填：Base URL、模型名、API Key。或者点“先不填 Key”。', 'warn'); setBusy(btn, false); return; }
          }
          await App.saveModelSettings({ baseUrl, apiKey, model });
          const s = await App.repo.saveSettings({ onboarded: true });
          App.settings = s;
          await App.repo.addEvent('onboarding_completed', { mode: skipKey ? 'personal-no-key' : 'personal-with-key' });
          if (!skipKey) await App.repo.addEvent('api_key_set', { host: App.normalizeEndpoint(baseUrl) });
          toast('好了，你的档案只存在这台浏览器', 'ok');
          App.nav('#/profile');
        } catch (e) { toast(friendlyError(e), 'err'); setBusy(btn, false); }
      };
      root.querySelector('#ob-save').addEventListener('click', (e) => save(e.currentTarget, false));
      root.querySelector('#ob-skip').addEventListener('click', async (e) => {
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const s = await App.repo.saveSettings({ onboarded: true });
          App.settings = s;
          await App.repo.addEvent('onboarding_completed', { mode: 'personal-no-key' });
          App.nav('#/profile');
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });
      root.querySelector('#ob-demo').addEventListener('click', async () => { await App.enterDemo(); });
    },
  };
}
