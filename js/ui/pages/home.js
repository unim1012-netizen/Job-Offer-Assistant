// 工作台：一眼看清进度与下一步
import { esc } from '../dom.js';
import { profileCompleteness } from '../../core/rules.js';
import { demoBanner, emptyState } from '../components.js';
import { COPY, VERDICT_LABEL } from '../../shared/constants.js';
import { fmtDateTime } from '../../shared/util.js';

const EVENT_LABEL = {
  onboarding_completed: '完成引导', settings_saved: '保存设置', api_key_set: '配置了模型',
  experience_added: '新增经历', experience_updated: '更新经历', experience_deleted: '删除经历',
  capability_draft_created: '生成能力草稿', capability_confirmed: '确认能力', capability_rejected: '移除能力卡', capability_level_changed: '调整能力级别',
  direction_proposed: '生成方向假设', direction_interested: '标记想了解', direction_dismissed: '标记不考虑',
  target_set: '设定目标', job_imported: '导入岗位', match_generated: '生成匹配', match_overridden: '改判匹配条目',
  resume_generated: '生成简历草稿', resume_saved: '保存简历版本', resume_exported: '导出简历',
  application_added: '加入投递计划', application_status_changed: '更新投递状态',
  interview_plan_generated: '生成面试准备包', interview_review_summarized: '总结面试复盘', interview_suggestion_applied: '采纳复盘建议', interview_suggestion_ignored: '忽略复盘建议',
  data_exported: '导出数据', data_imported: '导入数据', data_cleared: '清空数据', demo_entered: '进入示例模式',
};

