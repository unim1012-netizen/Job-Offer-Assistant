// Offer 比较：占位页（按既定范围，本版不做）
import { esc } from '../dom.js';

export async function render(_params, App) {
  const html = `
  <div class="page-head"><div><div class="small"><a href="#/home">← 工作台</a></div><h1 style="margin-top:4px">Offer 比较</h1><div class="sub">这个页面尚未开放。</div></div></div>
  <div class="card">
    <h2>暂时还没开放</h2>
    <p>这一版先把「投什么、凭什么投、怎么不重复从零开始」做完整：档案、方向、匹配、简历、投递、面试。Offer 比较要等你同时拿到多个 Offer 时才用得上，会在后续版本里补上。</p>
    <p class="muted">在那之前，先用「投递计划」的备注记下每个 Offer 的薪资、城市、岗位内容、通勤和团队情况，等信息齐了再放到一起比较。</p>
    <div class="divider"></div>
    <h3>开放后可以这样用</h3>
    <ul style="margin:6px 0 0;padding-left:18px">
      <li>输入：每个 Offer 的薪资、城市、岗位内容、通勤、团队、成长性等你关心的维度；</li>
      <li>输出：按<b>你自己设的权重</b>并列对比，每个结论都能翻回你的偏好和依据；</li>
      <li>用法：先在「我的档案 → 偏好与约束」里填好你在意的条件和权重，结果只按你设的权重算，不会替你排「哪个更好」。</li>
    </ul>
    <div class="row" style="margin-top:14px"><a class="btn btn-ghost btn-sm" href="#/applications">去投递计划</a><a class="btn btn-ghost btn-sm" href="#/home">回工作台</a></div>
  </div>`;
  return { title: 'Offer 比较', html, sidebarCtx: { title: 'Offer 比较', data: { status: 'coming_soon' } } };
}
