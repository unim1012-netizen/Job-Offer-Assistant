// 虚构示例数据（全部为虚构，不对应任何真实的人、公司或岗位；只在内存里，不写 IndexedDB）
import { computeVerdict } from '../core/rules.js';
import { SCHEMA_VERSION } from '../shared/constants.js';

const T = '2026-12-18T10:00:00.000Z';

const prefs = { city: ['上海'], dailyMin: 200, workTypes: ['实习'], daysPerWeek: 4, durationMonths: 6, roleKeywords: ['AI 产品', '产品助理'], excludeKeywords: ['销售'], remoteOk: false };

const experiences = [
  {
    id: 'demo_exp_1', title: '校园二手交易小程序改版（课程项目）', org: '某高校创新创业项目（虚构）', role: '产品组长', start: '2025.03', end: '2025.06',
    actions: ['访谈了 12 位同学，整理出 9 条选课与二手交易里的真实痛点', '把痛点排成优先级，写了一份 6 页的改版需求文档，含页面流程图和验收标准', '用 Figma 画了 14 张低保真原型，组织 2 次评审并记录修改'],
    results: ['改版方案被课程评为优秀项目；需求文档被下一届同学沿用'], rawText: '我访谈了 12 位同学，整理出 9 条痛点，最后写成 6 页需求文档。',
    locked: false, createdAt: T, updatedAt: T,
  },
  {
    id: 'demo_exp_2', title: '全国大学生市场调查大赛（校赛）', org: '某大学（虚构）', role: '队长', start: '2024.10', end: '2025.01',
    actions: ['对比了 5 款校园二手平台的信息架构和交易流程', '设计并回收 86 份问卷，用 Excel 做交叉分析', '主笔 18 页调研报告并做 10 分钟答辩'],
    results: ['校赛二等奖'], rawText: '我们对比了 5 款平台，回收了 86 份问卷。',
    locked: false, createdAt: T, updatedAt: T,
  },
];

const capabilities = [
  { id: 'demo_cap_1', name: '用户访谈', level: '熟练', source: '经历', status: 'confirmed', evidence: [{ experienceIndex: 0, experienceId: 'demo_exp_1', quote: '访谈了 12 位同学，整理出 9 条选课与二手交易里的真实痛点' }], evidenceText: '校园二手交易小程序改版（课程项目）：访谈了 12 位同学，整理出 9 条选课与二手交易里的真实痛点', reason: '两次经历里都有独立设计访谈、整理痛点的记录', createdAt: T, updatedAt: T, confirmedAt: T },
  { id: 'demo_cap_2', name: '需求文档 / PRD', level: '能上手', source: '经历', status: 'confirmed', evidence: [{ experienceIndex: 0, experienceId: 'demo_exp_1', quote: '写了一份 6 页的改版需求文档，含页面流程图和验收标准' }], evidenceText: '校园二手交易小程序改版（课程项目）：写了一份 6 页的改版需求文档，含页面流程图和验收标准', reason: '有完整的需求文档产出与验收标准', createdAt: T, updatedAt: T, confirmedAt: T },
  { id: 'demo_cap_3', name: '竞品分析', level: '能上手', source: '经历', status: 'confirmed', evidence: [{ experienceIndex: 1, experienceId: 'demo_exp_2', quote: '对比了 5 款校园二手平台的信息架构和交易流程' }], evidenceText: '全国大学生市场调查大赛（校赛）：对比了 5 款校园二手平台的信息架构和交易流程', reason: '有对比分析的实际产出', createdAt: T, updatedAt: T, confirmedAt: T },
  { id: 'demo_cap_4', name: '数据分析', level: '了解', source: '自述', status: 'confirmed', evidence: [], evidenceText: '', reason: '自述能力：会用 Excel 做基础交叉分析', createdAt: T, updatedAt: T, confirmedAt: T },
  { id: 'demo_cap_5', name: '原型设计（Figma）', level: '能上手', source: '经历', status: 'pending', evidence: [{ experienceIndex: 0, experienceId: 'demo_exp_1', quote: '用 Figma 画了 14 张低保真原型，组织 2 次评审并记录修改' }], evidenceText: '校园二手交易小程序改版（课程项目）：用 Figma 画了 14 张低保真原型，组织 2 次评审并记录修改', reason: '经历里明确写了 Figma 原型产出', createdAt: T, updatedAt: T, confirmedAt: null },
];

