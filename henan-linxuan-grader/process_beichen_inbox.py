#!/usr/bin/env python3
"""把 data/beichen_inbox 中的每期北辰资料整理进目录和本机待确认队列。"""
import json
import os
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
INBOX = DATA / "beichen_inbox"
CATALOG = DATA / "beichen_catalog.json"
STORE = DATA / "store.json"


def load(path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def save(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def validate(issue, path):
    if not isinstance(issue, dict):
        raise ValueError(f"{path.name} 不是 JSON 对象")
    if not str(issue.get("id", "")).strip() or not str(issue.get("title", "")).strip():
        raise ValueError(f"{path.name} 缺少 id 或 title")
    if not isinstance(issue.get("source_urls", []), list):
        raise ValueError(f"{path.name} 的 source_urls 必须是数组")
    papers = issue.get("papers", [])
    if not isinstance(papers, list):
        raise ValueError(f"{path.name} 的 papers 必须是数组")
    for paper in papers:
        if not isinstance(paper, dict) or not paper.get("id") or not isinstance(paper.get("questions"), list):
            raise ValueError(f"{path.name} 含有无法识别的套卷")
        for q in paper["questions"]:
            if not q.get("id") or not q.get("title"):
                raise ValueError(f"{path.name} 的套卷 {paper['id']} 含有缺少 id/title 的题目")
            points = q.get("points", [])
            total = sum(float(x.get("score", 0)) for x in points)
            if points and abs(total - float(q.get("max_score", 0))) > 1e-6:
                raise ValueError(f"{path.name} 的题目 {q['id']} 采分点合计不等于满分")
    issue.setdefault("status", "pending")
    issue.setdefault("credibility", "待核对")
    issue.setdefault("source_urls", [])
    issue.setdefault("paper_url", "")
    issue.setdefault("answer_url", "")
    issue.setdefault("notes", "")
    issue.setdefault("papers", papers)
    issue.setdefault("paper_ids", [p["id"] for p in papers])
    return issue


def merge_by_id(items, incoming):
    pos = {x.get("id"): i for i, x in enumerate(items)}
    for item in incoming:
        if item["id"] in pos:
            items[pos[item["id"]]] = item
        else:
            pos[item["id"]] = len(items)
            items.append(item)


def main():
    files = [p for p in sorted(INBOX.glob("*.json")) if p.name != "example.json"]
    if not files:
        print("没有待处理的北辰资料 JSON")
        return 0
    incoming, errors = [], []
    for path in files:
        try:
            incoming.append(validate(load(path, {}), path))
        except Exception as exc:
            errors.append(str(exc))
    if errors:
        for error in errors:
            print("校验失败：" + error, file=sys.stderr)
        return 1

    catalog = load(CATALOG, {"schemaVersion": 1, "issues": []})
    catalog["updated_at"] = datetime.now().isoformat(timespec="seconds")
    merge_by_id(catalog.setdefault("issues", []), [dict(x, papers=[]) for x in incoming])
    save(CATALOG, catalog)

    if STORE.exists():
        store = load(STORE, {})
        merge_by_id(store.setdefault("issues", []), incoming)
        save(STORE, store)
    print(f"已整理 {len(incoming)} 期北辰资料；带完整套卷的资料会出现在待确认资料中心")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
