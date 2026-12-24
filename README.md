# 河南遴选评分

本仓库包含一个面向河南省级遴选备考的通用批改与主动训练系统，并同时准备了两条发布路线：

1. **GitHub Pages 公共静态版**：任何网络可访问，每位使用者在本机浏览器保存数据和 API Key。
2. **多用户云端版**：账号登录、跨设备同步、共享题库分发、手动北辰资料更新和集中维护。

## 目录

- `henan-linxuan-grader/`：电脑版、手机单文件版、题库、校准、同步脚本。
- `henan-linxuan-grader/cloud/`：多用户 SQLite 服务与 Caddy/Docker 部署。
- `.github/workflows/pages.yml`：推送后自动构建并发布 GitHub Pages。
- `.github/workflows/ci.yml`：语法、构建和手机单文件检查。
- `.github/workflows/deploy-cloud.yml`：配置 SSH Secrets 后，手动触发服务器更新。

## GitHub Pages

仓库 Settings → Pages 的 Source 选择 **GitHub Actions**。推送到 `main` 后自动发布。

## 自购服务器

按 `henan-linxuan-grader/cloud/README.md` 部署 HTTPS 域名。公开 GitHub Pages 页面在“模型配置 → 云端账号与跨设备同步”中填写服务器地址即可登录和同步。

## 手动更新北辰资料

北辰模考不是每日更新，因此不设自动联网抓取。用户点击“题库与标尺 → 立即检查北辰更新”时才查询公开列表。云端用户触发共享题库更新，本地电脑用户触发本机待确认队列更新。

模型 API Key 始终由使用者在设备中填写，不提交 GitHub，也不上传到云端数据库。
