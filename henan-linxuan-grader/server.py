#!/usr/bin/env python3
"""河南遴选批改台 · 本地零依赖服务（仅监听 127.0.0.1）"""
import base64
import io
import json
import mimetypes
import os
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from email import policy
from email.parser import BytesParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from socketserver import TCPServer

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
SEED_PATH = DATA_DIR / "seed.json"
CATALOG_PATH = DATA_DIR / "beichen_catalog.json"
STORE_PATH = DATA_DIR / "store.json"
HOST = "127.0.0.1"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
MAX_UPLOAD = 20 * 1024 * 1024


def ensure_store():
    DATA_DIR.mkdir(exist_ok=True)
    catalog_issues = []
    if CATALOG_PATH.exists():
        try:
            catalog_issues = json.loads(CATALOG_PATH.read_text(encoding="utf-8")).get("issues", [])
        except Exception:
            catalog_issues = []
    if not STORE_PATH.exists():
        seed = json.loads(SEED_PATH.read_text(encoding="utf-8"))
        store = {
            "version": 1,
            "rubric": seed["rubric"],
            "exam_plan": seed.get("exam_plan", {}),
            "papers": seed["papers"],
            "records": [],
            "drafts": {},
            "issues": catalog_issues,
            "training": {},
            "review_tasks": [],
            "calibration_runs": [],
            "settings": {
                "active_llm": "deepseek-chat",
                "active_ocr": "",
                "image_max_px": 1600,
                "llm_profiles": [
                    {
                        "id": "deepseek-chat",
                        "name": "DeepSeek V3 (deepseek-chat)",
                        "base_url": "https://api.deepseek.com/v1",
                        "model": "deepseek-chat",
                        "api_key": "",
                        "vision": False,
                        "temperature": 0.2,
                        "max_tokens": 4000
                    },
                    {
                        "id": "deepseek-reasoner",
                        "name": "DeepSeek R1 (deepseek-reasoner)",
                        "base_url": "https://api.deepseek.com/v1",
                        "model": "deepseek-reasoner",
                        "api_key": "",
                        "vision": False,
                        "temperature": 0.2,
                        "max_tokens": 6000
                    },
                    {
                        "id": "qwen-vl-max",
                        "name": "通义千问 VL（拍照识别备用）",
                        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
                        "model": "qwen-vl-max",
                        "api_key": "",
                        "vision": True,
                        "temperature": 0.0,
                        "max_tokens": 4000
                    }
                ]
            }
        }
        save_json(STORE_PATH, store)
    store = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    # 旧版本 store 升级时不覆盖用户数据，只补齐新增的顶层结构。
    changed = False
    for key in ("records", "drafts", "issues", "training", "review_tasks", "calibration_runs"):
        if key not in store:
            if key in ("records", "issues", "review_tasks", "calibration_runs"):
                store[key] = []
            else:
                store[key] = {}
            changed = True
    if not store.get("issues") and catalog_issues:
        store["issues"] = catalog_issues
        changed = True
    if "image_max_px" not in store.setdefault("settings", {}):
        store["settings"]["image_max_px"] = 1600
        changed = True
    if "exam_plan" not in store:
        store["exam_plan"] = seed.get("exam_plan", {})
        changed = True
    if changed:
        save_json(STORE_PATH, store)
    return store


def save_json(path, obj):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def parse_multipart(body, content_type):
    raw = b"Content-Type: " + content_type.encode("utf-8") + b"\r\nMIME-Version: 1.0\r\n\r\n" + body
    msg = BytesParser(policy=policy.default).parsebytes(raw)
    out = []
    for part in msg.iter_parts():
        cd = part.get("Content-Disposition", "")
        if "form-data" not in cd:
            continue
        name = part.get_param("name", header="content-disposition") or ""
        filename = part.get_filename()
        payload = part.get_payload(decode=True) or b""
        out.append((name, filename, payload, part.get_content_type()))
    return out


