#!/usr/bin/env python3
"""把电脑版前端与初始题库打包为一个可独立运行、适配 iPhone/iPad 的 HTML。"""
import base64
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"
OUT = DIST / "henan-linxuan-grader-mobile.html"
SITE = DIST / "public-site" / "index.html"


def read(name):
    return (ROOT / name).read_text(encoding="utf-8")


seed = json.loads(read("data/seed.json"))
catalog_path = ROOT / "data" / "beichen_catalog.json"
seed["issues"] = json.loads(catalog_path.read_text(encoding="utf-8")).get("issues", []) if catalog_path.exists() else []
mock_pack_path = ROOT / "data" / "beichen_mock_16_25.json"
if mock_pack_path.exists():
    mock_papers = json.loads(mock_pack_path.read_text(encoding="utf-8")).get("papers", [])
    paper_by_id = {x["id"]: x for x in seed.get("papers", [])}
    for paper in mock_papers:
        paper_by_id[paper["id"]] = paper
    seed["papers"] = list(paper_by_id.values())
store_path = ROOT / "data" / "store.json"
if store_path.exists():
    try:
        store_issues = json.loads(store_path.read_text(encoding="utf-8")).get("issues", [])
        by_id = {x.get("id"): x for x in seed["issues"]}
        for issue in store_issues:
            by_id[issue.get("id")] = issue
        seed["issues"] = list(by_id.values())
    except Exception:
        pass
