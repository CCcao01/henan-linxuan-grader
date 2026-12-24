# 北辰每周资料入库

每周资料先放入本目录，格式为一个 JSON 文件。运行：

```bash
python3 process_beichen_inbox.py
```

脚本会校验文件、合并到 `data/beichen_catalog.json`，并把可用题目加入 `data/store.json` 的待确认资料中心。仅在资料包含完整 `papers` 时自动入库；只有链接的资料保持待补充。

文件格式参见 `example.json`。不得伪造试卷、答案或得分；来源不完整时如实标记。
