// 粘贴一个你自己看到的 JD（抓取结果之外补充岗位时用）
import { esc, toast, setBusy } from '../dom.js';
import { friendlyError } from '../../llm/errors.js';
import { nid, nowIso } from '../../shared/util.js';

function parseSalary(s) {
  const t = String(s || '');
  let m = t.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*元\/天/);
  if (m) return { dailyMin: Math.round(Number(m[1])), monthlyMinK: null };
  m = t.match(/(\d+(?:\.\d+)?)\s*元\/天/);
  if (m) return { dailyMin: Math.round(Number(m[1])), monthlyMinK: null };
  m = t.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*[KkKＫ]/);
  if (m) return { dailyMin: null, monthlyMinK: Number(m[1]) };
  m = t.match(/(\d+(?:\.\d+)?)\s*[KkKＫ]/);
  if (m) return { dailyMin: null, monthlyMinK: Number(m[1]) };
  return { dailyMin: null, monthlyMinK: null };
}
function guessDirection(title) {
  const t = title || '';
  if (/产品|PM|项目/.test(t)) return '产品';
  if (/运营|市场|增长|商务|内容/.test(t)) return '运营';
  if (/销售|顾问|客户|招商/.test(t)) return '销售';
  if (/算法|开发|工程师|研发|数据|前端|后端|测试|架构/.test(t)) return '研发';
  return '其他';
}

const CITIES = ['北京', '上海', '广州', '深圳', '杭州', '南京', '成都', '武汉', '西安', '苏州', '厦门', '长沙', '重庆', '天津', '合肥', '青岛', '郑州', '济南', '大连', '珠海', '福州', '宁波', '无锡', '佛山', '东莞', '香港'];
const TITLE_WORDS = /实习|产品|运营|研发|工程|算法|设计|分析|顾问|助理|经理|专员|编辑|测试|开发|市场|增长|数据|项目|客户|销售/;

/** 从粘贴的 JD 原文里猜几个必填/常用字段（只填空着的，不覆盖你已经写的内容） */
export function guessFieldsFromJd(text) {
  const t = String(text || '');
  const out = {};
  const grab = (re) => { const m = t.match(re); return m && m[1] ? m[1].trim().replace(/[，,。；;].*$/, '').slice(0, 30) : ''; };
  const grabLabeled = (labels) => {
    const bracket = grab(new RegExp(`[【\\[]\\s*(?:${labels})\\s*[】\\]]\\s*[：:]?\\s*([^\\n【】]{2,30})`));
    if (bracket) return bracket;
    return grab(new RegExp(`(?:^|\\n)\\s*(?:${labels})\\s*[：:]\\s*([^\\n【】]{2,30})`));
  };
  out.title = grabLabeled('岗位名称|职位名称|岗位|职位');
  if (!out.title) {
    const firstLine = (t.split(/\n/).map((x) => x.trim()).find(Boolean) || '');
    if (firstLine && firstLine.length <= 28 && TITLE_WORDS.test(firstLine)) out.title = firstLine.replace(/^[【\[]|[】\]]$/g, '');
  }
  out.company = grabLabeled('公司名称|公司|企业');
  const sal = t.match(/\d+(?:\.\d+)?(?:\s*[-~至]\s*\d+(?:\.\d+)?)?\s*(?:元\s*\/\s*天|[KkＫ])/);
  if (sal) out.salary = sal[0].replace(/\s+/g, '');
  out.city = CITIES.find((c) => t.includes(c)) || '';
  if (/(元\s*\/\s*天|实习|在校|每周.{0,5}天)/.test(t)) out.isIntern = 'intern';
  else if (/(社招|校招|应届|工作经验)/.test(t)) out.isIntern = 'full';
  return out;
}

