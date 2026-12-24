#!/usr/bin/env python3
"""把电脑版前端与初始题库打包为一个可独立运行、适配 iPhone/iPad 的 HTML。"""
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
html{background:#f6f7f9;-webkit-text-size-adjust:100%}
body{-webkit-tap-highlight-color:transparent;padding-bottom:env(safe-area-inset-bottom)}
input,select,textarea{font-size:16px!important}
.standalone-notice{position:sticky;top:0;z-index:120;display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 14px;background:#173d78;color:#fff;font-size:13px;box-shadow:0 3px 12px rgba(0,0,0,.15)}
.standalone-notice span{flex:1;min-width:210px;color:#e4efff}.standalone-notice em{color:#ffe39a;font-style:normal}.standalone-notice .btn{background:#fff;color:#173d78;border-color:#fff}
.toolbar label{flex:1 1 180px}.toolbar input,.toolbar select{min-width:0;width:100%}
.qreport,.table-wrap{overflow-x:auto}.qreport table{min-width:620px}
@media(max-width:720px){
  .topbar{padding:10px 14px;align-items:flex-start;gap:10px;flex-direction:column}.top-actions{width:100%;overflow-x:auto;padding-bottom:2px}
  .brand p{max-width:260px}.tabs{position:fixed;left:0;right:0;bottom:0;z-index:90;display:grid;grid-template-columns:repeat(5,1fr);gap:0;padding:4px 4px calc(4px + env(safe-area-inset-bottom));box-shadow:0 -4px 18px rgba(15,23,42,.12)}
  .tab{padding:9px 3px;text-align:center;border-bottom:0;border-radius:8px;font-size:12px}.tab.active{background:var(--accent)}
  main{margin:12px auto 0;padding:0 12px 105px}.toolbar{gap:9px}.toolbar label{width:100%;align-items:flex-start;flex-direction:column;gap:4px}.toolbar .btn{flex:1}
  .qcard{padding:14px}.qhead{gap:7px}.qprompt{padding:9px 10px}.answer{min-height:190px}.report-area{padding:13px 10px}
  .score-summary{gap:12px}.bigscore{font-size:34px}.score-summary>div:last-child{width:100%;display:grid!important;grid-template-columns:1fr 1fr}.calibration-row{align-items:stretch}.calibration-row label{width:100%;align-items:flex-start;flex-direction:column}.calibration-row input{width:100%}.j-beichen-note,#recBeichenNote{width:100%;min-width:0}
  .two-col,.dim-grid,.model-grid,.compare-grid{grid-template-columns:1fr}.rubric-box,.editor,.record-detail{padding:14px 12px}.point-row{grid-template-columns:1fr 1fr}.point-row input:nth-child(3){grid-column:1}.point-row button{grid-column:2;justify-self:start}
  .exam-plan{padding:14px}.exam-plan-main{gap:10px}.exam-facts{display:grid;gap:7px}.modal{padding:10px}.modal-box{padding:16px;max-height:88dvh}
  table:not(.qreport table){font-size:12px}th,td{padding:6px}
}
"""

html = read("index.html")
html = html.replace('<title>河南遴选批改台 · 北辰口径</title>', '''<title>河南遴选批改台 · 通用单文件版</title>
<meta name="theme-color" content="#173d78">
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
