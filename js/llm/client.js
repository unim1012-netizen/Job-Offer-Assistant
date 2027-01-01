// 用户自带 Key 的模型客户端（纯浏览器 fetch，无后端、无代理）
import { AppError } from './errors.js';

const DEFAULT_TIMEOUT = 60000;

/** 把用户填的 Base URL 归一化成 chat/completions 地址 */
export function normalizeEndpoint(baseUrl) {
  let b = String(baseUrl || '').trim().replace(/\s+/g, '');
  if (!b) return '';
  b = b.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(b)) return b;
  if (/\/v\d+(?:\.\d+)?$/i.test(b) || /\/v\d+\/beta$/i.test(b)) return `${b}/chat/completions`;
  return `${b}/chat/completions`;
}

export function hostOf(baseUrl) {
  try { return new URL(normalizeEndpoint(baseUrl)).host; } catch { return ''; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 组装请求体。
 * DeepSeek 官方接口默认开启思考模式（会先输出思维链，且 temperature 不生效、思维链也占 max_tokens），
 * 这里的任务是结构化抽取和短回复，所以对 DeepSeek 显式关闭思考模式，让返回更快更稳。
 */
export function buildChatBody(cfg, messages, { temperature = 0.2, maxTokens = 1600 } = {}) {
  const endpoint = normalizeEndpoint(cfg.baseUrl);
  const body = { model: cfg.model, messages, temperature, max_tokens: maxTokens, stream: false };
  let host = '';
  try { host = new URL(endpoint).hostname.toLowerCase(); } catch { /* 地址不合法时交给 fetch 报错 */ }
  if (host === 'api.deepseek.com' || host.endsWith('.deepseek.com')) {
    body.thinking = { type: 'disabled' };
  }
  return { endpoint, body };
}

export class LlmClient {
  constructor() { this.cfg = null; }

  configure(model) {
    const m = model || {};
    const ready = !!(m.baseUrl && m.apiKey && m.model);
    this.cfg = ready ? { baseUrl: m.baseUrl, apiKey: m.apiKey, model: m.model } : null;
    this.partial = { baseUrl: !!m.baseUrl, apiKey: !!m.apiKey, model: !!m.model };
  }

  get configured() { return !!this.cfg; }

  async chat(messages, { temperature = 0.2, maxTokens = 1600, timeoutMs = DEFAULT_TIMEOUT, allowRetry = true } = {}) {
    if (!this.cfg) throw new AppError('E_NO_KEY');
    const { endpoint, body } = buildChatBody(this.cfg, messages, { temperature, maxTokens });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${this.cfg.apiKey}` },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') throw new AppError('E_TIMEOUT');
      throw new AppError('E_NETWORK');
    }
    clearTimeout(timer);

    if (!res.ok) {
      let detail = '';
      try { const j = await res.json(); detail = j?.error?.message || j?.message || ''; } catch { /* ignore */ }
      if (res.status === 401 || res.status === 403) throw new AppError('E_AUTH', detail ? `Key 被拒绝：${detail}` : undefined);
      if (res.status === 404) throw new AppError('E_NOT_FOUND', detail ? `接口或模型不存在：${detail}` : undefined);
      if (res.status === 429) {
        if (allowRetry) { await sleep(1500); return this.chat(messages, { temperature, maxTokens, timeoutMs, allowRetry: false }); }
        throw new AppError('E_RATE_LIMIT');
      }
      if (res.status >= 500) {
        if (allowRetry) { await sleep(1000); return this.chat(messages, { temperature, maxTokens, timeoutMs, allowRetry: false }); }
        throw new AppError('E_SERVER', detail ? `模型服务商出错（${res.status}）：${detail}` : undefined);
      }
      throw new AppError('E_NETWORK', `模型服务商返回了 ${res.status}${detail ? `：${detail}` : ''}。请检查模型名、接口地址或该服务是否允许浏览器调用。`);
    }

    let data;
    try { data = await res.json(); } catch { throw new AppError('E_BAD_JSON', '模型服务商返回的不是 JSON。'); }
    const content = data?.choices?.[0]?.message?.content;
    const text = Array.isArray(content) ? content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('') : (typeof content === 'string' ? content : '');
    if (!text.trim()) throw new AppError('E_BAD_JSON', '模型返回了空内容。');
    return { text, usage: data.usage || null, model: data.model || this.cfg.model };
  }

  /** 要求模型返回 JSON：先剥围栏，再宽松截取最外层对象；失败时自动重试 1 次 */
  async chatJSON(system, user, { temperature = 0.2, maxTokens = 2000, timeoutMs = DEFAULT_TIMEOUT, retry = 1 } = {}) {
    const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
    let lastErr;
    for (let attempt = 0; attempt <= retry; attempt += 1) {
      const useMessages = attempt === 0 ? messages : [
        ...messages,
        { role: 'user', content: '上一次的输出无法被解析为 JSON。请只输出一个合法 JSON 对象，不要解释、不要 Markdown 代码块。' },
      ];
      const { text } = await this.chat(useMessages, { temperature, maxTokens, timeoutMs });
      const parsed = parseLooseJson(text);
      if (parsed.ok) return parsed.value;
      lastErr = new AppError('E_BAD_JSON');
    }
    throw lastErr || new AppError('E_BAD_JSON');
  }

  /** 设置页的「测试连接」 */
  async testConnection() {
    const { text } = await this.chat([
      { role: 'system', content: '你是连通性测试助手。' },
      { role: 'user', content: '只回复一个词：OK' },
    ], { maxTokens: 12, temperature: 0, timeoutMs: 25000, allowRetry: false });
    return /ok/i.test(text) ? text.trim() : text.trim().slice(0, 20);
  }
}

/** 剥离 ``` 代码块并截取最外层 JSON */
export function parseLooseJson(text) {
  let t = String(text || '').trim();
  t = t.replace(/^```(?:json|JSON)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const tryParse = (s) => { try { return { ok: true, value: JSON.parse(s) }; } catch { return { ok: false }; } };
  let r = tryParse(t);
  if (r.ok) return r;
  const first = t.search(/[\{\[]/);
  if (first >= 0) {
    const open = t[first]; const close = open === '{' ? '}' : ']';
    const last = t.lastIndexOf(close);
    if (last > first) { r = tryParse(t.slice(first, last + 1)); if (r.ok) return r; }
  }
  return { ok: false };
}
