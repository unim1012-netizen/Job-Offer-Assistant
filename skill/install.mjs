#!/usr/bin/env node
// 把 Skill 安装到任意支持本地 Skill 的 Agent 目录（例如 ~/.claude/skills、~/.codex/skills、~/.agents/skills）。
// 用法：node skill/install.mjs --target ~/.claude/skills
// 安装后会得到一个自包含的 job-offer-assistant 目录（带上共用的核心代码与岗位快照），不再依赖本仓库路径。

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)); // .../skill
const REPO = path.resolve(HERE, '..');
const SRC = path.join(HERE, 'job-offer-assistant');

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
function expand(p) {
  if (!p) return p;
  if (p === '~') return os.homedir();
  if (String(p).startsWith('~/')) return path.join(os.homedir(), String(p).slice(2));
  return path.resolve(String(p));
}

const rawTarget = arg('target');
if (!rawTarget || rawTarget === true) {
  console.error('用法：node skill/install.mjs --target <技能目录>   例：node skill/install.mjs --target ~/.claude/skills');
  process.exit(1);
}
const targetRoot = expand(rawTarget);
const dest = path.join(targetRoot, 'job-offer-assistant');

if (path.resolve(dest) === path.resolve(SRC)) {
  console.error('目标目录就是仓库内的 Skill 目录，无需安装。');
  process.exit(1);
}

const skip = (p) => /(^|[\\/])(\.DS_Store|__pycache__|node_modules|\.git)$/.test(p);
fs.mkdirSync(targetRoot, { recursive: true });
if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(SRC, dest, { recursive: true, filter: (p) => !skip(p) });

// 把共用的核心代码与快照一起放进 Skill，让它自包含
fs.mkdirSync(path.join(dest, 'scripts', 'js'), { recursive: true });
for (const sub of ['core', 'shared', 'llm', 'store']) {
  fs.cpSync(path.join(REPO, 'js', sub), path.join(dest, 'scripts', 'js', sub), { recursive: true, filter: (p) => !skip(p) });
}
fs.mkdirSync(path.join(dest, 'data'), { recursive: true });
fs.copyFileSync(path.join(REPO, 'data', 'snapshot_2026-12-18.json'), path.join(dest, 'data', 'snapshot_2026-12-18.json'));
try { fs.chmodSync(path.join(dest, 'scripts', 'joa.mjs'), 0o755); } catch { /* ignore */ }

console.log(JSON.stringify({
  ok: true,
  installedTo: dest,
  cli: path.join(dest, 'scripts', 'joa.mjs'),
  dataHome: process.env.JOA_HOME || path.join(os.homedir(), '.job-offer-assistant'),
  next: [
    `先自检：node ${JSON.stringify(path.join(dest, 'scripts', 'joa.mjs'))} init`,
    '配置模型：node scripts/joa.mjs config set --base-url <接口地址> --model <模型名> --api-key <你的 Key>（或用环境变量 JOA_BASE_URL / JOA_MODEL / JOA_API_KEY）',
    '重启或刷新你的 Agent，让它加载 job-offer-assistant 这个 Skill。',
  ],
}, null, 2));
