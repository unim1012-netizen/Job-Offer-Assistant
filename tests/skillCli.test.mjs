// Skill CLI 单测：不调用模型，验证命令行工具与网页版核心共用同一套流程（node tests/skillCli.test.mjs）
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'skill', 'job-offer-assistant', 'scripts', 'joa.mjs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'joa-skill-test-'));
const HOME = path.join(TMP, 'home');

const run = (...args) => {
  const out = execFileSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, JOA_HOME: HOME, JOA_BASE_URL: '', JOA_MODEL: '', JOA_API_KEY: '' },
  });
  return JSON.parse(out);
};

try {
  const init = run('init');
  assert.equal(init.ok, true);
  assert.equal(init.stats.jobs, 68);
  assert.equal(init.modelConfigured, false);

  const search = run('jobs', 'search', '--q', 'AI', '--limit', '5');
  assert.equal(search.ok, true);
  assert.ok(search.jobs.length > 0 && search.jobs.length <= 5);
  const jobId = search.jobs[0].jobId;

  const prof = run('profile', 'set', '--name', '测试同学', '--city', '上海', '--daily-min', '250');
  assert.equal(prof.ok, true);
  assert.equal(prof.profile.name, '测试同学');
  assert.deepEqual(prof.profile.preferences.city, ['上海']);

  const cap = run('capabilities', 'add', '--name', '用户访谈', '--level', '熟练');
  assert.equal(cap.ok, true);
  assert.equal(cap.capability.status, 'confirmed');

  const target = run('target', 'set', '--title', 'AI 产品实习生', '--keywords', 'AI 产品,产品实习');
  assert.equal(target.ok, true);
  assert.equal(target.target.active, true);

  const ruleMatch = run('match', 'run', jobId, '--rules');
  assert.equal(ruleMatch.ok, true);
  assert.equal(ruleMatch.engine, 'rules-keyword');
  assert.notEqual(ruleMatch.match.verdict.verdict, 'apply');

  const app = run('apply', 'add', jobId, '--status', '建议投');
  assert.equal(app.ok, true);
  const moved = run('apply', 'status', app.application.id, '已投递', '--note', '官网投递');
  assert.equal(moved.application.status, '已投递');
  assert.equal(moved.application.history.length, 2);

  const exported = run('export', '--out', path.join(TMP, 'exports'));
  assert.equal(exported.ok, true);
  assert.ok(fs.existsSync(exported.jsonPath));
  assert.ok(fs.existsSync(exported.markdownPath));
  const bundle = JSON.parse(fs.readFileSync(exported.jsonPath, 'utf8'));
  assert.equal(bundle.app, 'job-offer-assistant');

  run('clear');
  const cleared = run('status');
  assert.equal(cleared.stats.experiences, 0);
  assert.equal(cleared.stats.applications, 0);
  assert.equal(cleared.stats.jobs, 68);

  const imported = run('import-json', exported.jsonPath);
  assert.equal(imported.ok, true);
  const after = run('status');
  assert.equal(after.stats.applications, 1);
  assert.equal(after.stats.capabilities, 1);

  // 模型配置：--provider deepseek 自动填接口地址与默认模型
  const cfg = run('config', 'set', '--provider', 'deepseek', '--api-key', 'sk-test-only');
  assert.equal(cfg.ok, true);
  assert.equal(cfg.baseUrl, 'https://api.deepseek.com');
  assert.equal(cfg.model, 'deepseek-flash');

  // 安装脚本：装到目标目录后应能独立运行（不依赖仓库里的 js/ 与 data/）
  const targetDir = path.join(TMP, 'skills');
  execFileSync(process.execPath, [path.join(ROOT, 'skill', 'install.mjs'), '--target', targetDir], { encoding: 'utf8' });
  const installedCli = path.join(targetDir, 'job-offer-assistant', 'scripts', 'joa.mjs');
  const installed = JSON.parse(execFileSync(process.execPath, [installedCli, 'init'], {
    encoding: 'utf8',
    env: { ...process.env, JOA_HOME: path.join(TMP, 'installed-home'), JOA_BASE_URL: '', JOA_MODEL: '', JOA_API_KEY: '' },
  }));
  assert.equal(installed.ok, true);
  assert.equal(installed.stats.jobs, 68);

  console.log('skillCli.test.mjs 通过：init / 岗位搜索 / 档案 / 能力 / 目标 / 规则初筛 / 投递 / 导出清空导入 / 安装脚本');
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
