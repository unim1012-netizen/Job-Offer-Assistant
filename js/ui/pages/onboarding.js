// 首次打开：选“用自己的 Key”还是“看虚构示例”
import { esc, toast, setBusy } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { COPY, MODES } from '../../shared/constants.js';

export async function render(_params, App) {
  const demo = App.isDemo();
  const html = `
  <div class="hero">
    <h1>求职助手 · Job-Offer-Assistant</h1>
    <p>把经历、能力和判断存在这台浏览器里：帮建档，帮找方向，帮判断每个岗位值不值得投，再生成简历和面试准备包。每一条「建议投 / 暂缓 / 不建议」都附你档案里的证据，判断得不对你可以自己改。</p>
    <div class="privacy">${esc(COPY.privacyHome)}</div>
  </div>
  <div class="grid-2">
    <div class="card">
      <h2>① 用我自己的 Key <span class="badge badge-satisfied">正式使用</span></h2>
      <p class="hint">填好下面三格，就能用你自己的模型来做能力推断、方向假设、岗位匹配、简历和面试准备。第一次发送前会先弹窗确认发到哪个地址；三格以后都能在「设置与数据」里改。</p>
      <div class="form-grid">
        <div class="field span-2"><label>接口地址（Base URL）</label><input type="text" id="ob-base" placeholder="https://api.openai.com/v1" autocomplete="off"><div class="help">模型服务的「门牌地址」，一般以 /v1 结尾，例如 https://api.deepseek.com/v1；不用写到 /chat/completions。</div></div>
        <div class="field"><label>模型名</label><input type="text" id="ob-model" placeholder="例如 deepseek-chat / gpt-4o-mini" autocomplete="off"></div>
        <div class="field"><label>API Key（只存在这台浏览器）</label><input type="password" id="ob-key" placeholder="sk-…" autocomplete="off"></div>
      </div>
      <details class="fold" style="margin-top:10px"><summary>这三个格子分别填什么？</summary><div class="fold-body">
        <p>打开你用的模型服务商后台，找到「API 密钥 / API Keys」页面：在那里新建一个 Key 填到第三格；页面上通常同时写着「接口地址 / Base URL」和「模型列表」，分别复制到第一、二格。</p>
        <p><b>接口地址是什么：</b>就是模型服务对外接收请求的地址。你点「生成」时，程序会按这个地址把内容发过去。多数服务商的格式是 <span class="mono">https://服务商域名/v1</span>，整段粘进来即可；如果拿到的地址后面已经带了 /chat/completions，也照原样粘贴。</p>
        <p>填好后可以到「设置与数据」点「测试连接」验证：提示 404 多半是地址或模型名写错，401 多半是 Key 不对。</p>
      </div></details>
      <p class="small muted" style="margin-top:10px">${esc(COPY.modelCall)} 暂时没有 Key 也没关系：可以点「先不填 Key」，或者先看下面的示例。</p>
      <div class="row" style="margin-top:12px">
        <button class="btn" id="ob-save" type="button"><span class="spinner"></span><span class="btn-label">保存并开始</span></button>
        <button class="btn btn-ghost" id="ob-skip" type="button">先不填 Key，直接进自己的工作台</button>
      </div>
    </div>
    <div class="card">
      <h2>② 看虚构示例 <span class="badge badge-hold">不需要 Key</span></h2>
      <p class="hint">虚构人物「林小满」和 3 个虚构岗位，把整条链路走了一遍：档案 → 方向 → 匹配（满足/部分满足/缺口/还不知道）→ 简历 → 投递 → 面试复盘回写。示例模式下只能浏览，不能修改，也不会调用模型。</p>
      <div class="banner banner-demo">你正在看一份虚构示例，不是你自己的档案。</div>
      <div style="margin-top:10px"><button class="btn btn-ghost" id="ob-demo" type="button">进入示例模式</button></div>
    </div>
  </div>
  <p class="small muted" style="margin-top:16px">用之前请记住三件事：① 浏览器清理缓存、使用无痕窗口或换电脑后，本地档案会丢失，记得在「设置与数据」里定期导出备份；② 点「生成」「匹配」这类按钮时，本次任务需要的片段会发给你上面所填地址的模型服务商；③ 在「我的档案」页点右上角「Agent」，就能像聊天一样把经历讲给它听。遇到问题也可以随时点右上角「Agent」问当前页面。</p>`;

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
            if (!baseUrl || !model || !apiKey) { toast('三格都要填：接口地址、模型名、API Key。或者点“先不填 Key”。', 'warn'); setBusy(btn, false); return; }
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
