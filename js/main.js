// 入口：启动 → 载入本地数据 → 启动路由
import App from './app.js';
import { startRouter, renderTopbar } from './ui/router.js';
import { toggleSidebar } from './ui/sidebar.js';
import { friendlyError } from './llm/errors.js';
import { esc } from './ui/dom.js';

(async function main() {
  try {
    await App.boot();
  } catch (e) {
    console.error(e);
    document.getElementById('view').innerHTML = `<div class="card" style="margin-top:8vh"><h2>启动失败</h2><p class="muted">${esc(friendlyError(e))}</p>
      <p class="small muted">如果你是用 file:// 直接双击打开的，请改成本地静态服务器：在 <span class="mono">08_Demo源代码</span> 目录运行 <span class="mono">python3 -m http.server 5173</span>，然后访问 <span class="mono">http://localhost:5173</span>。</p></div>`;
    return;
  }
  document.body.classList.toggle('sidebar-open', App.sidebar.open);
  window.App = App;
  window.toggleSidebar = toggleSidebar;
  startRouter();
})();