export async function render(_params, App) {
  const repo = App.repo;
  const [profile, exps, caps, dirs, target, matches, resumes, apps, ints, events, jobs] = await Promise.all([
    repo.getProfile(), repo.listExperiences(), repo.listCapabilities(), repo.listDirections(), repo.getActiveTarget(),
    repo.listMatches(), repo.listResumes(), repo.listApplications(), repo.listInterviews(), repo.listEvents(8), repo.listJobs(),
  ]);
  const comp = profileCompleteness(profile, exps, caps, { target });
  const pending = caps.filter((c) => c.status === 'pending').length;
  const confirmed = caps.filter((c) => c.status === 'confirmed').length;
  const applying = apps.filter((a) => ['已投递', '面试中', '面试后'].includes(a.status)).length;
  const fly = [
    ['档案', exps.length > 0 && confirmed > 0],
    ['方向假设', dirs.some((d) => d.status !== 'dismissed')],
    ['目标', !!target],
    ['岗位匹配', matches.length > 0],
    ['简历', resumes.length > 0],
    ['投递', apps.length > 0],
    ['面试准备与复盘', ints.length > 0],
  ];
  const nextStep = !exps.length
    ? { t: '先录一段经历', d: '右边打开 Agent 像聊天一样说说你做过的事，或者到「我的档案」粘贴一段文字。', href: '#/profile', cta: '去我的档案' }
    : pending > 0
      ? { t: `有 ${pending} 条能力卡等你确认`, d: '确认后的能力才会被匹配引用，模型也会更准。', href: '#/profile', cta: '去确认' }
      : !target
        ? { t: '定一个方向和目标', d: '没有目标也能看岗位，但定了目标后才能比较“这个岗位值不值得投”。', href: '#/direction', cta: '去方向与目标' }
        : matches.length === 0
          ? { t: '拿一个岗位做匹配', d: '在岗位里打开任意一个 JD，看它跟你的档案对得上几条。', href: '#/jobs', cta: '看岗位' }
          : !resumes.length
            ? { t: '生成一版针对性简历', d: '在匹配过的岗位详情页里点「生成简历草稿」，改完记得导出 Markdown。', href: '#/jobs', cta: '去岗位' }
            : !apps.length
              ? { t: '把想投的岗位加进投递计划', d: '投完之后回到这里更新状态，从「建议投」改成「已投递」，之后就按面试、结果接着记录。', href: '#/applications', cta: '去投递计划' }
              : { t: '面试后回来写复盘', d: '把面试里被问住的点写下来，会总结成可以回写进档案的建议，挑你要的采纳即可。', href: '#/interview', cta: '去面试' };

  const html = `
  ${App.isDemo() ? demoBanner() : ''}
  <div class="hero">
    <h1>${profile.name ? `${esc(profile.name)}，这是你的求职工作台` : '欢迎来到你的求职工作台'}</h1>
    <p>把经历、能力和判断记在同一份长期记忆里：帮你找到方向，判断每个岗位值不值得投，并让每一次判断都能翻回你档案里的证据。</p>
    ${App.isDemo() ? '' : `<div class="privacy">${esc(COPY.privacyHome)}</div>`}
  </div>

  <div class="grid-3" style="margin-bottom:16px">
    <div class="stat"><div class="num">${comp.score}<span style="font-size:13px;font-weight:600;color:var(--muted)"> / 100</span></div><div class="lbl">长期记忆完整度</div><div class="bar" style="margin-top:8px"><i style="width:${comp.score}%"></i></div></div>
    <div class="stat"><div class="num">${confirmed}<span style="font-size:13px;font-weight:600;color:var(--muted)">${pending ? ` +${pending} 待确认` : ''}</span></div><div class="lbl">已确认的能力</div><div class="note">${exps.length} 段经历</div></div>
    <div class="stat"><div class="num">${matches.length}</div><div class="lbl">已匹配的岗位</div><div class="note">${applying} 个在投递流程中</div></div>
  </div>

  <div class="card">
    <h2>你的求职飞轮</h2>
    <p class="hint">每一步的结果都写进同一份长期记忆（保存在这台浏览器里）；换设备时用「设置与数据」里的导出 / 导入搬走。</p>
    <div class="steps">${fly.map(([label, done]) => `<span class="st ${done ? 'done' : ''}">${done ? '✓ ' : ''}${esc(label)}</span>`).join('<span class="muted">→</span>')}</div>
    <div class="divider"></div>
    <div class="row between">
      <div><b>下一步：${esc(nextStep.t)}</b><div class="small muted">${esc(nextStep.d)}</div></div>
      <a class="btn" href="${nextStep.href}">${esc(nextStep.cta)}</a>
    </div>
  </div>

  <div class="grid-3" style="margin-bottom:16px">
    <div class="card tight">
      <h3>① 让 Agent 认识你</h3>
      <p class="hint">像聊天一样讲讲你的课程项目、实习、科研。</p>
      <div class="row"><a class="btn btn-sm btn-ghost" href="#/profile">我的档案</a><button class="btn btn-sm" type="button" id="home-open-agent">打开建档 Agent</button></div>
    </div>
    <div class="card tight">
      <h3>② 看看适合往哪走</h3>
      <p class="hint">最多 3 个方向假设，每个都写清依据、不确定性和下一步验证。</p>
      <a class="btn btn-sm btn-ghost" href="#/direction">方向与目标</a>
    </div>
    <div class="card tight">
      <h3>③ 拿真实 JD 来对照</h3>
      <p class="hint">${App.isDemo() ? '3 个虚构示例岗位，用来演示四态匹配与简历。' : `${jobs.length} 个岗位（含 2026-12-18 快照），也可以粘贴你自己看到的 JD。`}</p>
      <div class="row"><a class="btn btn-sm btn-ghost" href="#/jobs">浏览岗位</a><a class="btn btn-sm btn-ghost" href="#/jobs/import">粘贴 JD</a></div>
    </div>
  </div>

  ${App.isDemo() ? `<div class="card flat"><h3>示例快捷入口</h3>
    <div class="row">
      <a class="btn btn-sm btn-ghost" href="#/jobs/demo_job_1">看一个匹配示例</a>
      <a class="btn btn-sm btn-ghost" href="#/resume/demo_res_1">看简历示例</a>
      <a class="btn btn-sm btn-ghost" href="#/interview/demo_int_1">看面试复盘回写</a>
      <a class="btn btn-sm btn-ghost" href="#/settings">看数据与联网说明</a>
    </div></div>` : ''}

  <div class="card">
    <h2>最近发生的事</h2>
    <p class="hint">这里记下你对档案做过的每一步（只保存在这台浏览器里），方便你回看这份档案是怎么一点点长起来的。</p>
    ${events.length ? `<ul class="timeline">${events.map((e) => `<li><time>${esc(fmtDateTime(e.at))}</time>${esc(EVENT_LABEL[e.type] || e.type)}${e.payload && e.payload.title ? `：${esc(e.payload.title)}` : e.payload && e.payload.verdict ? `（${esc(VERDICT_LABEL[e.payload.verdict] || '')}）` : ''}</li>`).join('')}</ul>`
      : emptyState('还没有记录', '录入第一段经历后，这里会开始出现时间线。')}
  </div>`;

  return {
    title: '工作台',
    html,
    sidebarCtx: { title: '工作台', data: { completeness: comp.score, steps: comp.steps.map((s) => `${s.label}:${s.done ? '完成' : '未完成'}`), experiences: exps.length, capabilities: confirmed, pending, target: target?.directionTitle || null, matches: matches.length, applications: apps.length, mode: App.mode } },
    mount(root) {
      const b = root.querySelector('#home-open-agent');
      if (b) b.addEventListener('click', async () => { const { toggleSidebar } = await import('../sidebar.js'); App.sidebar.mode = 'build'; toggleSidebar(true); });
    },
  };
}
