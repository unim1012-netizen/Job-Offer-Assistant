// 连接本机岗位抓取服务（由「启动 Demo.command」一并提供）
// 在线静态页面无法运行 Python 抓取工具；如果本机服务没开，会返回可用性信息供页面给出启动指引。
let cachedBase = null;

async function fetchJson(url, opts = {}, timeoutMs = 4000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('返回内容不是 JSON'); }
    if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function candidateBases() {
  const local = ['127.0.0.1', 'localhost'].includes(location.hostname) && /^https?:$/.test(location.protocol);
  const out = [];
  if (local) out.push('');
  out.push('http://127.0.0.1:5174');
  if (!local) out.push('http://127.0.0.1:5175');
  return [...new Set(out)];
}

export async function getCrawlerStatus() {
  const bases = cachedBase != null ? [cachedBase] : candidateBases();
  for (const base of bases) {
    try {
      const data = await fetchJson(`${base}/api/crawler/status`, {}, 1600);
      if (data && data.ok) {
        cachedBase = base;
        return { ...data, base, connected: true };
      }
    } catch { /* 尝试下一个地址 */ }
  }
  cachedBase = null;
  return { ok: false, connected: false, available: false, cdpReady: false, message: '没有连接到本机抓取服务。' };
}

async function post(path, body = {}) {
  const base = cachedBase != null ? cachedBase : (await getCrawlerStatus()).base;
  if (base == null) throw new Error('没有连接到本机抓取服务。请先运行项目里的「启动 Demo.command」，再在本地页面使用。');
  return fetchJson(`${base}${path}`, { method: 'POST', body: JSON.stringify(body) }, 15000);
}

export async function openCrawlerLogin() {
  return post('/api/crawler/open-login');
}

export async function startCrawl(params) {
  const res = await post('/api/crawler/crawl', params);
  if (!res?.ok || !res.id) throw new Error(res?.message || '启动抓取任务失败');
  return res.id;
}

export async function getCrawlTask(id) {
  const base = cachedBase != null ? cachedBase : (await getCrawlerStatus()).base;
  if (base == null) throw new Error('本机抓取服务已断开。');
  return fetchJson(`${base}/api/crawler/task?id=${encodeURIComponent(id)}`, {}, 6000);
}
