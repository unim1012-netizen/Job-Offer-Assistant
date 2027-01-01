#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
岗位抓取桥接：把本机已安装的 BOSS 直聘采集工具接到「求职助手」本地版。

它本身不做抓取，只负责三件事：
1. 按用户求职意向（关键词 / 城市 / 页数 / 是否抓 JD 详情）启动本机采集脚本；
2. 把采集结果整理成网页使用的岗位结构，并脱敏（去联系方式、去链接追踪参数）；
3. 给网页提供任务进度查询。

采集工具不随公开 Demo 发布，默认从项目根目录的
「11_岗位抓取服务/Boss-zhipin-scraper」查找，也可以用环境变量 JOA_SCRAPER_DIR 指定。
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEMO_ROOT = HERE.parent
PROJECT_ROOT = DEMO_ROOT.parent

LIVE_SOURCE = 'live_boss_crawl'
CDP_PORT = 9222
MAX_KEYWORDS = 4
MAX_PAGES = 5


def _scraper_candidates():
    env = os.environ.get('JOA_SCRAPER_DIR')
    out = []
    if env:
        out.append(Path(env).expanduser())
    out.extend([
        PROJECT_ROOT / '11_岗位抓取服务' / 'Boss-zhipin-scraper',
        Path.home() / 'Documents' / 'Job-Offer-Assistant-产品项目' / '11_岗位抓取服务' / 'Boss-zhipin-scraper',
        Path.home() / 'DoubaoWork' / 'chats' / '2026-12-18' / 'new-chat-5' / 'boss-zhipin-scraper' / 'Boss-zhipin-scraper',
    ])
    return out


def find_scraper_dir():
    for p in _scraper_candidates():
        if (p / 'scripts' / 'boss_cdp_raw.py').is_file():
            return p
    return None


def _python_candidates(scraper_dir):
    out = []
    if scraper_dir:
        for base in (scraper_dir.parent, scraper_dir):
            for name in ('.venv/bin/python', '.venv/bin/python3', 'venv/bin/python'):
                p = base / name
                if p.is_file():
                    out.append(str(p))
    if os.environ.get('JOA_PYTHON'):
        out.append(os.environ['JOA_PYTHON'])
    out.append(sys.executable)
    for name in ('python3.12', 'python3', 'python'):
        p = shutil.which(name)
        if p:
            out.append(p)
    seen = set()
    return [p for p in out if p and not (p in seen or seen.add(p))]


def find_python(scraper_dir):
    """找一个装了 requests 与 websocket-client 的解释器。"""
    for py in _python_candidates(scraper_dir):
        try:
            r = subprocess.run([py, '-c', 'import requests, websocket'], capture_output=True, timeout=6)
            if r.returncode == 0:
                return py
        except Exception:
            continue
    return None


def cdp_alive(port=CDP_PORT):
    try:
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/json/version', timeout=1.5) as resp:
            return resp.status == 200
    except Exception:
        return False


def _read_json(path):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return None


def _tail(text, n=1200):
    text = (text or '').strip()
    return text[-n:]


def _friendly_error(log_text):
    t = (log_text or '').lower()
    if any(k in log_text for k in ('请先登录', '未登录', '登录后', '登录状态', 'login')):
        return '专用浏览器还没有登录 BOSS 直聘。点「打开专用浏览器登录」，登录后再回来抓取。'
    if any(k in t for k in ('cdp', 'chrome', '9222', '连接')) and any(k in t for k in ('失败', '未启动', '无法', 'refused', 'timeout')):
        return '专用浏览器还没启动或连接不上。点「打开专用浏览器登录」，等浏览器打开后再回来抓取。'
    if 'requires' in t or 'modulenotfound' in t:
        return '本机抓取环境缺少依赖，请确认项目里的「11_岗位抓取服务/.venv」还在。'
    return '抓取没有完成。可以关闭「抓取 JD 详情」用快速模式重试，或稍后再试。'


# ---------- 岗位整理与脱敏 ----------

PII = [
    (re.compile(r'[\w.+-]+@[\w-]+(?:\.[\w-]+)+'), '[联系方式已移除]'),
    (re.compile(r'(?<!\d)1[3-9]\d{9}(?!\d)'), '[联系方式已移除]'),
    (re.compile(r'(?:微信|WeChat|wechat|vx|VX|wx|WX|v信)\s*[:：]?\s*[A-Za-z0-9_\-]{4,30}'), '[联系方式已移除]'),
    (re.compile(r'(?:电话|手机)\s*[:：]?\s*\d[\d\-\s]{5,}'), '[联系方式已移除]'),
    (re.compile(r'(?:简历|CV)\s*(?:请)?(?:发送|投递|发)(?:至|到)?\s*[:：]?\s*\[联系方式已移除\]'), '简历请通过平台投递'),
]