def parse_docx(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        xml = z.read("word/document.xml")
    root = ET.fromstring(xml)
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    lines = []
    for p in root.iter(w + "p"):
        buf = []
        for node in p.iter():
            if node.tag == w + "t":
                buf.append(node.text or "")
            elif node.tag == w + "tab":
                buf.append("\t")
            elif node.tag == w + "br":
                buf.append("\n")
        txt = "".join(buf).strip()
        if txt:
            lines.append(txt)
    return "\n".join(lines)


def parse_pdf(data):
    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as f:
        f.write(data)
        path = f.name
    try:
        r = subprocess.run(["pdftotext", "-layout", path, "-"], capture_output=True, timeout=60)
        if r.returncode != 0:
            raise RuntimeError("PDF 解析失败：" + r.stderr.decode("utf-8", errors="replace")[:200])
        text = r.stdout.decode("utf-8", errors="replace").strip()
        if not text:
            raise RuntimeError("PDF 中没有可提取的文字，可能是扫描件，请改用拍照识别")
        return text
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def parse_text(data):
    for enc in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def convert_image_for_vision(data, suffix, target=".jpg"):
    """把 HEIC/HEIF 等视觉模型未必支持的图片转换为 JPEG（macOS 自带 sips）。"""
    if not shutil_which("sips"):
        raise RuntimeError("当前电脑无法转换该图片，请先转成 JPG 或 PNG 后上传")
    src = dst = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(data)
            src = f.name
        with tempfile.NamedTemporaryFile(suffix=target, delete=False) as f:
            dst = f.name
        r = subprocess.run(["sips", "-s", "format", "jpeg", src, "--out", dst], capture_output=True, timeout=60)
        if r.returncode != 0:
            raise RuntimeError("图片格式转换失败：" + r.stderr.decode("utf-8", errors="replace")[:160])
        return Path(dst).read_bytes()
    finally:
        for path in (src, dst):
            if path:
                try:
                    os.unlink(path)
                except OSError:
                    pass


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # 不输出任何请求体或密钥信息
        sys.stderr.write("[local] " + (fmt % args) + "\n")

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path, mime):
        body = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        route = self.path.split("?")[0]
        if route in ("/", "/index.html"):
            return self.send_file(ROOT / "index.html", "text/html")
        if route == "/styles.css":
            return self.send_file(ROOT / "styles.css", "text/css")
        if route == "/app.js":
            return self.send_file(ROOT / "app.js", "application/javascript")
        if route.startswith("/assets/"):
            target = (ROOT / route.lstrip("/")).resolve()
            assets_root = (ROOT / "assets").resolve()
            if assets_root not in target.parents or not target.is_file():
                return self.send_json(404, {"error": "not found"})
            mime = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
            return self.send_file(target, mime)
        if route == "/api/health":
            return self.send_json(200, {"ok": True, "pdftotext": shutil_which("pdftotext")})
        if route == "/api/state":
            return self.send_json(200, ensure_store())
        return self.send_json(404, {"error": "not found"})
    def do_POST(self):
        route = self.path.split("?")[0]
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.send_json(400, {"error": "bad content-length"})
        if length > MAX_UPLOAD * 3:
            return self.send_json(413, {"error": "上传内容过大"})
        body = self.rfile.read(length)

        if route == "/api/state":
            try:
                obj = json.loads(body.decode("utf-8"))
                if not isinstance(obj, dict) or "papers" not in obj:
                    raise ValueError("bad format")
                save_json(STORE_PATH, obj)
                return self.send_json(200, {"ok": True})
            except Exception as e:
                return self.send_json(400, {"error": str(e)})

        if route == "/api/beichen/sync-now":
            try:
                result = subprocess.run([sys.executable, str(ROOT / "sync_beichen_now.py")], cwd=ROOT,
                                        capture_output=True, text=True, timeout=240)
                if result.returncode != 0:
                    raise RuntimeError(result.stderr[-500:] or "北辰同步脚本失败")
                lines = [x for x in result.stdout.splitlines() if x.strip()]
                payload = json.loads(lines[-1]) if lines else {"ok": True, "message": "同步完成"}
                processed = subprocess.run([sys.executable, str(ROOT / "process_beichen_inbox.py")], cwd=ROOT,
                                           capture_output=True, text=True, timeout=120)
                if processed.returncode != 0:
                    raise RuntimeError(processed.stderr[-500:] or "资料入库失败")
                return self.send_json(200, payload)
            except Exception as e:
                return self.send_json(400, {"error": str(e)})

        if route == "/api/parse":
            ct = self.headers.get("Content-Type", "")
            try:
                parts = parse_multipart(body, ct)
                if not parts:
                    raise RuntimeError("未收到文件")
                _, filename, payload, mime = parts[0]
                filename = filename or "upload.bin"
                ext = Path(filename).suffix.lower()
                if len(payload) > MAX_UPLOAD:
                    raise RuntimeError("单个文件不能超过 20MB")
                if ext == ".docx":
                    return self.send_json(200, {"kind": "text", "text": parse_docx(payload), "filename": filename})
                if ext == ".pdf":
                    return self.send_json(200, {"kind": "text", "text": parse_pdf(payload), "filename": filename})
                if ext in (".txt", ".md", ".markdown", ".csv"):
                    return self.send_json(200, {"kind": "text", "text": parse_text(payload), "filename": filename})
                if ext in (".png", ".jpg", ".jpeg", ".webp", ".bmp"):
                    m = mimetypes.guess_type(filename)[0] or "image/png"
                    if ext == ".bmp":
                        payload = convert_image_for_vision(payload, ext)
                        filename = Path(filename).with_suffix(".jpg").name
                        m = "image/jpeg"
                    return self.send_json(200, {
                        "kind": "image",
                        "mime": m,
                        "base64": base64.b64encode(payload).decode("ascii"),
                        "filename": filename
                    })
                if ext in (".heic", ".heif"):
                    payload = convert_image_for_vision(payload, ext)
                    filename = Path(filename).with_suffix(".jpg").name
                    return self.send_json(200, {
                        "kind": "image",
                        "mime": "image/jpeg",
                        "base64": base64.b64encode(payload).decode("ascii"),
                        "filename": filename
                    })
                return self.send_json(400, {"error": "仅支持 docx / pdf / txt / md / 图片（jpg/png/webp/bmp/HEIC）"})
            except Exception as e:
                return self.send_json(400, {"error": str(e)})

        if route == "/api/llm":
            try:
                req = json.loads(body.decode("utf-8"))
                base_url = str(req.get("base_url", "")).strip().rstrip("/")
                api_key = str(req.get("api_key", "")).strip()
                if not base_url.startswith(("https://", "http://")):
                    raise RuntimeError("接口地址须以 http:// 或 https:// 开头")
                payload = {
                    "model": req.get("model", ""),
                    "messages": req.get("messages", []),
                    "temperature": float(req.get("temperature", 0.2)),
                    "max_tokens": int(req.get("max_tokens", 4000)),
                    "stream": False
                }
                data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
                headers = {"Content-Type": "application/json"}
                if api_key:
                    headers["Authorization"] = "Bearer " + api_key
                upstream = urllib.request.Request(base_url + "/chat/completions", data=data, headers=headers, method="POST")
                with urllib.request.urlopen(upstream, timeout=240) as r:
                    raw = r.read(4 * 1024 * 1024)
                return self.send_json(200, {"ok": True, "data": json.loads(raw.decode("utf-8"))})
            except urllib.error.HTTPError as e:
                detail = e.read(2000).decode("utf-8", errors="replace")
                return self.send_json(e.code, {"error": f"模型接口返回 {e.code}", "detail": detail})
            except urllib.error.URLError as e:
                return self.send_json(502, {"error": "无法连接模型接口：" + str(e.reason)})
            except Exception as e:
                return self.send_json(400, {"error": str(e)})

        return self.send_json(404, {"error": "not found"})


class LocalHTTPServer(ThreadingHTTPServer):
    """本机服务不执行反向 DNS 查询，避免无外网时启动卡住。"""
    daemon_threads = True

    def server_bind(self):
        TCPServer.server_bind(self)
        self.server_name = self.server_address[0]
        self.server_port = self.server_address[1]


def shutil_which(name):
    import shutil
    return shutil.which(name) or ""


if __name__ == "__main__":
    ensure_store()
    srv = LocalHTTPServer((HOST, PORT), Handler)
    print(f"河南遴选批改台已启动：http://{HOST}:{PORT}")
    print("只监听本机 127.0.0.1，Ctrl+C 退出")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