export async function render(_params, App) {
  const readOnly = App.isDemo();
  const html = `
  <div class="page-head">
    <div><div class="small"><a href="#/jobs">← 岗位</a></div><h1 style="margin-top:4px">粘贴一个 JD</h1>
    <div class="sub">在招聘平台、内推群或公众号看到感兴趣的岗位，就把 JD 原文贴到这里。保存后同样可以做匹配、生成简历、加进投递计划和准备面试。</div></div>
  </div>
  ${readOnly ? '<div class="banner banner-demo"><b>示例模式：</b>示例模式下只能浏览，不能导入岗位。切回「我的档案」后即可保存。</div>' : ''}
  <div class="card">
    <div class="form-grid">
      <div class="field span-2"><label>JD 原文（必填，至少 30 个字）</label><textarea id="ji-jd" rows="10" placeholder="把岗位职责、任职要求原文粘贴在这里…" ${readOnly ? 'disabled' : ''}></textarea><div class="help">内容只保存在这台浏览器里，做匹配时才会发给你配置的模型服务商。粘贴后会自动识别岗位名、公司、薪资和城市，识别不准可以直接改。</div></div>
      <div class="field"><label>岗位名称（必填）</label><input type="text" id="ji-title" placeholder="例如：AI 产品实习生" ${readOnly ? 'disabled' : ''}></div>
      <div class="field"><label>公司（可空）</label><input type="text" id="ji-company" placeholder="例如：某某科技" ${readOnly ? 'disabled' : ''}></div>
      <div class="field"><label>薪资（可空）</label><input type="text" id="ji-salary" placeholder="例如：200-250元/天 或 15-20K" ${readOnly ? 'disabled' : ''}></div>
      <div class="field"><label>城市（可空）</label><input type="text" id="ji-city" placeholder="上海" ${readOnly ? 'disabled' : ''}></div>
      <div class="field"><label>岗位类型</label><select id="ji-intern" ${readOnly ? 'disabled' : ''}><option value="intern">实习</option><option value="full">非实习（社招/校招）</option><option value="unknown">不确定</option></select></div>
      <div class="field"><label>原链接（可空，只做记录）</label><input type="text" id="ji-link" placeholder="https://…" ${readOnly ? 'disabled' : ''}></div>
      <div class="field"><label>学历/到岗等标签（可空）</label><input type="text" id="ji-edu" placeholder="例如：本科 | 4天/周 | 3个月" ${readOnly ? 'disabled' : ''}></div>
    </div>
    <div class="row" style="margin-top:14px">
      <button class="btn" id="ji-save" type="button" ${readOnly ? 'disabled' : ''}><span class="spinner"></span><span class="btn-label">保存并打开这个岗位</span></button>
      <a class="btn btn-ghost" href="#/jobs">取消</a>
    </div>
  </div>
  <p class="small muted">保存后，这个岗位会标注为「你粘贴的 JD」，和实时抓取到的岗位一起显示在岗位列表里。</p>`;

  return {
    title: '粘贴 JD',
    html,
    sidebarCtx: { title: '粘贴 JD', data: { note: '用户正在粘贴一个自己看到的 JD；本页不调用模型。' } },
    mount(root) {
      const jdEl = root.querySelector('#ji-jd');
      const fillIfEmpty = (id, val, isSelect = false) => {
        const el = root.querySelector(`#${id}`);
        if (!el || !val) return;
        if (isSelect) { if (el.value === 'intern' && val === 'full') el.value = val; return; }
        if (!el.value.trim()) el.value = val;
      };
      jdEl?.addEventListener('input', () => {
        if (jdEl.value.length < 30) return;
        const g = guessFieldsFromJd(jdEl.value);
        fillIfEmpty('ji-title', g.title);
        fillIfEmpty('ji-company', g.company);
        fillIfEmpty('ji-salary', g.salary);
        fillIfEmpty('ji-city', g.city);
        fillIfEmpty('ji-intern', g.isIntern, true);
      });
      root.querySelector('#ji-save')?.addEventListener('click', async (e) => {
        if (!App.requirePersonal()) return;
        const v = (id) => root.querySelector(`#${id}`).value.trim();
        const jdText = v('ji-jd'); const title = v('ji-title');
        if (jdText.length < 30) { toast('JD 原文太短：至少 30 个字，把职责和要求一起贴上。', 'warn'); return; }
        if (!title) { toast('岗位名称不能为空。', 'warn'); return; }
        const btn = e.currentTarget; setBusy(btn, true);
        try {
          const now = nowIso();
          const id = nid('job');
          const salaryDesc = v('ji-salary') || null;
          const sal = parseSalary(salaryDesc || '');
          const type = root.querySelector('#ji-intern').value;
          const isIntern = type === 'intern' ? true : type === 'full' ? false : null;
          const job = {
            id, jobId: id, title: title.slice(0, 80), company: v('ji-company') || null,
            salaryDesc, dailyMin: sal.dailyMin, monthlyMinK: sal.monthlyMinK,
            city: v('ji-city') || null, district: null, expEdu: v('ji-edu') || null,
            companySize: null, industry: null, bossActive: null, isIntern,
            link: v('ji-link') || null, jdSummary: jdText.replace(/\s+/g, ' ').slice(0, 90), jdText, jdTruncated: false,
            source: 'user_paste', capturedAt: now, direction: guessDirection(title), matchScoreRaw: null,
          };
          await App.repo.saveJob(job);
          await App.repo.addEvent('job_imported', { title: job.title, company: job.company }, id);
          toast('已保存；可以开始匹配了', 'ok');
          App.nav(`#/jobs/${encodeURIComponent(id)}`);
        } catch (err) { toast(friendlyError(err), 'err'); setBusy(btn, false); }
      });
    },
  };
}
