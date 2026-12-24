#!/usr/bin/env python3
"""手动检查北辰官网公开笔试模考列表，把新出现的公开评分要点PDF整理进待确认队列。"""
import io
import json
import re
import sys
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
INBOX = DATA / "beichen_inbox"
CATALOG = DATA / "beichen_catalog.json"
SOURCES = DATA / "beichen_sources" / "auto"
API = "https://wxappapi.edulxw.cn/api/v1/mock_exam_list?type=1&page=1&mock_type=written&is_signed=0"
sys.path.insert(0, str(ROOT / "vendor"))


def fetch(url, timeout=30):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 HenanLinxuanGrader/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


CN_NUM = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}


def cn_number(text):
    if text.isdigit():
        return int(text)
    if text == "十":
        return 10
    if "十" in text:
        left, right = text.split("十", 1)
        return (CN_NUM.get(left, 1) * 10) + CN_NUM.get(right, 0)
    return CN_NUM.get(text, 0)


def clean_lines(text):
    out = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line or "北辰遴选|" in line or "国内权威遴选" in line or re.match(r"第\s*\d+\s*页", line):
            continue
        out.append(line)
    return out


def join_lines(lines):
    text = ""
    for line in lines:
        if not line:
            continue
        if text and re.match(r"^[，。；：、！？）》”]", line):
            text += line
        else:
            text += ("\n" if text and line.startswith(("【", "一、", "二、", "三、", "（一）", "㈠", "1.", "2.", "3.")) else "") + line
    return text.strip()


def score_of(text, default=20):
    matches = re.findall(r"(\d{1,2})\s*分(?=[。；]|$)", text)
    return int(matches[-1]) if matches else default


def parse_pdf(pdf_bytes, meta, exam_no, target):
    from pypdf import PdfReader
    reader = PdfReader(io.BytesIO(pdf_bytes))
    lines = clean_lines("\n".join((p.extract_text() or "") for p in reader.pages))
    marks = [i for i, x in enumerate(lines) if x.startswith(("【参考解析】", "【参考作答】"))]
    starts = []
    start_re = re.compile(r"^(?:问题[:：]?\s*$|问题[:：]|\d+[.、]\s*(?:结合|假如|假设|材料|近期|省|为|《)|假如|假设|近期|结合材料|请结合|请为|请围绕)")
    prev = 0
    for mark in marks:
        found = None
        for i in range(mark - 1, prev - 1, -1):
            if start_re.search(lines[i]):
                found = i
                break
        if found is None:
            found = max(prev, mark - 3)
        starts.append(found)
        prev = mark + 1
    if not starts:
        raise ValueError("没有识别到题目区块")
    headings = [i for i, x in enumerate(lines) if re.match(r"^[一二三]、.*(?:案例分析|公文写作|大作文)", x)]
    questions = []
    for qi, (st, mark) in enumerate(zip(starts, marks), 1):
        prompt = join_lines(lines[st:mark])
        nxt = starts[qi] if qi < len(starts) else len(lines)
        end = nxt
        for k in range(mark + 1, nxt):
            if re.match(r"^材料\s*\d*[:：]?", lines[k]):
                end = k
                break
        reference = join_lines(lines[mark:end])
        section = max([h for h in headings if h < st], default=0)
        earlier = [x for x in starts[: qi - 1] if section < x < st]
        material = join_lines(lines[section + 1:st]) if not earlier else ""
        if not material and questions:
            material = questions[-1].get("material", "")
        max_score = score_of(prompt)
        qtype = "essay" if any(x in prompt for x in ("策论文", "写一篇文章", "撰写一篇文章", "文体不限")) else ("doc" if max_score >= 35 else "case")
        questions.append({
            "id": f"beichen-auto-m{exam_no}-q{qi}", "type": qtype,
            "title": f"第{exam_no}届北辰杯 · 自动整理第{qi}题", "prompt": prompt, "material": material,
            "material_source": "北辰官网公开实战模考评分要点PDF；自动识别，导入前需人工核对",
            "source_url": meta["ai_analysis"], "max_score": max_score, "reference": reference,
            "beichen_comment": "依据北辰公开参考作答和评分要点自动整理。高分作答需按问法组织结构、覆盖材料要点、写出具体可行的动作。",
            "points": [], "needs_review": True,
        })
    total = sum(q["max_score"] for q in questions)
    paper_id = f"beichen-mock-{exam_no:02d}"
    paper = {
        "id": paper_id, "title": f"第{exam_no}届北辰杯遴选笔试模考（自动同步）",
        "source": "北辰官网公开模考接口与评分要点PDF", "credibility": "待人工核对（自动同步）",
        "date": meta.get("start_time", "")[:10], "participants": int(re.sub(r"\D", "", meta.get("is_rand", "0")) or 0),
        "instructor": "", "mock_exam_id": meta.get("id"), "course_id": meta.get("course_id"), "duration_minutes": 180,
        "note": f"由手动同步按钮获取，共识别{len(questions)}题，分值合计{total}；请在确认导入前核对题目切分、材料和分值。",
        "source_url": meta["ai_analysis"], "course_url": f"https://edulxw.cn/courses_details.html?type=gk&id={meta.get('course_id')}",
        "high_scorer_evidence": "尚未取得个人排名答卷；自动同步仅根据北辰公开评分材料整理。",
        "high_scorer_analysis": "高分作答需要在审题、材料覆盖、结构、场景、格式和具体对策上同时达标；本期内容需经人工复核后补充更精确的逐题分析。",
        "questions": questions,
    }
    issue = {
        "id": f"beichen-mock-{exam_no:02d}-{meta.get('start_time','')[:4]}", "title": f"第{exam_no}届北辰杯遴选笔试模考",
        "published_at": meta.get("start_time", "")[:10], "issue_label": f"自动同步·第{exam_no}届北辰杯",
        "source_urls": [meta["ai_analysis"], f"https://edulxw.cn/courses_details.html?type=gk&id={meta.get('course_id')}"],
        "paper_url": meta["ai_analysis"], "answer_url": meta["ai_analysis"], "credibility": "待人工核对（自动同步）",
        "status": "pending", "notes": paper["note"], "papers": [paper], "paper_ids": [paper_id],
    }
    target.write_text(json.dumps(issue, ensure_ascii=False, indent=2), encoding="utf-8")
    return paper


