#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从本地 BOSS 直聘采集结果生成脱敏快照数据集 snapshot_2026-12-18.json。
用法: python3 build_snapshot.py <scraper_dir> <details_dir> <out_json>
- scraper_dir: 采集仓库目录（含 results/raw_*.json）
- details_dir: JD 详情目录（如 ~/.boss-zhipin-scraper/job-result，含 boss_details_*.json）
仅个人学习/演示用途；输出不含招聘者姓名/联系方式。
"""
import json, glob, os, re, sys

def parse_salary(s):
    if not s: return (None, None, None)
    s = str(s)
    m = re.search(r'(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*元/天', s)
    if m: return (int(float(m.group(1))), None, True)
    m = re.search(r'(\d+(?:\.\d+)?)\s*元/天', s)
    if m: return (int(float(m.group(1))), None, True)
    m = re.search(r'(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*K', s, re.I)
    if m: return (None, float(m.group(1)), False)
    m = re.search(r'(\d+(?:\.\d+)?)\s*K', s, re.I)
    if m: return (None, float(m.group(1)), False)
    return (None, None, None)

PII = [
    (re.compile(r'[\w.+-]+@[\w-]+(?:\.[\w-]+)+'), '[联系方式已移除]'),
    (re.compile(r'(?<!\d)1[3-9]\d{9}(?!\d)'), '[联系方式已移除]'),
    (re.compile(r'(?:微信|WeChat|wechat|vx|VX|wx|WX|v信)\s*[:：]?\s*[A-Za-z0-9_\-]{4,30}'), '[联系方式已移除]'),
    (re.compile(r'(?:电话|手机)\s*[:：]?\s*\d[\d\-\s]{5,}'), '[联系方式已移除]'),
    (re.compile(r'(?:简历|CV)\s*(?:请)?(?:发送|投递|发)(?:至|到)?\s*[:：]?\s*\[联系方式已移除\]'), '简历请通过平台投递'),
]
def desensitize(text):
    if not text: return text
    for pat, rep in PII:
        text = pat.sub(rep, text)
    return text

def guess_direction(title):
    t = title or ''
    if re.search(r'产品|PM|项目', t): return '产品'
    if re.search(r'运营|市场|增长|商务|内容', t): return '运营'
    if re.search(r'销售|顾问|客户|招商', t): return '销售'
    if re.search(r'算法|开发|工程师|研发|数据|前端|后端|测试|架构|全栈', t): return '研发'
    return '其他'

def main():
    if len(sys.argv) < 4:
        print(__doc__); sys.exit(1)
    scraper_dir, details_dir, out_json = sys.argv[1], sys.argv[2], sys.argv[3]
    meta = {}
    for f in sorted(glob.glob(os.path.join(scraper_dir, 'results', 'raw_*.json'))):
        for j in json.load(open(f, encoding='utf-8')).get('jobs', []):
            meta.setdefault(j.get('job_id'), j)
    details = {}
    for f in sorted(glob.glob(os.path.join(details_dir, 'boss_details_*.json'))):
        for x in json.load(open(f, encoding='utf-8')):
            if x.get('jd') and x.get('job_id') and x['job_id'] not in details:
                details[x['job_id']] = x

    jobs = []
    for jid, x in details.items():
        m = meta.get(jid, {})
        loc = (m.get('location') or x.get('location') or '').strip('· ')
        parts = [p for p in loc.split('·') if p]
        city = parts[0] if parts else None
        district = parts[1] if len(parts) > 1 else None
        salary = x.get('salary') or m.get('salary') or None
        daily, monthly, is_intern = parse_salary(salary)
        if is_intern is None:
            is_intern = bool(re.search(r'(实习|intern)', (x.get('title') or ''), re.I)) or None
        tags = m.get('tags') or x.get('tags_list') or m.get('job_labels') or None
        jd = desensitize((x.get('jd') or '').strip())
        summary = re.sub(r'\s+', ' ', jd)[:90]
        link = (x.get('job_link') or x.get('link') or m.get('job_link') or None)
        if link: link = link.split('?')[0]
        jobs.append({
            'jobId': jid,
            'title': (x.get('title') or m.get('title') or '').strip(),
            'company': (x.get('company') or m.get('boss_name') or None),
            'salaryDesc': salary,
            'dailyMin': daily,
            'monthlyMinK': monthly,
            'city': city,
            'district': district,
            'expEdu': tags,
            'companySize': m.get('company_scale'),
            'industry': m.get('company_industry'),
            'bossActive': x.get('boss_active_status') or m.get('boss_active_status'),
            'isIntern': is_intern,
            'link': link,
            'jdSummary': summary,
            'jdText': jd,
            'jdTruncated': False,
            'source': 'snapshot_boss_2026-12-18',
            'capturedAt': '2026-12-18',
            'direction': guess_direction(x.get('title') or m.get('title') or ''),
            'matchScoreRaw': None,
        })
    jobs.sort(key=lambda j: (j['direction'] != '产品', j['isIntern'] is not True, -(j['dailyMin'] or 0), -(j['monthlyMinK'] or 0), j['title']))
    out = {
        'datasetId': 'snapshot_2026-12-18',
        'source': 'BOSS 直聘公开岗位信息（本地快照）',
        'capturedAt': '2026-12-18',
        'desensitized': True,
        'notes': '由本地采集脚本产出并脱敏：已移除招聘者姓名与联系方式、链接追踪参数；仅用于产品演示与学习研究，岗位可能已下线。',
        'count': len(jobs),
        'jobs': jobs,
    }
    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    json.dump(out, open(out_json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print('wrote', out_json, 'jobs', len(jobs))

if __name__ == '__main__':
    main()