const jd1 = `岗位职责：
1. 参与对话式 AI 助手的产品设计，围绕学生选课、资料检索等场景梳理用户需求；
2. 独立完成用户访谈与需求整理，输出需求文档（PRD）并与研发、设计对齐；
3. 跟踪竞品动态，定期输出竞品分析；
4. 协助搭建评测集，跟进每轮迭代的效果复盘。
任职要求：
1. 本科及以上在读，每周到岗 4 天以上，实习 3 个月以上；
2. 能独立做用户访谈并写清需求文档；
3. 了解竞品分析的基本方法；
4. 有 AI 产品相关实习经历者优先；会 Figma 画原型加分。`;

const jd2 = `岗位职责：
1. 负责公众号与小红书的选题、撰稿和排版；
2. 策划线上活动，维护用户社群；
3. 每周复盘内容数据，输出周报。
任职要求：
1. 本科在读，每周到岗 3 天以上；
2. 文字功底扎实，有内容运营经验者优先。`;

const jd3 = `岗位职责：
1. 搭建业务数据看板，维护核心指标口径；
2. 用 SQL 完成取数与归因分析。
任职要求：
1. 本科及以上，每周到岗 4 天，实习 6 个月；
2. 必须熟练掌握 SQL，有数据产品实习经验；
3. 能独立完成 A/B 实验设计。`;

const baseJob = { source: 'demo_fictional', capturedAt: '2026-12-18', jdTruncated: false, matchScoreRaw: null };
const jobs = [
  { ...baseJob, id: 'demo_job_1', jobId: 'demo_job_1', title: 'AI 产品实习生（对话助手方向）', company: '星河智能（虚构）', salaryDesc: '220-280元/天', dailyMin: 220, monthlyMinK: null, city: '上海', district: '杨浦区', expEdu: '本科 | 4天/周 | 3个月', companySize: '100-499人', industry: '人工智能', bossActive: '刚刚活跃', isIntern: true, link: null, direction: '产品', jdSummary: '参与对话式 AI 助手的场景梳理、用户访谈、需求文档与竞品分析，每周到岗 4 天。', jdText: jd1 },
  { ...baseJob, id: 'demo_job_2', jobId: 'demo_job_2', title: '产品运营实习生（内容方向）', company: '云笺科技（虚构）', salaryDesc: '180-220元/天', dailyMin: 180, monthlyMinK: null, city: '上海', district: '徐汇区', expEdu: '本科 | 3天/周 | 3个月', companySize: '20-99人', industry: '企业服务', bossActive: '今日活跃', isIntern: true, link: null, direction: '运营', jdSummary: '负责公众号与小红书选题、活动策划和内容数据周报。', jdText: jd2 },
  { ...baseJob, id: 'demo_job_3', jobId: 'demo_job_3', title: '数据产品实习生', company: '北辰数据（虚构）', salaryDesc: '250-300元/天', dailyMin: 250, monthlyMinK: null, city: '上海', district: '浦东新区', expEdu: '本科 | 4天/周 | 6个月', companySize: '500-999人', industry: '大数据', bossActive: '刚刚活跃', isIntern: true, link: null, direction: '产品', jdSummary: '搭建业务数据看板、用 SQL 取数归因；要求必须熟练掌握 SQL。', jdText: jd3 },
];

const target = {
  id: 'demo_tgt_1', directionId: 'demo_dir_1', directionTitle: 'AI 产品经理（实习）', keywords: ['AI 产品', '产品助理'],
  preferences: { ...prefs }, active: true, createdAt: T, updatedAt: T,
};