def main():
    INBOX.mkdir(parents=True, exist_ok=True)
    SOURCES.mkdir(parents=True, exist_ok=True)
    catalog = json.loads(CATALOG.read_text(encoding="utf-8")) if CATALOG.exists() else {"issues": []}
    known_mock_ids = {str(x.get("mock_exam_id")) for x in catalog.get("issues", []) if x.get("mock_exam_id")}
    known_ids = {x.get("id") for x in catalog.get("issues", [])}
    known_numbers = []
    for x in catalog.get("issues", []):
        m = re.search(r"beichen-mock-(\d+)", str(x.get("id", "")))
        if m:
            known_numbers.append(int(m.group(1)))
        m = re.search(r"第([一二三四五六七八九十\d]+)届", str(x.get("title", "")))
        if m and cn_number(m.group(1)):
            known_numbers.append(cn_number(m.group(1)))
    max_known = max(known_numbers, default=0)
    payload = json.loads(fetch(API).decode("utf-8"))
    items = payload.get("data", {}).get("data", [])
    added = []
    for item in items[:30]:
        url = item.get("ai_analysis")
        name = item.get("name", "")
        if not url or str(item.get("id")) in known_mock_ids:
            continue
        m = re.search(r"第([一二三四五六七八九十\d]+)届", name)
        if not m:
            continue
        exam_no = cn_number(m.group(1))
        if exam_no <= max_known:
            continue
        issue_id = f"beichen-mock-{exam_no:02d}-{item.get('start_time','')[:4]}"
        if issue_id in known_ids:
            continue
        try:
            pdf = fetch(url, timeout=60)
            pdf_path = SOURCES / f"beichen-mock-{exam_no}.pdf"
            pdf_path.write_bytes(pdf)
            target = INBOX / f"{issue_id}.json"
            paper = parse_pdf(pdf, item, exam_no, target)
            added.append({"exam": exam_no, "title": paper["title"], "questions": len(paper["questions"])})
        except Exception as exc:
            # 公开解析无法稳定切分时仍保留待补充资料，不伪造题目。
            issue = {
                "id": issue_id, "title": name, "published_at": item.get("start_time", "")[:10],
                "issue_label": f"自动发现·第{exam_no}届北辰杯", "source_urls": [url], "paper_url": url,
                "answer_url": url, "credibility": "待人工核对", "status": "pending",
                "notes": f"自动识别未完成：{exc}。原始公开PDF已保留，需人工整理。", "papers": [], "paper_ids": [],
            }
            (INBOX / f"{issue_id}.json").write_text(json.dumps(issue, ensure_ascii=False, indent=2), encoding="utf-8")
            added.append({"exam": exam_no, "title": name, "questions": 0, "warning": str(exc)})
    result = {"checked_at": datetime.now().isoformat(timespec="seconds"), "added": added}
    (DATA / "last_beichen_sync.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    if added:
        print(json.dumps({"ok": True, "message": f"发现 {len(added)} 期新资料，已放入待确认队列", "added": added}, ensure_ascii=False))
    else:
        print(json.dumps({"ok": True, "message": "北辰官网没有发现新的公开笔试模考资料"}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
