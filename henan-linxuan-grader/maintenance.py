#!/usr/bin/env python3
"""每日维护：整理北辰资料、生成校准报告、重建手机通用单文件。"""
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STEPS = ["process_beichen_inbox.py", "calibration_engine.py", "build_mobile.py"]


def main():
    print(f"\n[{datetime.now().isoformat(timespec='seconds')}] 开始维护", flush=True)
    for step in STEPS:
        result = subprocess.run([sys.executable, str(ROOT / step)], cwd=ROOT)
        if result.returncode != 0:
            print(f"步骤失败：{step}", file=sys.stderr, flush=True)
            return result.returncode
    print(f"[{datetime.now().isoformat(timespec='seconds')}] 维护完成", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
