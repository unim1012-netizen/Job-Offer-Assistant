---
name: job-offer-assistant
description: 求职工作台（Job Offer Assistant）的 Skill 版：在对话里完成建档、能力确认、方向与目标、岗位筛选与匹配、定制简历、投递跟进、面试准备与复盘回写。当用户要找实习/校招/社招、整理经历、判断一个岗位值不值得投、按 JD 改简历、记录投递进度或做面试复盘时使用。数据和模型 Key 都只存在用户本机（默认 ~/.job-offer-assistant/），不经过任何平台服务器。
---

# Job Offer Assistant（求职工作台 · Skill 版）

这是一个本地命令行工具 + 一套固定的求职工作流（W1–W7）。它和网页版 Job Offer Assistant 用同一套规则引擎、校验器、提示词与数据结构，档案可以在两边通过导出包（JSON）互通。

所有命令都通过 `node <本 Skill 目录>/scripts/joa.mjs <命令>` 执行；在仓库里开发时路径是 `node skill/job-offer-assistant/scripts/joa.mjs`。输出均为 JSON（`ok` 为 `true/false`），出错时 `code` 与 `error` 会说明原因。下面用 `joa` 代指这条命令。

## 开始前

1. 看当前状态：`joa status`（会告诉你下一步该做什么）。
2. 配置模型（可选，但不配就不能做抽取/推断/匹配/写简历/复盘）：
   - DeepSeek（推荐一键）：`joa config set --provider deepseek --api-key <你的 Key>`，会自动填好接口地址 `https://api.deepseek.com` 与模型名 `deepseek-flash`；想换更强的模型加 `--model deepseek-v4-pro`。DeepSeek 开放平台页面只显示 API Key，接口地址是固定值，不用去找。
   - 其它服务商：`joa config set --base-url <接口地址> --model <模型名> --api-key <你的 Key>`（接口地址一般以 `/v1` 结尾，不用写到 `/chat/completions`）。
   - 旧的 DeepSeek 模型名 `deepseek-chat` / `deepseek-reasoner` 已停用，填了会返回 404；Key 只存在本机 `config.json`（权限 600），不会写进导出包。
   - 也可以用环境变量 `JOA_BASE_URL`、`JOA_MODEL`、`JOA_API_KEY`（优先级高于配置文件）。
   - 测连通：`joa config test`。
3. 数据默认放在 `~/.job-offer-assistant/`：`data.json` 是档案，`config.json` 是模型配置，`drafts.json` 是待确认草稿，`uploads.json` 是已上传的经历文档列表（后续上传会追加，不覆盖前面的文件），`exports/` 是导出目录。可用 `JOA_HOME` 改位置。

## 工作顺序（按用户当下需要跳步即可）

1. **建档 W1**：`joa import-text <经历文档或简历 .docx/.txt/.md|-> [更多文档...] --mode experiences|resume [--reset]`（可一次传多份，也可分多次运行追加，不覆盖之前已上传的文件；不设 8000 字上限，会先把全部文档整合去重、保留全部信息点，再抽取成经历草稿；`--reset` 可清空已上传列表）
   - 输出经历草稿、技能线索；简历模式（`--mode resume`）还给出姓名/学校/专业/毕业年份/年级/意向关键词草稿。
   - **必须让用户逐条确认后再入档**：`joa draft confirm <序号>`；不要的 `joa draft discard <序号>`。
   - 简历识别出的基本信息：先向用户核对，再 `joa draft confirm-profile` 写入；技能线索可用 `joa draft add-skill-keywords` 加到偏好关键词。
   - 没有文档也可让用户口述经历，整理成文字后用 `-` 从标准输入传入。
2. **能力确认 W2**：`joa capabilities infer` 生成待确认能力卡；逐条向用户确认：`joa capabilities confirm <id> [--level 了解|能上手|熟练|能教别人]`，不认可的 `reject <id>`。用户自述的能力可以 `joa capabilities add --name <能力> --level 能上手`。
   - 只有「已确认」的能力才会进匹配；不要让未确认的草稿参与判断。
3. **方向与目标 W3**：`joa direction propose`（没配模型时加 `--rules` 按规则给假设）；用户选定后 `joa direction set <id> interested`，再 `joa target set --title <方向名> --keywords <关键词1,关键词2>`，同时可带 `--city 上海 --daily-min 250 --work-types 实习 --days-per-week 4 --duration-months 6 --exclude-keywords 销售 --remote-ok true`。用 `joa target show` 核对当前目标。
4. **岗位**：`joa jobs search --q <关键词> [--city 上海] [--daily-min 250] [--intern-only] [--sort salary] [--limit 10]`；看详情 `joa job show <jobId> [--jd]`；快照里没有的岗位让用户贴 JD 存成文件后 `joa job add --file <jd.txt> --title <岗位名> [--company --salary 300-400元/天 --city 上海 --type intern --link]`。快照数据集是 2026-12-18 的静态数据（68 条）。
5. **匹配 W4**：`joa match run <jobId>`（未配模型时可用 `--rules` 做规则初筛，它只比字面重合，不会给“建议投”）。结论分「建议投 / 暂缓 / 不建议」。
   - 用户不同意某条判断时：`joa match override <jobId> <条目序号> <满足|部分满足|缺口|还不知道> --note <用户理由>`，系统会重算结论并保留原结论。
   - 回复时逐条讲清：哪些要求满足（引用的是哪段档案证据）、哪些是缺口、哪些还不知道，以及结论的原因。
