// Agent 评测脚本：3 份虚构画像 × 12 条真实岗位快照 = 36 组
//
// 用法：
//   node tests/eval/run_eval.mjs                 # 规则引擎基线（不需要 Key）
//   node tests/eval/run_eval.mjs --llm           # 真实模型评测（需要环境变量，见下）
//
// 真实模型评测的环境变量（只在你本机终端里设置，不会写到任何文件）：
//   JOA_API_KEY   = 你的 API Key（必填）
//   JOA_BASE_URL  = OpenAI 兼容的 Base URL（默认 https://api.openai.com/v1）
//   JOA_MODEL     = 模型名（必填，例如 gpt-4o-mini / deepseek-chat / qwen-plus）
//
// 输出：tests/eval/report_{日期}_{mode}.json，并在终端打印摘要表。
// 说明：本脚本用用户自己的 Key 直连模型服务商；不经过任何后端，不写入 Demo 的 IndexedDB。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoryRepo } from '../../js/store/repo.js';
import { ruleBasedMatch, defaultCtx } from '../../js/core/workflows.js';
import { computeVerdict } from '../../js/core/rules.js';
import { validateW4Match } from '../../js/core/validators.js';
import { buildW4Match } from '../../js/llm/prompts.js';
import { LlmClient, parseLooseJson, normalizeEndpoint } from '../../js/llm/client.js';
import { MATCH_STATUS, VERDICT } from '../../js/shared/constants.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const TODAY = new Date().toISOString().slice(0, 10);

const profiles = readJson(path.join(HERE, 'eval_profiles.json')).profiles;
const jobPicks = readJson(path.join(HERE, 'eval_jobs.json')).jobs;
const expected = readJson(path.join(HERE, 'eval_expected.json'));
const snapshot = readJson(path.join(ROOT, 'data/snapshot_2026-12-18.json')).jobs;
const jobMap = new Map(snapshot.map((j) => [j.jobId, j]));

const args = process.argv.slice(2);
const LLM_MODE = args.includes('--llm');
const limitArg = args.find((a) => a.startsWith('--limit='));
const LIMIT = limitArg ? Number(limitArg.split('=')[1]) : Infinity;

function makeRepo(p, job) {
  const repo = createMemoryRepo({
    profile: [{ ...p.profile, id: 'profile' }],
    experiences: p.experiences,
    capabilities: p.capabilities,
    targets: [p.target],
  });
  return repo.saveJob({ ...job, id: job.jobId, jobId: job.jobId }).then(() => repo);
}

function isValidEvidence(ev, capsById) {
  const cap = capsById.get(ev.capabilityId);
  if (!cap || cap.status !== 'confirmed') return false;
  return typeof ev.quote === 'string' && ev.quote.trim().length > 0;
}

function keywordCheck(items, mustUnknown) {
  const out = [];
  for (const kw of mustUnknown || []) {
    const hits = items.filter((it) => String(it.text || it.requirement || '').toLowerCase().includes(kw.toLowerCase()));
    if (!hits.length) { out.push({ kw, found: false, unknown: false }); continue; }
    const unknown = hits.every((it) => it.status === MATCH_STATUS.UNKNOWN);
    out.push({ kw, found: true, unknown, statuses: hits.map((it) => it.status) });
  }
  return out;
}

function summarizeCase(p, job, pick, match, caps) {
  const capsById = new Map(caps.map((c) => [c.id, c]));
  const items = match.items || [];
  let satPart = 0; let validEv = 0; let noEv = 0;
  for (const it of items) {
    if (it.status === MATCH_STATUS.SATISFIED || it.status === MATCH_STATUS.PARTIAL) {
      satPart += 1;
      if ((it.evidence || []).some((ev) => isValidEvidence(ev, capsById))) validEv += 1;
      if (!(it.evidence || []).some((ev) => isValidEvidence(ev, capsById))) noEv += 1;
    }
  }
  const caseId = `${p.id}__${job.jobId}`;
  const exp = expected.cases[caseId] || {};
  const kwChecks = keywordCheck(items, exp.must_unknown);
  const ruleVerdict = match.verdict?.verdict || null;
  return {
    caseId, profile: p.id, profileLabel: p.label, jobId: job.jobId, jobTitle: job.title, company: job.company, bucket: pick.bucket,
    engine: match.engine, model: match.model || null,
    verdict: ruleVerdict, expectedVerdict: exp.expected_verdict || null, agree: ruleVerdict === exp.expected_verdict,
    verdictReason: (match.verdict?.reasons || [])[0]?.text || '',
    counts: { total: items.length, satisfied: items.filter((i) => i.status === 'satisfied').length, partial: items.filter((i) => i.status === 'partial').length, gap: items.filter((i) => i.status === 'gap').length, unknown: items.filter((i) => i.status === 'unknown').length },
    hits: items.filter((i) => i.status === 'satisfied').map((i) => (i.evidence || []).map((e) => capsById.get(e.capabilityId)?.name).filter(Boolean)).flat(),
    satPart, validEvidence: validEv, noEvidenceSatPart: noEv,
    downgraded: items.filter((i) => String(i.reason || '').startsWith('规则降级')).length,
    mustUnknown: kwChecks,
    note: exp.note || '',
  };
}

