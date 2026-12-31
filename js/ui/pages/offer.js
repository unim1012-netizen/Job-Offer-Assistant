// Offer 比较：占位页（按既定范围，本版不做）
import { esc } from '../dom.js';

export async function render(_params, App) {
  const html = `
  <div class="page-head"><div><div class="small"><a href="#/home">← 工作台</a></div><h1 style="margin-top:4px">Offer 比较</h1><div class="sub">这一版不做。</div></div></div>
  <div class="card">
    <h2>为什么现在不做</h2>
    <p>Offer 比较只有在同时拿到多个 Offer 时才用得上，而本项目要解决的核心问题是<b>“投什么、凭什么投、怎么不重复从零开始”</b>。把 Offer 比较硬塞进来，会分散对“长期记忆 + 可查证据”的打磨。</p>
    <p class="muted">（这是已确认的范围决定：投递止于筛选与手动状态记录，Offer 比较留到后续版本。）</p>
    <div class="divider"></div>
    <h3>以后如果要补，会怎么补</h3>
    <ul style="margin:6px 0 0;padding-left:18px">
      <li>输入：每个 Offer 的薪资、城市、岗位内容、通勤、团队、成长性等你关心的维度；</li>
      <li>输出：按<b>你自己设的权重</b>并列对比，而不是替你排“哪个更好”；</li>
      <li>边界：不预测涨薪、不给“绝对建议”，所有判断都能翻回你的偏好与依据。</li>
    </ul>
    <div class="row" style="margin-top:14px"><a class="btn btn-ghost btn-sm" href="#/applications">去投递计划</a><a class="btn btn-ghost btn-sm" href="#/home">回工作台</a></div>
  </div>`;
  return { title: 'Offer 比较', html, sidebarCtx: { title: 'Offer 比较', data: { status: 'placeholder', plannedFor: 'post-mvp' } } };
}