const directions = [
  { id: 'demo_dir_1', title: 'AI 产品经理（实习）', fit: '你有两次从用户访谈 → 需求文档的完整经历，和 AI 产品实习的日常最接近。', basis: ['访谈 12 位同学并整理 9 条痛点', '写过 6 页改版需求文档并画了 14 张原型', '有竞品对比与问卷分析经验'], uncertainty: '还没有 AI 产品相关实习，也没有评测集经验；上海实习岗位竞争激烈。', nextStep: '打开「岗位」并抓取最新岗位，先用关键词“AI 产品”筛 3 个岗位，做一次匹配，看硬性要求缺口在哪。', keywords: ['AI 产品', '产品助理'], status: 'interested', engine: 'llm', createdAt: T },
  { id: 'demo_dir_2', title: '用户研究（实习）', fit: '用户访谈和问卷分析都有实际产出，但缺少心理学/统计的系统训练。', basis: ['独立访谈 12 位用户', '回收 86 份问卷并做交叉分析'], uncertainty: '这个方向偏研究，和“做产品”的长期目标可能不一致。', nextStep: '找 1 个用户研究实习 JD 对比一下日常工作。', keywords: ['用户研究'], status: 'proposed', engine: 'llm', createdAt: T },
  { id: 'demo_dir_3', title: '内容运营（实习）', fit: '如果愿意走内容方向，你的报告写作能力可以迁移。', basis: ['主笔 18 页调研报告'], uncertainty: '你自己把这个方向标记为“不考虑”，这里保留只用于演示。', nextStep: '无需行动。', keywords: ['内容运营'], status: 'dismissed', engine: 'llm', createdAt: T },
];

function buildMatches() {
  const m1items = [
    { requirement: '每周到岗 4 天以上', text: '每周到岗 4 天以上，实习 3 个月以上', status: 'satisfied', reason: '你的偏好里填了每周可到岗 4 天、可实习 6 个月；但到岗时间属于“你说了算”的偏好，报名前请再确认课表。', isHard: true, core: true, evidence: [{ capabilityId: '__manual__', manual: true, quote: '你自己确认：每周可到岗 4 天、可实习 6 个月（示例）' }], manual: true, manualNote: '到岗天数由你自己确认（示例）' },
    { requirement: '能独立做用户访谈并写清需求文档', text: '能独立做用户访谈并写清需求文档', status: 'satisfied', reason: '你有 12 位同学的访谈记录与 6 页需求文档，两条都直接对得上。', isHard: false, core: true, evidence: [{ capabilityId: 'demo_cap_1', quote: '访谈了 12 位同学，整理出 9 条选课与二手交易里的真实痛点' }, { capabilityId: 'demo_cap_2', quote: '写了一份 6 页的改版需求文档，含页面流程图和验收标准' }] },
    { requirement: '了解竞品分析的基本方法', text: '跟踪竞品动态，定期输出竞品分析', status: 'satisfied', reason: '你对比过 5 款平台的信息架构和交易流程。', isHard: false, core: true, evidence: [{ capabilityId: 'demo_cap_3', quote: '对比了 5 款校园二手平台的信息架构和交易流程' }] },
    { requirement: '会用 Figma 画原型', text: '会 Figma 画原型加分', status: 'gap', reason: '你有一段 Figma 原型经历，但对应的能力卡还在“待确认”——确认后会重新判断。', isHard: false, core: false, evidence: [] },
    { requirement: 'AI 产品相关实习经历', text: '有 AI 产品相关实习经历者优先', status: 'unknown', unknownReason: '档案未提供', reason: '你没有填写 AI 产品相关实习；这一条是加分项，不是硬性门槛。', isHard: false, core: false, evidence: [] },
  ];
  const m3items = [
    { requirement: '必须熟练掌握 SQL', text: '必须熟练掌握 SQL', status: 'gap', reason: '档案里没有任何 SQL 相关经历或能力。', isHard: true, core: true, evidence: [] },
    { requirement: '每周到岗 4 天，实习 6 个月', text: '每周到岗 4 天，实习 6 个月', status: 'unknown', unknownReason: '档案未提供', reason: '偏好里写了 4 天、6 个月，但没有写过起止时间，无法确认。', isHard: true, core: true, evidence: [] },
    { requirement: '数据看板与指标口径', text: '搭建业务数据看板，维护核心指标口径', status: 'unknown', unknownReason: '证据不足', reason: '你会用 Excel 做交叉分析，但没有数据看板相关证据。', isHard: false, core: true, evidence: [] },
  ];
  const mk = (id, jobId, items, engine = 'llm') => {
    const match = { id, jobId, engine, model: '示例（虚构模型输出）', items, summary: '', overridden: items.some((i) => i.manual), createdAt: T, updatedAt: T };
    match.verdict = computeVerdict(match, target, jobs.find((j) => j.id === jobId));
    match.originalVerdict = match.verdict;
    return match;
  };
  return [mk('demo_mat_1', 'demo_job_1', m1items), mk('demo_mat_3', 'demo_job_3', m3items)];
}