def desensitize(text):
    if not text:
        return text
    for pat, rep in PII:
        text = pat.sub(rep, text)
    return text


def parse_salary(s):
    if not s:
        return (None, None, None)
    s = str(s)
    m = re.search(r'(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*元\s*/\s*天', s)
    if m:
        return (int(float(m.group(1))), None, True)
    m = re.search(r'(\d+(?:\.\d+)?)\s*元\s*/\s*天', s)
    if m:
        return (int(float(m.group(1))), None, True)
    m = re.search(r'(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*K', s, re.I)
    if m:
        return (None, float(m.group(1)), False)
    m = re.search(r'(\d+(?:\.\d+)?)\s*K', s, re.I)
    if m:
        return (None, float(m.group(1)), False)
    return (None, None, None)


def guess_direction(title):
    t = title or ''
    if re.search(r'产品|PM|项目', t):
        return '产品'
    if re.search(r'运营|市场|增长|商务|内容', t):
        return '运营'
    if re.search(r'销售|顾问|客户|招商', t):
        return '销售'
    if re.search(r'算法|开发|工程师|研发|数据|前端|后端|测试|架构|全栈', t):
        return '研发'
    return '其他'


def _clean_location(job, meta):
    loc = (job.get('location') or meta.get('location') or '').strip('· ')
    parts = [p for p in re.split(r'[·]', loc) if p]
    return (parts[0] if parts else None, parts[1] if len(parts) > 1 else None)


def normalize_jobs(raw_list, details, *, min_daily=0, exclude_keywords=None, keyword=None):
    """把一次抓取的列表与详情整理成网页岗位结构。"""
    details_by_id = {}
    for d in details or []:
        if isinstance(d, dict) and d.get('job_id'):
            details_by_id.setdefault(d['job_id'], d)
    excludes = [x.strip().lower() for x in (exclude_keywords or []) if x and x.strip()]
    now = datetime.now().isoformat(timespec='seconds')
    out = []
    for raw in raw_list or []:
        if not isinstance(raw, dict):
            continue
        jid = raw.get('job_id') or raw.get('encrypt_job_id')
        if not jid:
            continue
        d = details_by_id.get(jid, {})
        title = (raw.get('title') or d.get('title') or '').strip()
        company = (d.get('company') or raw.get('boss_name') or '').strip() or None
        salary = d.get('salary') or raw.get('salary') or None
        daily, monthly, is_intern = parse_salary(salary)
        if is_intern is None:
            is_intern = bool(re.search(r'(实习|intern)', title, re.I)) or None
        if is_intern is True and daily is not None and min_daily and daily < min_daily:
            continue
        if excludes and any(x in f'{title} {company or ""}'.lower() for x in excludes):
            continue
        city, district = _clean_location(raw, d)
        jd = desensitize((d.get('jd') or '').strip())
        if jd:
            summary = re.sub(r'\s+', ' ', jd)[:90]
        else:
            summary = '这次使用快速模式，只抓了岗位列表，没有抓取 JD 详情。打开岗位后可以补填 JD，或重新勾选「抓取 JD 详情」再抓一次。'
        link = d.get('job_link') or d.get('link') or raw.get('job_link') or None
        if link:
            link = str(link).split('?')[0]
        tags = raw.get('tags') or d.get('tags_list') or raw.get('job_labels') or None
        out.append({
            'id': jid,
            'jobId': jid,
            'title': title,
            'company': company,
            'salaryDesc': salary,
            'dailyMin': daily,
            'monthlyMinK': monthly,
            'city': city,
            'district': district,
            'expEdu': tags,
            'companySize': raw.get('company_scale') or None,
            'industry': raw.get('company_industry') or None,
            'bossActive': d.get('boss_active_status') or raw.get('boss_active_status') or None,
            'isIntern': is_intern,
            'link': link,
            'jdSummary': summary,
            'jdText': jd,
            'jdTruncated': False,
            'source': LIVE_SOURCE,
            'capturedAt': now,
            'crawlKeyword': keyword,
            'direction': guess_direction(title),
            'matchScoreRaw': None,
        })
    out.sort(key=lambda j: (j['direction'] != '产品', j['isIntern'] is not True, -(j['dailyMin'] or 0), -(j['monthlyMinK'] or 0), j['title']))
    return out


