#!/usr/bin/env python3
"""导入已经核对过的北辰第16—25届笔试模考结构化题库。"""
import json
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PACK = ROOT / "data" / "beichen_mock_16_25.json"
STORE = ROOT / "data" / "store.json"
CATALOG = ROOT / "data" / "beichen_catalog.json"


def load(path, default):
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def save(path, obj):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def merge(items, incoming):
    positions = {x.get("id"): i for i, x in enumerate(items)}
    for item in incoming:
        if item["id"] in positions:
            items[positions[item["id"]]] = item
        else:
            positions[item["id"]] = len(items)
            items.append(item)


def main():
    pack = load(PACK, {})
    papers = pack.get("papers", [])
    if len(papers) != 10 or sum(len(x.get("questions", [])) for x in papers) != 50:
        raise SystemExit("题库包结构异常：预期10套、50题")
    catalog = load(CATALOG, {"schemaVersion": 1, "issues": []})
    merge(catalog.setdefault("issues", []), [dict({k: v for k, v in issue.items() if k != "papers"}, status="imported") for issue in pack.get("issues", [])])
    catalog["updated_at"] = pack.get("generated_at", catalog.get("updated_at", ""))
    save(CATALOG, catalog)

    store = load(STORE, {"papers": [], "issues": []})
    merge(store.setdefault("papers", []), papers)
    imported = [dict({k: v for k, v in issue.items() if k != "papers"}, status="imported") for issue in pack.get("issues", [])]
    merge(store.setdefault("issues", []), imported)
    save(STORE, store)
    print(f"已导入 {len(papers)} 套北辰模考卷，共 {sum(len(x['questions']) for x in papers)} 道题")


if __name__ == "__main__":
    main()
