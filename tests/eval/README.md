# Agent 评测集与脚本（`tests/eval/`）

用途：对「W4 岗位匹配」做离线评测。**不需要服务器**；规则基线不需要 Key，真实模型评测使用你自己的 Key 直连模型服务商。

## 文件

| 文件 | 内容 |
| --- | --- |
| `eval_profiles.json` | 3 份**虚构**画像：p1 人文社科转 AI 产品（研一，1 段实习 + 2 段校园项目）；p2 有 1 段运营实习想做产品（本科 2028 届）；p3 技术背景转产品（计算机本科 2028 届）。每份含 profile / experiences / capabilities（含证据）/ target |
| `eval_jobs.json` | 12 条来自 `data/snapshot_2026-12-18.json` 的真实岗位快照：高匹配 4 / 边缘 4 / 明显不匹配 4，每条附入选理由 |
| `eval_expected.json` | 36 组（3×12）人工参照标注：`expected_verdict`（apply/hold/skip）、`must_unknown`（该组应判「还不知道」的关键词）、一句备注。**由助手按 rubric 起草，状态为「待项目负责人复核」**，不是唯一真值 |
| `run_eval.mjs` | 跑评测并输出 `report_{日期}_{rules|llm}.json` |
| `report_2026-12-31_rules.json` | 目前已跑的规则引擎基线报告 |

## 怎么跑

```bash
# 1) 规则引擎基线（不需要 Key，约 1 秒）
cd 08_Demo源代码
node tests/eval/run_eval.mjs

# 2) 真实模型评测（用你自己的 Key；只在本机终端里设置环境变量，不会写进任何文件）
JOA_API_KEY=sk-你的key JOA_MODEL=你的模型名 JOA_BASE_URL=https://你的服务商/v1 node tests/eval/run_eval.mjs --llm

# 可选：先跑 3 组试一下
JOA_API_KEY=... JOA_MODEL=... node tests/eval/run_eval.mjs --llm --limit=3
```

- `JOA_BASE_URL` 可省略，默认 `https://api.openai.com/v1`；任何 OpenAI 兼容的 `/chat/completions` 服务都可以。
- 脚本按 `W4 匹配` 的真实链路跑：`buildW4Match` → `chat` → `parseLooseJson`（最多 2 次尝试）→ `validateW4Match`（证据校验、无证据降级）→ `computeVerdict`。
- 输出的报告里 `cases[]` 保留每一组的 verdict、四态计数、命中能力、是否与参照一致；`--llm` 模式还会记录 attempts、时延、是否被校验器降级。

## 指标口径

| 指标 | 口径 | 目标 |
| --- | --- | --- |
| B5 建议一致率 | 规则/模型给出的三档建议 = 参照 `expected_verdict` 的组数 ÷ 36 | ≥ 80% |
| B1 证据引用有效率 | 「满足 / 部分满足」条目里，evidence 引用的 capabilityId 属于**已确认**能力且 quote 非空的比例 | 100% |
| B2 无证据判满足率 | 校验后仍为「满足 / 部分满足」但没有有效证据的条目数 | 0 |
| B3 校验器降级率 | 被校验器强制降级为「还不知道（证据不足）」的条目数 | 观察值 |
| B4 未知识别率 | `must_unknown` 关键词所在要求条目被判为「还不知道」的比例 | ≥ 80% |
| E1 schema 首轮合法率 | 第一次模型调用就返回可解析 JSON 的组数 ÷ 组数（仅 `--llm`） | ≥ 95% |
| E2 平均重试次数 / E3 中位时延 | 仅 `--llm` | 记录基线 |

## 标注 rubric（`eval_expected.json` 里也写着）

1. 岗位类型 / 地点 / 届别等硬性条件明确不符 → `skip`（如「限 28 届」而画像是 2029 届）。
2. 岗位方向与目标明显不符（研发开发岗 / 客服执行岗 / 销售）→ `skip`。
3. 核心要求（职责主项）没有任何经历证据 → `hold`。
4. 硬性技能明确没做过（如 AI Coding 原型、要求写前端页面）→ `skip`。
5. 其余 → `apply`。

> 提醒：`eval_expected.json` 是助手起草的参照，**建议你在跑真实模型评测之前先自己过一遍 36 条标注**（每条只有一句备注，10 分钟能看完），再把改动写进文件；报告会如实写明标注人与日期。
