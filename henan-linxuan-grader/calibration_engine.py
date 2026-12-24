#!/usr/bin/env python3
"""依据北辰真实得分生成可审计的校准报告；不自动改写评分标尺。"""
import json
import os
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STORE = ROOT / "data" / "store.json"
OUT = ROOT / "data" / "calibration"


def rounded(x):
    return round(float(x), 1)


def main():
    if not STORE.exists():
        print("尚未生成 data/store.json，跳过校准")
        return 0
    store = json.loads(STORE.read_text(encoding="utf-8"))
    rows = []
    for r in store.get("records", []):
        if r.get("beichen_score") in (None, "") or not float(r.get("max_total") or 0):
            continue
        residual = float(r.get("total") or 0) - float(r["beichen_score"])
        rows.append((r, residual * 100 / float(r["max_total"])))

    error_counts = {}
    for record, _ in rows:
        for detail in record.get("details", []):
            for point in detail.get("points", []):
                kind = point.get("error_type")
                if kind:
                    error_counts[kind] = error_counts.get(kind, 0) + 1
    top_errors = [name for name, _ in sorted(error_counts.items(), key=lambda x: (-x[1], x[0]))[:5]]

    if rows:
        bias = rounded(sum(x for _, x in rows) / len(rows))
        mae = rounded(sum(abs(x) for _, x in rows) / len(rows))
    else:
        bias = mae = 0.0

    recommendations = []
    if len(rows) < 3:
        recommendations.append(f"当前只有 {len(rows)} 份带北辰真实分的样本；继续积累，样本不足 3 份时不改采分点。")
    else:
        if bias > 2:
            recommendations.append(f"AI 整体偏高 {abs(bias)} 分/百分制，下一轮优先收紧空泛表达和部分命中给分。")
        elif bias < -2:
            recommendations.append(f"AI 整体偏低 {abs(bias)} 分/百分制，检查是否漏判语义命中的答案或重复扣分。")
        if mae > 4:
            recommendations.append("平均绝对偏差超过 4 分，先逐卷逐题核对材料和采分点，暂不做统一调分。")
        elif mae <= 3 and abs(bias) <= 2:
            recommendations.append("误差处于稳定区间，保留当前标尺并继续用相同流程积累样本。")
        if top_errors:
            recommendations.append(f"优先复核高频错因“{top_errors[0]}”的判定证据，并用历史样本回归测试。")

    report = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "sample_count": len(rows),
        "bias_per_100": bias,
        "mae_per_100": mae,
        "within_2_count": sum(abs(x) <= 2 for _, x in rows),
        "within_3_count": sum(abs(x) <= 3 for _, x in rows),
        "top_errors": top_errors,
        "recommendations": recommendations,
        "applied_to_rubric": False,
        "samples": [
            {"record_id": r.get("id"), "date": r.get("date"), "ai_score": r.get("total"),
             "beichen_score": r.get("beichen_score"), "normalized_residual": rounded(x)}
            for r, x in rows
        ],
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "latest.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    lines = [
        "# 北辰评分校准报告", "", f"生成时间：{report['generated_at']}",
        f"样本数：{report['sample_count']}", f"AI 平均偏差：{bias:+} 分/百分制",
        f"平均绝对偏差：{mae} 分/百分制", f"误差在 3 分内：{report['within_3_count']}/{len(rows)}", "",
        "## 高频错因", "", *([f"- {x}" for x in top_errors] or ["- 暂无可归类错因"]),
        "", "## 建议（尚未自动应用）", "", *[f"- {x}" for x in recommendations], "",
    ]
    (OUT / "latest.md").write_text("\n".join(lines), encoding="utf-8")
    with (OUT / "history.jsonl").open("a", encoding="utf-8") as f:
        f.write(json.dumps(report, ensure_ascii=False) + "\n")
    if rows:
        runs = store.setdefault("calibration_runs", [])
        run = {
            "id": "cal" + datetime.now().strftime("%Y%m%d%H%M%S"),
            "date": datetime.now().strftime("%Y-%m-%d %H:%M"),
            "n": len(rows), "bias": bias, "mae": mae, "top_errors": top_errors,
            "recommendations": recommendations, "applied": False, "source": "calibration_engine.py",
        }
        if not runs or any(runs[0].get(k) != run[k] for k in ("n", "bias", "mae", "top_errors")):
            runs.insert(0, run)
            store["calibration_runs"] = runs[:30]
            tmp = STORE.with_suffix(STORE.suffix + ".tmp")
            tmp.write_text(json.dumps(store, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, STORE)
    print(f"校准报告已生成：{len(rows)} 份样本，MAE={mae}，偏差={bias:+}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