# ---------- 后台任务 ----------

_TASKS = {}
_LOCK = threading.Lock()
_MAX_TASKS = 20


def _update(task_id, **patch):
    with _LOCK:
        t = _TASKS.get(task_id)
        if t:
            t.update(patch)
            t['updatedAt'] = time.time()


def get_task(task_id):
    with _LOCK:
        t = _TASKS.get(task_id)
        return dict(t) if t else None


def _run_crawl(task_id, params):
    scraper = find_scraper_dir()
    py = find_python(scraper) if scraper else None
    tmp = Path(tempfile.mkdtemp(prefix='joa_crawl_'))
    all_jobs = {}
    errors = []
    try:
        if not scraper:
            raise RuntimeError('没有找到本机抓取工具目录「11_岗位抓取服务/Boss-zhipin-scraper」。')
        if not py:
            raise RuntimeError('本机 Python 环境缺少 requests / websocket-client 依赖。')
        script = scraper / 'scripts' / 'boss_cdp_raw.py'
        keywords = params['keywords']
        for idx, kw in enumerate(keywords, 1):
            _update(task_id, stage='crawling', message=f'正在抓取第 {idx}/{len(keywords)} 个关键词「{kw}」…', keyword=kw)
            safe = re.sub(r'[^A-Za-z0-9\u4e00-\u9fff]+', '_', kw)[:24] or f'kw{idx}'
            list_out = tmp / f'list_{idx}_{safe}.json'
            detail_out = tmp / f'detail_{idx}_{safe}.json'
            cmd = [
                py, str(script),
                '--keyword', kw, '--city', params['city'], '--pages', str(params['pages']),
                '--format', 'json', '--output', str(list_out),
                '--allow-dom-fallback',
            ]
            if params['detail']:
                cmd += ['--detail', '--detail-output', str(detail_out)]
            else:
                cmd += ['--no-detail']
            log_path = tmp / f'log_{idx}.txt'
            started = time.time()
            with open(log_path, 'w', encoding='utf-8') as logf:
                proc = subprocess.Popen(cmd, cwd=str(scraper), stdout=logf, stderr=subprocess.STDOUT, text=True)
                try:
                    code = proc.wait(timeout=params.get('timeout', 900))
                except subprocess.TimeoutExpired:
                    proc.kill()
                    logf.flush()
                    errors.append(f'「{kw}」抓取超过 {params.get("timeout", 900) // 60} 分钟，已停止')
                    continue
            log_text = log_path.read_text(encoding='utf-8', errors='replace') if log_path.exists() else ''
            if code != 0:
                errors.append(_friendly_error(log_text))
                continue
            raw = _read_json(list_out) or {}
            details = _read_json(detail_out) or []
            jobs = normalize_jobs(
                raw.get('jobs') or [], details,
                min_daily=params.get('minDaily') or 0,
                exclude_keywords=params.get('excludeKeywords') or [],
                keyword=kw,
            )
            for j in jobs:
                all_jobs.setdefault(j['jobId'], j)
            _update(task_id, message=f'已完成「{kw}」：抓到 {len(jobs)} 条（用时 {int(time.time() - started)} 秒）')
        if not all_jobs:
            msg = errors[0] if errors else '这次没有抓到岗位。可以换一个关键词或城市，或关闭「抓取 JD 详情」再试。'
            _update(task_id, state='error', stage='error', message=msg)
            return
        jobs = sorted(all_jobs.values(), key=lambda j: (j['capturedAt'], j['title']))
        _update(task_id, state='done', stage='done', message=f'抓取完成：共 {len(jobs)} 个岗位，已按你的求职意向整理好。' + (f'（部分关键词未成功：{errors[0]}）' if errors else ''), jobs=jobs, partialErrors=errors)
    except Exception as e:
        _update(task_id, state='error', stage='error', message=str(e) or '抓取失败')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def start_crawl(payload):
    keywords = payload.get('keywords') or []
    if isinstance(keywords, str):
        keywords = re.split(r'[,，、\n]+', keywords)
    keywords = [str(k).strip() for k in keywords if str(k).strip()][:MAX_KEYWORDS]
    if not keywords:
        raise ValueError('还没有求职意向关键词。请先到「方向与目标」设置求职意向。')
    city = str(payload.get('city') or '').strip()[:20]
    if not city:
        raise ValueError('还没有期望城市。请先在「方向与目标」或「我的档案」里填一个城市。')
    try:
        pages = int(payload.get('pages') or 1)
    except Exception:
        pages = 1
    pages = max(1, min(MAX_PAGES, pages))
    try:
        min_daily = int(payload.get('minDaily') or 0)
    except Exception:
        min_daily = 0
    min_daily = max(0, min(5000, min_daily))
    detail = bool(payload.get('detail', True))
    exclude = payload.get('excludeKeywords') or []
    if isinstance(exclude, str):
        exclude = re.split(r'[,，、\n]+', exclude)
    exclude = [str(x).strip() for x in exclude if str(x).strip()][:12]
    params = {'keywords': keywords, 'city': city, 'pages': pages, 'detail': detail,
              'minDaily': min_daily, 'excludeKeywords': exclude,
              'timeout': int(payload.get('timeout') or (900 if detail else 300))}
    task_id = 'crawl_' + datetime.now().strftime('%Y%m%d_%H%M%S') + '_' + uuid.uuid4().hex[:6]
    task = {
        'id': task_id, 'state': 'running', 'stage': 'queued', 'message': '正在准备抓取…',
        'params': {k: params[k] for k in ('keywords', 'city', 'pages', 'detail', 'minDaily', 'excludeKeywords')},
        'jobs': [], 'partialErrors': [], 'createdAt': time.time(), 'updatedAt': time.time(),
    }
    with _LOCK:
        _TASKS[task_id] = task
        if len(_TASKS) > _MAX_TASKS:
            for k in sorted(_TASKS, key=lambda x: _TASKS[x]['createdAt'])[:-_MAX_TASKS]:
                _TASKS.pop(k, None)
    threading.Thread(target=_run_crawl, args=(task_id, params), daemon=True).start()
    return task_id