const resumeMd = `# 林小满（求职意向：AI 产品实习生）

## 教育背景
- 某大学（虚构）· 哲学专业 · 硕士在读（2026.09 入学）· 预计 2029 年毕业

## 项目经历
**校园二手交易小程序改版（产品组长）**（2025.03–2025.06）
- 访谈 12 位同学，整理 9 条选课与二手交易痛点，按影响面与实现成本排出优先级
- 独立撰写 6 页改版需求文档，含页面流程图和验收标准，组织 2 次评审并记录修改
- 用 Figma 完成 14 张低保真原型

**全国大学生市场调查大赛（队长）**（2024.10–2025.01）
- 对比 5 款校园二手平台的信息架构与交易流程
- 设计并回收 86 份问卷，用 Excel 完成交叉分析，主笔 18 页调研报告并答辩

## 能力与工具
- 用户访谈（熟练）· 需求文档 / PRD（能上手）· 竞品分析（能上手）· 数据分析（了解）

## 说明
- 本简历针对「星河智能 · AI 产品实习生（对话助手方向）」（虚构示例）。
- 目前缺口：Figma 原型能力待你确认；AI 产品相关实习经历「还不知道（档案未提供）」。`;

const plan = {
  mustKnow: ['对话式 AI 助手的产品设计：可能会问你怎么设计“选课问答”的对话流程', '用户访谈怎么设计提纲、怎么从访谈里提炼需求', '需求文档里怎么写验收标准'],
  gaps: ['Figma 原型能力卡还未确认——如果被问“你会画原型吗”，要提前想好怎么用课程项目里的 14 张原型作答', '没有 AI 产品实习经历：准备好“为什么想做 AI 产品”的真实动机'],
  questions: [
    { q: '请介绍一个你从 0 到 1 推动的项目', why: '考察需求拆解与推进能力', hint: '用「校园二手交易小程序改版」：先讲 12 位同学访谈发现的 9 条痛点，再讲需求文档和验收标准，最后讲评审后的修改。' },
    { q: '你怎么判断一个需求该不该做？', why: '产品实习生的基本功', hint: '结合你按“影响面 × 实现成本”排优先级的做法，说清楚这是课程项目里的简化方法。' },
    { q: '你对 AI 助手的评测有什么了解？', why: 'JD 里写了“协助搭建评测集”', hint: '档案里没有评测经验，可以直接说没做过，并讲你会怎么补（例如先看竞品的回答样例、列出常见失败类型）。' },
  ],
  checklist: ['把 6 页需求文档和 14 张原型截图整理成一页作品集', '准备 1 分钟自我介绍：为什么哲学背景想做 AI 产品', '准备 2 个反问：团队现在怎么评测效果？实习生会独立负责哪个模块？'],
  facts: ['快照岗位描述里出现“协助搭建评测集”“每周到岗 4 天”。'],
};

const interview = {
  id: 'demo_int_1', applicationId: 'demo_app_1', jobId: 'demo_job_1', matchId: 'demo_mat_1', jobTitle: jobs[0].title, company: jobs[0].company,
  plan, review: { questions: '自我介绍；讲一个项目；问了我对 AI 评测的理解；最后为什么想做 AI 产品。', answeredWell: '项目讲清楚了，面试官对访谈细节追问较多。', gotStuck: '被问到“你知道怎么做评测集吗”时没答上来；也问了我每周能来几天。', interviewerFocus: '评测经验、到岗时间', result: '面试后' },
  summary: '面试官主要验证两件事：你能不能把用户访谈转成需求，以及你对 AI 评测有没有概念。项目部分答得扎实；评测相关的问题明显被问住，需要补课；对方还确认了每周到岗天数，说明这是硬性条件。',
  suggestions: [
    { id: 'demo_sug_1', type: 'new_gap', text: '补一节「AI 评测基础」：知道怎么定义评测维度、怎么设计评测集与样例', detail: '来自本次复盘：被问到评测集时答不上来。', status: 'pending', createdAt: T },
    { id: 'demo_sug_2', type: 'update_preference', key: 'dailyMin', value: 220, text: '这家给到 220 元/天且愿意继续聊，可以把日薪下限从 200 提到 220？', detail: '仅凭一次面试不足以定论，建议你自己决定。', status: 'pending', createdAt: T },
  ],
  createdAt: T, updatedAt: T,
};