seed_json = json.dumps(seed, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")

runtime = r"""
(() => {
  const STORE_KEY = 'henan-linxuan-grader.generic.v1';
  let memoryStore = null;
  let storageAvailable = true;
  const clone = value => JSON.parse(JSON.stringify(value));

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const fresh = clone(window.__INITIAL_STATE__);
      if (!raw) return fresh;
      const stored = JSON.parse(raw);
      // 网页重建后会带来新的北辰资料；合并新目录但保留用户已经导入的状态。
      const issues = Array.isArray(stored.issues) ? stored.issues : [];
      const byId = Object.fromEntries(issues.map(x => [x.id, x]));
      (fresh.issues || []).forEach(incoming => {
        const old = byId[incoming.id];
        byId[incoming.id] = old?.status === 'imported' ? { ...incoming, status: 'imported', imported_at: old.imported_at, paper_ids: old.paper_ids } : incoming;
      });
      stored.issues = Object.values(byId);
      const papers = Array.isArray(stored.papers) ? stored.papers : [];
      const paperIds = new Set(papers.map(x => x.id));
      (fresh.papers || []).forEach(paper => { if (!paperIds.has(paper.id)) papers.push(paper); });
      stored.papers = papers;
      localStorage.setItem(STORE_KEY, JSON.stringify(stored));
      return stored;
    } catch (err) {
      storageAvailable = false;
      return memoryStore || clone(window.__INITIAL_STATE__);
    }
  }

  function saveStore(value) {
    memoryStore = clone(value);
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(value));
      storageAvailable = true;
    } catch (err) {
      storageAvailable = false;
      throw new Error('本机浏览器未能保存数据，请关闭无痕模式并定期导出备份');
    }
  }

  function fileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('无法读取图片：' + file.name));
      reader.readAsDataURL(file);
    });
  }

  async function imageAsJpeg(file) {
    const source = await fileAsDataUrl(file);
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Safari 无法解码这张图片，请先在相册中改为 JPG/PNG'));
      image.src = source;
    });
    const maxSide = 2600;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.9);
  }

  async function parseUpload(form) {
    const file = form.get('file');
    if (!file) throw new Error('未收到文件');
    const name = file.name || 'upload';
    const ext = (name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    if (['.txt', '.md', '.markdown', '.csv'].includes(ext)) {
      return { kind: 'text', text: await file.text(), filename: name };
    }
    if (file.type.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.heic', '.heif'].includes(ext)) {
      const needsConvert = ['image/heic', 'image/heif', 'image/bmp'].includes(file.type) || ['.heic', '.heif', '.bmp'].includes(ext);
      const dataUrl = needsConvert ? await imageAsJpeg(file) : await fileAsDataUrl(file);
      const comma = dataUrl.indexOf(','), head = dataUrl.slice(0, comma), base64 = dataUrl.slice(comma + 1);
      return { kind: 'image', mime: (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg', base64, filename: name };
    }
    if (['.doc', '.docx', '.pdf'].includes(ext)) {
      throw new Error('手机单文件版不解析 Word/PDF；请粘贴文字，或拍照后识别');
    }
    throw new Error('仅支持 TXT、Markdown、CSV 和图片');
  }

  async function callLlm(req) {
    const base = String(req.base_url || '').trim().replace(/\/$/, '');
    if (!/^https?:\/\//.test(base)) throw new Error('接口地址须以 http:// 或 https:// 开头');
    const payload = {
      model: req.model, messages: req.messages || [], temperature: Number(req.temperature ?? 0.2),
      max_tokens: Number(req.max_tokens ?? 4000), stream: false
    };
    let response;
    try {
      response = await fetch(base + '/chat/completions', {
        method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', ...(req.api_key ? { Authorization: 'Bearer ' + req.api_key } : {}) },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      throw new Error('浏览器无法连接模型接口，请检查网络、接口地址及服务商的浏览器跨域支持');
    }
    const raw = await response.text();
    let data = {};
    try { data = JSON.parse(raw); } catch (err) {}
    if (!response.ok) throw new Error((data.error && (data.error.message || data.error)) || ('模型接口返回 ' + response.status));
    return { ok: true, data };
  }

  window.__standaloneApi = async function(path, opts = {}) {
    if (path === '/api/state') {
      if (!opts.method || opts.method === 'GET') return loadStore();
      saveStore(JSON.parse(opts.body));
      return { ok: true };
    }
    if (path === '/api/llm') return callLlm(JSON.parse(opts.body));
    if (path === '/api/parse') return parseUpload(opts.body);
    throw new Error('单文件版不支持该操作');
  };

  window.addEventListener('load', () => setTimeout(() => {
    if (document.getElementById('mobileStandaloneNotice')) return;
    const notice = document.createElement('div');
    notice.id = 'mobileStandaloneNotice';
    notice.className = 'standalone-notice';
    const state = loadStore();
    const active = (state.settings?.llm_profiles || []).find(p => p.id === state.settings?.active_llm);
    notice.innerHTML = `<b>通用单文件版</b><span>${active?.api_key ? '数据只保存在当前设备；更换设备前请导出备份。' : '首次使用请到“模型配置”填写你自己的 API Key；文件本身不包含任何人的密钥。'}</span>` + (storageAvailable ? '' : '<em>当前浏览器无法持久保存，请勿使用无痕模式。</em>');
    const button = document.createElement('button');
    button.className = 'btn sm'; button.textContent = active?.api_key ? '知道了' : '去配置';
    button.onclick = () => {
      notice.remove();
      if (!active?.api_key) { document.querySelector('[data-tab="models"]')?.click(); document.getElementById('tab-models')?.scrollIntoView(); }
    };
    notice.appendChild(button); document.body.prepend(notice);
  }, 500));
})();
"""

mobile_css = r"""
body{-webkit-tap-highlight-color:transparent}
.standalone-notice{
  width:min(calc(100% - 24px),880px);margin:10px auto 0;padding:9px 12px;z-index:120;
  display:flex;align-items:center;gap:10px;flex-wrap:wrap;
  border:1px solid var(--glass-edge);border-radius:18px;color:var(--text);
  background:var(--glass-bg);box-shadow:var(--shadow-soft);font-size:13px;
  -webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);
}
.standalone-notice span{flex:1;min-width:210px;color:var(--muted)}
.standalone-notice em{color:var(--warning);font-style:normal;font-weight:600}
@media(prefers-reduced-transparency:reduce){.standalone-notice{background:var(--surface-raised);-webkit-backdrop-filter:none;backdrop-filter:none}}
"""

html = read("index.html")
def inline_asset(path, mime):
    return f"data:{mime};base64," + base64.b64encode((ROOT / path).read_bytes()).decode("ascii")

html = html.replace('href="assets/app-icon.svg"', f'href="{inline_asset("assets/app-icon.svg", "image/svg+xml")}"')
html = html.replace('href="assets/favicon-32.png"', f'href="{inline_asset("assets/favicon-32.png", "image/png")}"')
html = html.replace('href="assets/apple-touch-icon.png"', f'href="{inline_asset("assets/apple-touch-icon.png", "image/png")}"')
manifest = json.loads((ROOT / "assets" / "manifest.webmanifest").read_text(encoding="utf-8"))
for icon in manifest["icons"]:
    icon["src"] = inline_asset("assets/" + icon["src"], icon["type"])
manifest_uri = "data:application/manifest+json;base64," + base64.b64encode(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode()).decode()
html = html.replace('href="assets/manifest.webmanifest"', f'href="{manifest_uri}"')
html = html.replace('src="assets/app-icon.svg"', f'src="{inline_asset("assets/app-icon.svg", "image/svg+xml")}"')
html = html.replace('<title>河南遴选批改台 · 北辰口径</title>', '''<title>河南遴选批改台 · 通用单文件版</title>
<meta name="theme-color" content="#f4f5f8" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#090a0d" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="apple-mobile-web-app-title" content="河南遴选">
<meta name="format-detection" content="telephone=no">''')
html = html.replace('<link rel="stylesheet" href="/styles.css">', '<style>\n' + read("styles.css") + mobile_css + '\n</style>')
html = html.replace('<script src="/app.js"></script>', '<script>window.__STANDALONE__=true;window.__INITIAL_STATE__=' + seed_json + ';</script>\n<script>' + runtime + '</script>\n<script>\n' + read("app.js") + '\n</script>')

DIST.mkdir(exist_ok=True)
OUT.write_text(html, encoding="utf-8")
SITE.parent.mkdir(parents=True, exist_ok=True)
SITE.write_text(html, encoding="utf-8")
print(f"已生成 {OUT} ({OUT.stat().st_size / 1024:.1f} KB)")
