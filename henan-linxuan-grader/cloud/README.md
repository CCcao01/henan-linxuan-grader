# 多用户云端部署

云端服务使用 Python 标准库、SQLite 和 Caddy，不依赖外部数据库。它负责：

- 注册、登录和 90 天会话；
- 每位用户独立的作答、草稿、成绩、训练和复盘同步；
- 共享题库分发与版本读取；
- 登录用户手动触发北辰公开资料检查；
- 模型 API Key 在服务端强制清空，不接受上传。

## 购买服务器后的部署

推荐 Ubuntu 24.04、2核2GB起步。域名 A 记录先指向服务器，安全组只开放 80、443，SSH 端口限制为自己的 IP。

```bash
sudo apt update && sudo apt install -y docker.io docker-compose-v2
git clone <仓库地址> henan-linxuan-grader
cd henan-linxuan-grader/henan-linxuan-grader/cloud
cp .env.example .env
nano .env
sudo docker compose up -d --build
```

`.env` 里的 `DOMAIN` 必须是已经解析到服务器的域名。Caddy 会自动申请 HTTPS 证书。

## 检查

```bash
curl https://你的域名/health
```

首次在网页“模型配置 → 云端账号与跨设备同步”中填写 `https://你的域名`，注册账号并同步。

## 数据备份

用户数据和题库更新保存在 Docker 卷 `cloud_data`。需要同时备份：

- `cloud_data` 中的 `cloud.sqlite3`；
- `bank_pack.json`；
- GitHub 中的源代码、初始题库和公开 PDF。

建议在服务器配置每日加密备份并复制到另一台机器或对象存储。不要把真实用户数据库和 API Key 提交到 GitHub。

## GitHub Pages 与云端配合

- GitHub Pages 托管通用静态页面；
- 通用页面在“云端账号”中填写自购服务器 HTTPS 地址；
- 共享题库由服务器 `/api/v1/bank` 分发；
- 个人成绩走 `/api/v1/state`；
- 手动点击“立即检查北辰更新”调用 `/api/v1/bank/refresh`，10 分钟内不会重复抓取。