const events = [
  { id: 'demo_evt_1', type: 'onboarding_completed', payload: { mode: 'demo' }, refId: null, at: '2026-12-18T10:00:00.000Z' },
  { id: 'demo_evt_2', type: 'experience_added', payload: { title: experiences[0].title }, refId: 'demo_exp_1', at: '2026-12-18T10:01:00.000Z' },
  { id: 'demo_evt_3', type: 'capability_confirmed', payload: { name: '用户访谈', level: '熟练' }, refId: 'demo_cap_1', at: '2026-12-18T10:02:00.000Z' },
  { id: 'demo_evt_4', type: 'match_generated', payload: { jobId: 'demo_job_1', verdict: 'apply' }, refId: 'demo_mat_1', at: '2026-12-18T10:05:00.000Z' },
  { id: 'demo_evt_5', type: 'resume_saved', payload: { title: '星河智能（虚构） · AI 产品实习生（对话助手方向）' }, refId: 'demo_res_1', at: '2026-12-18T10:08:00.000Z' },
  { id: 'demo_evt_6', type: 'application_added', payload: { jobId: 'demo_job_1', status: '已投递' }, refId: 'demo_app_1', at: '2026-12-18T10:10:00.000Z' },
  { id: 'demo_evt_7', type: 'interview_plan_generated', payload: {}, refId: 'demo_int_1', at: '2026-12-18T10:15:00.000Z' },
  { id: 'demo_evt_8', type: 'interview_review_summarized', payload: { suggestions: 2 }, refId: 'demo_int_1', at: '2026-12-18T10:40:00.000Z' },
];

export function buildDemoData() {
  const matches = buildMatches();
  const apps = [{
    id: 'demo_app_1', jobId: 'demo_job_1', matchId: 'demo_mat_1', jobTitle: jobs[0].title, company: jobs[0].company, salaryDesc: jobs[0].salaryDesc, city: '上海',
    status: '面试后', note: '示例：一面结束，等结果', history: [{ status: '建议投', at: T }, { status: '已投递', at: T }, { status: '面试中', at: T }, { status: '面试后', at: T }], createdAt: T, updatedAt: T,
  }];
  return {
    settings: [{ id: 'settings', schemaVersion: SCHEMA_VERSION, onboarded: true, demo: true, model: { baseUrl: '', apiKey: '', model: '', lastTestedAt: null, lastTestOk: null }, createdAt: T, updatedAt: T }],
    profile: [{ id: 'profile', schemaVersion: SCHEMA_VERSION, name: '林小满（虚构）', school: '某大学（虚构）', major: '哲学', graduationYear: '2029', grade: '研一', email: '', phone: '', preferences: { ...prefs }, gaps: ['补一节「AI 评测基础」：知道怎么定义评测维度、怎么设计评测集与样例'], notes: '- 面 AI 产品实习时，提前准备“为什么哲学背景适合做产品”', rawPasteText: '', updatedAt: T }],
    experiences,
    capabilities,
    directions,
    targets: [target],
    jobs,
    matches,
    resumes: [{ id: 'demo_res_1', jobId: 'demo_job_1', matchId: 'demo_mat_1', mode: 'tailored', title: '星河智能（虚构） · AI 产品实习生（对话助手方向）', markdown: resumeMd, status: 'draft', model: '示例（虚构模型输出）', exportedAt: null, createdAt: '2026-12-18T10:08:00.000Z', updatedAt: T }],
    applications: apps,
    interviews: [interview],
    events,
  };
}