async function runRuleCase(p, job) {
  const repo = await makeRepo(p, job);
  const ctx = defaultCtx(repo, null);
  return ruleBasedMatch(ctx, { jobId: job.jobId });
}

async function runLlmCase(p, job, client, counters) {
  const repo = await makeRepo(p, job);
  const caps = await repo.listCapabilities();
  const exps = await repo.listExperiences();
  const target = await repo.getActiveTarget();
  const prompt = buildW4Match({ job, capabilities: caps, experiences: exps, target });
  let raw = null; let attempts = 0; let parseOk = false; let lastErr = null;
  const t0 = Date.now();
  for (let i = 0; i < 2; i += 1) {
    attempts += 1;
    const user = i === 0 ? prompt.user : `${prompt.user}\n\n上一次的输出无法被解析为合法 JSON。请只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。`;
    try {
      const { text } = await client.chat([{ role: 'system', content: prompt.system }, { role: 'user', content: user }], { temperature: 0.2, maxTokens: 2800, timeoutMs: 90000 });
      const parsed = parseLooseJson(text);
      if (parsed.ok) { raw = parsed.value; parseOk = true; break; }
      lastErr = 'E_BAD_JSON';
    } catch (e) { lastErr = e?.code || 'E_UNKNOWN'; if (lastErr !== 'E_BAD_JSON') break; }
  }
  const latencyMs = Date.now() - t0;
  counters.calls += 1; counters.attempts += attempts; counters.latencies.push(latencyMs);
  if (!parseOk) { counters.failed += 1; return { error: lastErr || 'E_BAD_JSON', attempts, latencyMs, items: [], verdict: null }; }
  const valid = validateW4Match(raw, { capabilityIds: caps.filter((c) => c.status === 'confirmed').map((c) => c.id) });
  const verdict = computeVerdict(valid, target, job);
  counters.firstTryOk += attempts === 1 ? 1 : 0;
  return { id: `eval_${p.id}_${job.jobId}`, jobId: job.jobId, engine: 'llm', model: client.cfg.model, items: valid.items, summary: valid.summary, verdict, attempts, latencyMs };
}