def prepare_chrome():
    """打开专用浏览器（不等待登录，立刻返回）。"""
    scraper = find_scraper_dir()
    py = find_python(scraper) if scraper else None
    if not scraper:
        raise RuntimeError('没有找到本机抓取工具目录「11_岗位抓取服务/Boss-zhipin-scraper」。')
    if not py:
        raise RuntimeError('本机 Python 环境缺少 requests / websocket-client 依赖。')
    log_path = Path(tempfile.gettempdir()) / 'joa_crawler_chrome.log'
    logf = open(log_path, 'w', encoding='utf-8')
    subprocess.Popen([py, str(scraper / 'scripts' / 'boss_cdp_raw.py'), '--setup-chrome', '--no-wait-login'],
                     cwd=str(scraper), stdout=logf, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL)
    time.sleep(1.0)
    return {'ok': True, 'message': '专用浏览器已开始启动。请在弹出的窗口里登录 BOSS 直聘，登录完成后回到这里点「按意向抓取岗位」。'}


def status():
    scraper = find_scraper_dir()
    py = find_python(scraper) if scraper else None
    return {
        'ok': True,
        'available': bool(scraper and py),
        'scraperFound': bool(scraper),
        'pythonReady': bool(py),
        'cdpReady': cdp_alive(),
        'message': '本机抓取服务已就绪' if (scraper and py) else '还没有找到本机抓取工具或运行环境。',
    }


# ---------- HTTP 适配（由 tools/serve.py 调用） ----------

def handle_api(method, path, body=None):
    """返回 (status_code, payload_dict)。"""
    try:
        query = ''
        if '?' in path:
            path, query = path.split('?', 1)
        if method == 'GET' and path == '/api/crawler/status':
            return 200, status()
        if method == 'GET' and path == '/api/crawler/task':
            tid = ''
            for part in query.split('&'):
                if part.startswith('id='):
                    from urllib.parse import unquote
                    tid = unquote(part[3:])
            t = get_task(tid)
            if not t:
                return 404, {'ok': False, 'message': '找不到这个抓取任务。'}
            return 200, {'ok': True, **t}
        if method == 'POST' and path == '/api/crawler/crawl':
            data = body if isinstance(body, dict) else json.loads(body or '{}')
            tid = start_crawl(data)
            return 200, {'ok': True, 'id': tid}
        if method == 'POST' and path == '/api/crawler/open-login':
            return 200, prepare_chrome()
        return 404, {'ok': False, 'message': 'not found'}
    except ValueError as e:
        return 400, {'ok': False, 'message': str(e)}
    except Exception as e:
        return 500, {'ok': False, 'message': str(e) or '本机抓取服务出错'}


if __name__ == '__main__':
    print(json.dumps(status(), ensure_ascii=False, indent=2))
