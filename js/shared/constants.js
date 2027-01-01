// 全局常量与枚举（唯一真源：UI / 规则 / 校验 / 测试都从这里取）

export const APP_NAME = '求职助手';
export const APP_SUBTITLE = 'Job-Offer-Assistant';
export const APP_VERSION = '1.0.0';
export const SCHEMA_VERSION = '1.0';

export const MODES = { PERSONAL: 'personal', DEMO: 'demo' };

// 四态（PRD 术语：满足 / 部分满足 / 缺口 / 还不知道）
export const MATCH_STATUS = { SATISFIED: 'satisfied', PARTIAL: 'partial', GAP: 'gap', UNKNOWN: 'unknown' };
export const STATUS_LABEL = { satisfied: '满足', partial: '部分满足', gap: '缺口', unknown: '还不知道' };
export const UNKNOWN_REASONS = ['档案未提供', 'JD 未写明', '证据不足'];
export const DEFAULT_UNKNOWN_REASON = '证据不足';

// 三档建议（界面：建议投 / 暂缓 / 不建议）
export const VERDICT = { APPLY: 'apply', HOLD: 'hold', SKIP: 'skip' };
export const VERDICT_LABEL = { apply: '建议投', hold: '暂缓', skip: '不建议' };

// 投递状态（中文枚举）
export const APPLICATION_STATUS = ['建议投', '暂缓', '已投递', '面试中', '面试后', '未通过', '已放弃'];
export const KANBAN_COLUMNS = ['建议投', '暂缓', '已投递', '面试中', '面试后', '未通过', '已放弃'];

// 能力
export const CAP_LEVELS = ['了解', '能上手', '熟练', '能教别人'];
export const CAP_SOURCES = ['经历', '自述'];

// 事件日志类型（与数据结构 §4.6 对齐）
export const EVENT_TYPES = [
  'onboarding_completed', 'settings_saved', 'api_key_set',
  'experience_added', 'experience_updated', 'experience_deleted',
  'capability_draft_created', 'capability_confirmed', 'capability_rejected', 'capability_level_changed',
  'direction_proposed', 'direction_interested', 'direction_dismissed',
  'target_set', 'job_imported', 'match_generated', 'match_overridden',
  'resume_generated', 'resume_saved', 'resume_exported',
  'application_added', 'application_status_changed',
  'interview_plan_generated', 'interview_review_summarized', 'interview_suggestion_applied', 'interview_suggestion_ignored',
  'data_exported', 'data_imported', 'data_cleared', 'demo_entered',
];

// 规则阈值（PRD / Agent 设计 §四）
export const VERDICT_RULES = { SAT_PART_MIN: 0.6, UNKNOWN_HARD_MAX: 1, CORE_SHARE_MIN: 0.4 };

// 快照与示例
export const SNAPSHOT_ID = 'snapshot_2026-12-18';
export const SNAPSHOT_DATE = '2026-12-18';
export const SNAPSHOT_LABEL = '岗位由本机抓取服务从 BOSS 直聘获取';
export const LIVE_SOURCE = 'live_boss_crawl';
export const SNAPSHOT_SOURCE = 'snapshot_boss_2026-12-18';

// 界面固定文案（用户使用说明口吻）
export const COPY = {
  privacyHome: '你的档案只存在这台浏览器：不用注册账号，数据不会上传到任何平台服务器。',
  modelCall: '点击「生成」「匹配」等按钮时，本次任务需要的片段会发给你自己配置的模型服务商（用你的 Key）。',
  demoBanner: '你正在看一份虚构示例，不是你自己的档案。',
  snapshotSource: SNAPSHOT_LABEL,
  emptyProfile: '你的档案还是空的。先花 5 分钟，让建档 Agent 认识你。',
  snapshotPaste: '岗位可以按你的求职意向实时抓取，也可以把自己看到的岗位 JD 粘贴进来；两种岗位都会保存到下面列表，一起做筛选和匹配。',
  noEvidence: '还不知道 · 因为：证据不足',
  emptyJobs: '还没有岗位。点上方「按意向抓取岗位」获取最新岗位，或者点「粘贴一个 JD」把看到的岗位加进来。',
};

// 索引库（与数据结构 §2 对齐）
export const DB_NAME = 'joa_db';
export const DB_VERSION = 1;
export const STORE_NAMES = ['settings', 'profile', 'experiences', 'capabilities', 'directions', 'targets', 'jobs', 'matches', 'resumes', 'applications', 'interviews', 'events'];

// 岗位类型
export const WORK_TYPES = ['实习', '校招', '社招'];
// 导出包
export const EXPORT_APP = 'job-offer-assistant';
export const EXPORT_KIND = 'joa_export';
// 首次调用前提示的存储键（sessionStorage）
export const CONSENT_KEY = 'joa_consent_host';
export const MODE_KEY = 'joa_mode';
export const PENDING_RESUME_KEY = 'joa_pending_resume_draft';

// 演示 / 个人 两种模式下的隔离前缀
export const DEMO_PREFIX = 'demo_';

// 建议给用户填的默认模型占位（不预设任何厂商为唯一选项）
export const MODEL_PLACEHOLDER = { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' };