async function main() {
  const cases = [];
  const counters = { calls: 0, attempts: 0, firstTryOk: 0, failed: 0, failedCases: [], latencies: [] };

  let client = null;
  if (LLM_MODE) {
    const apiKey = process.env.JOA_API_KEY || process.env.OPENAI_API_KEY || '';
    const baseUrl = process.env.JOA_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
    const model = process.env.JOA_MODEL || process.env.OPENAI_MODEL || '';
    if (!apiKey || !model) {
      console.error('\n[--llm] 需要先设置环境变量：JOA_API_KEY 和 JOA_MODEL（可选 JOA_BASE_URL）。示例：\n  JOA_API_KEY=sk-xxx JOA_MODEL=gpt-4o-mini JOA_BASE_URL=https://api.openai.com/v1 node tests/eval/run_eval.mjs --llm\n');
      process.exit(2);
    }
    client = new LlmClient();
    client.configure({ apiKey, baseUrl, model });
    console.log(`模型评测：base=${normalizeEndpoint(baseUrl)} model=${model}`);
  }

  let n = 0;
  for (const p of profiles) {
    for (const pick of jobPicks) {
      if (n >= LIMIT) break;
      const job = jobMap.get(pick.jobId);
      if (!job) { console.error('快照里找不到岗位', pick.jobId); continue; }
      n += 1;
      let match;
      if (LLM_MODE) {
        match = await runLlmCase(p, job, client, counters);
        if (match.error) {
          counters.failedCases.push({ caseId: `${p.id}__${job.jobId}`, error: match.error });
          const row = { caseId: `${p.id}__${job.jobId}`, profile: p.id, jobId: job.jobId, jobTitle: job.title, bucket: pick.bucket, error: match.error, verdict: null, expectedVerdict: (expected.cases[`${p.id}__${job.jobId}`] || {}).expected_verdict || null };
          cases.push(row);
          continue;
        }
      } else {
        match = await runRuleCase(p, job);
      }
      const caps = await (await makeRepo(p, job)).listCapabilities();
      const row = summarizeCase(p, job, pick, match, caps);
      if (LLM_MODE) { row.attempts = match.attempts; row.latencyMs = match.latencyMs; row.items = match.items; }
      cases.push(row);
    }
  }

  const scored = cases.filter((c) => !c.error);
  const N = scored.length;
  const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : 'n/a');
  const median = (arr) => { if (!arr.length) return null; const a = [...arr].sort((x, y) => x - y); const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2); };

  const agree = scored.filter((c) => c.agree).length;
  const agreeByBucket = {};
  for (const b of ['高匹配', '边缘', '明显不匹配']) {
    const rows = scored.filter((c) => c.bucket === b);
    agreeByBucket[b] = { n: rows.length, agree: rows.filter((c) => c.agree).length };
  }
  const totalItems = scored.reduce((s, c) => s + c.counts.total, 0);
  const satPart = scored.reduce((s, c) => s + c.satPart, 0);
  const validEv = scored.reduce((s, c) => s + c.validEvidence, 0);
  const noEv = scored.reduce((s, c) => s + c.noEvidenceSatPart, 0);
  const downgraded = scored.reduce((s, c) => s + c.downgraded, 0);
  const kwRows = scored.flatMap((c) => c.mustUnknown.map((k) => ({ ...k, caseId: c.caseId })));
  const kwFound = kwRows.filter((k) => k.found);
  const kwHit = kwFound.filter((k) => k.unknown);

  const dist = { verdict: {}, expected: {} };
  for (const c of scored) {
    dist.verdict[c.verdict] = (dist.verdict[c.verdict] || 0) + 1;
    dist.expected[c.expectedVerdict] = (dist.expected[c.expectedVerdict] || 0) + 1;
  }

  const agg = {
    mode: LLM_MODE ? 'llm' : 'rules-keyword',
    model: LLM_MODE ? client.cfg.model : null,
    n: N,
    casesTotal: cases.length,
    verdictAgreement: { agree, n: N, rate: pct(agree, N), byBucket: agreeByBucket },
    verdictDist: dist,
    items: { total: totalItems, satPart, unknownRatio: totalItems ? +(scored.reduce((s, c) => s + c.counts.unknown, 0) / totalItems).toFixed(3) : null },
    B1_evidenceValidRate: { valid: validEv, total: satPart, rate: pct(validEv, satPart) },
    B2_noEvidenceSatPart: { count: noEv, rate: pct(noEv, N ? satPart : 0) },
    B3_downgraded: downgraded,
    B4_mustUnknown: { keywords: kwRows.length, foundInItems: kwFound.length, identifiedUnknown: kwHit.length, rate: pct(kwHit.length, kwFound.length), detail: kwRows },
    llm: LLM_MODE ? {
      schemaFirstPassRate: pct(counters.firstTryOk, counters.calls),
      avgAttempts: counters.calls ? +(counters.attempts / counters.calls).toFixed(2) : null,
      failed: counters.failed,
      medianLatencyMs: median(counters.latencies),
      retries: counters.attempts - counters.calls,
    } : null,
  };

  const report = {
    generatedAt: new Date().toISOString(),
    mode: agg.mode, model: agg.model,
    expectedAnnotator: expected.annotator, rubric: expected.rubric,
    aggregate: agg,
    cases,
    failedCases: counters.failedCases,
  };
  const outFile = path.join(HERE, `report_${TODAY}_${LLM_MODE ? 'llm' : 'rules'}.json`);
  fs.writeFileSync(outFile, JSON.stringify(report, null, 1));

  console.log('\n=== 摘要 ===');
  console.log(`模式：${agg.mode}${agg.model ? `（${agg.model}）` : ''} ｜ 组数：${N}/${cases.length}`);
  console.log(`B5 建议一致率：${agree}/${N} = ${agg.verdictAgreement.rate}（高匹配 ${agreeByBucket['高匹配'].agree}/${agreeByBucket['高匹配'].n}，边缘 ${agreeByBucket['边缘'].agree}/${agreeByBucket['边缘'].n}，明显不匹配 ${agreeByBucket['明显不匹配'].agree}/${agreeByBucket['明显不匹配'].n}）`);
  console.log(`B1 证据引用有效率：${validEv}/${satPart} = ${agg.B1_evidenceValidRate.rate} ｜ B2 无证据判满足：${noEv}（${agg.B2_noEvidenceSatPart.rate}）`);
  console.log(`B4 未知识别（应判 unknown 的关键词）：${kwHit.length}/${kwFound.length}（关键词总数 ${kwRows.length}，未在拆条中找到 ${kwRows.length - kwFound.length}）`);
  if (LLM_MODE) console.log(`E1 schema 首轮合法率：${agg.llm.schemaFirstPassRate} ｜ 平均尝试 ${agg.llm.avgAttempts} ｜ 失败 ${agg.llm.failed} ｜ 中位时延 ${agg.llm.medianLatencyMs}ms ｜ B3 降级 ${downgraded}`);
  console.log(`verdict 分布：${JSON.stringify(dist.verdict)} ｜ 参照分布：${JSON.stringify(dist.expected)}\n`);
  console.log('caseId'.padEnd(26), 'bucket'.padEnd(6), 'verdict'.padEnd(8), 'expected'.padEnd(9), 'agree', ' sat/unk', ' hits');
  for (const c of cases) {
    if (c.error) { console.log(c.caseId.padEnd(26), (c.bucket || '').padEnd(6), 'ERROR', c.error); continue; }
    console.log(c.caseId.padEnd(26), c.bucket.padEnd(6), String(c.verdict).padEnd(8), String(c.expectedVerdict).padEnd(9), c.agree ? '  ✓  ' : '  ✗  ', ` ${c.counts.satisfied}/${c.counts.unknown}`, ' ' + (c.hits.slice(0, 4).join('、') || '—'));
  }
  console.log(`\n报告已写入：${path.relative(process.cwd(), outFile)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