6. **简历 W5**：`joa resume generate --job <jobId>`（针对岗位）或 `--general`（通用方向）。生成后 `joa resume show <id> --raw` 取 Markdown 给用户，需要时 `joa resume list` 看历史版本。
7. **投递 W6**：`joa apply add <jobId> --status 建议投`；状态只能取 `建议投 / 暂缓 / 已投递 / 面试中 / 面试后 / 未通过 / 已放弃`：`joa apply status <appId> <状态> [--note]`。`joa apply list` 看全部进度。
8. **面试 W6/W7**：`joa interview prep <jobId> [--app <appId>]` 生成面试准备包；面试后收集用户复盘：`joa interview review <interviewId> --questions-file <复盘文件>` 或 `--questions "..." --good "..." --stuck "..." --focus "..." --result "..."`。复盘建议（补缺口 / 调整偏好 / 档案备注）**逐条让用户决定**：`joa interview apply <interviewId> <suggestionId>` 才写回档案，`ignore` 忽略。
9. **备份与迁移**：`joa export [--out 目录]` 生成 `joa_export_v1.json`（可在网页版「设置与数据 → 导入」恢复）和一份可读的 Markdown；反向用 `joa import-json <网页版导出的 json>`。`joa clear` 清空档案（保留模型配置）。

## 交互规则（很重要）

- 写档案的动作（确认经历草稿、确认能力、写入简历识别的基本信息、采纳复盘建议）都要先向用户展示内容并得到同意再执行；读取与生成草稿可以直接做。
- 讲匹配结论时以命令输出的 `verdict`、`items` 为准，不自己编分数或估算录取可能。
- 简历内容只能来自用户已确认的经历与能力；缺的量化数据不要补造，用真实定性结果。
- 用户问“这个岗位值不值得投”时，先跑 `joa match run`，再基于输出解释，而不是凭 JD 泛泛而谈。
- 如果用户已经在网页版有档案，优先让用户从网页版导出 JSON，再用 `joa import-json` 导进来继续，避免重复录入。

## 命令速查

| 场景 | 命令 |
|---|---|
| 状态 / 自检 | `joa status`、`joa help` |
| 模型配置 | `joa config set --provider deepseek --api-key <Key>`（或 `--base-url <地址> --model <名称> --api-key <Key>`）、`joa config test` |
| 基本信息和偏好 | `joa profile show`、`joa profile set --name ... --city 上海 --daily-min 250 --role-keywords ...` |
| 上传建档 | `joa import-text <文件> [更多文件...] --mode experiences [--reset]`（不设字数上限；多次运行追加文档，不覆盖前面的文件；先整合去重再解析）、`joa draft list / confirm <n> / discard <n> / confirm-profile / add-skill-keywords` |
| 能力 | `joa capabilities infer / list / confirm <id> / reject <id> / add --name ... / level <id> <级别>` |
| 方向目标 | `joa direction propose [--rules] / list / set <id> <状态>`、`joa target set ... / show` |
| 岗位 | `joa jobs search ...`、`joa job show <jobId> [--jd]`、`joa job add --file <文件> --title ...` |
| 匹配 | `joa match run <jobId> [--rules]`、`joa match show <jobId>`、`joa match override <jobId> <序号> <状态> --note ...` |
| 简历 | `joa resume generate --job <jobId>|--general`、`joa resume list`、`joa resume show <id> [--raw]` |
| 投递 | `joa apply add <jobId>`、`joa apply status <appId> <状态>`、`joa apply list`、`joa apply remove <appId>` |
| 面试 | `joa interview prep <jobId>`、`joa interview list / show <id>`、`joa interview review <id> ...`、`joa interview apply|ignore <id> <suggestionId>` |
| 数据 | `joa export [--out <目录>]`、`joa import-json <导出包.json>`、`joa clear` |

## 故障排查

- `E_NO_KEY`：还没配置模型，跑 `joa config set ...` 或设置环境变量。
- `E_AUTH` / `E_NOT_FOUND`：Key 不对、模型名或接口地址写错（返回 401/403/404）。DeepSeek 用 `--provider deepseek` 重填一次，再 `joa config test`；旧模型名 `deepseek-chat` 已停用。
- 找不到 `js/` 目录：说明 Skill 被单独拷走了。用仓库里的 `node skill/install.mjs --target <技能目录>` 重新安装（会把核心代码与快照一起装进 Skill）。
- 上传 PDF 或旧版 `.doc` 报错：先在 Word/预览里另存为 `.docx` 或 `.txt` 再上传。
