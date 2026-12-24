#!/usr/bin/env python3
"""河南遴选评分 · 多用户云端服务（Python 标准库 + SQLite）。"""
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from socketserver import TCPServer

PROJECT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("CLOUD_DATA_DIR", PROJECT / "cloud" / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "cloud.sqlite3"
BANK_OVERLAY = DATA_DIR / "bank_pack.json"
DEFAULT_PACK = PROJECT / "data" / "beichen_mock_16_25.json"
CATALOG = PROJECT / "data" / "beichen_catalog.json"
PAGE = PROJECT / "dist" / "public-site" / "index.html"
HOST, PORT = "0.0.0.0", int(os.environ.get("CLOUD_PORT", "8089"))
ALLOWED_ORIGINS = [x.strip() for x in os.environ.get("CLOUD_ALLOWED_ORIGINS", "*").split(",") if x.strip()]
SYNC_INTERVAL = int(os.environ.get("CLOUD_SYNC_INTERVAL", "600"))


def db():
    con = sqlite3.connect(DB_PATH, timeout=15)
    con.row_factory = sqlite3.Row
    return con


def init_db():
    with db() as con:
        con.executescript("""
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
          password_salt TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user',
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL,
          FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS user_states (
          user_id INTEGER PRIMARY KEY, state_json TEXT NOT NULL DEFAULT '{}', version INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL, FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        """)


def password_hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 240000).hex()


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def sanitize_state(state):
    if not isinstance(state, dict):
        return {}
    out = json.loads(json.dumps(state, ensure_ascii=False))
    for profile in out.get("settings", {}).get("llm_profiles", []):
        profile["api_key"] = ""
    return out


def load_default_bank():
    pack = json.loads(DEFAULT_PACK.read_text(encoding="utf-8")) if DEFAULT_PACK.exists() else {"papers": [], "issues": []}
    papers = {x["id"]: x for x in pack.get("papers", [])}
    issues = {x["id"]: dict(x) for x in pack.get("issues", [])}
    if CATALOG.exists():
        for issue in json.loads(CATALOG.read_text(encoding="utf-8")).get("issues", []):
            issues[issue["id"]] = issue
    if BANK_OVERLAY.exists():
        overlay = json.loads(BANK_OVERLAY.read_text(encoding="utf-8"))
        papers.update({x["id"]: x for x in overlay.get("papers", [])})
        issues.update({x["id"]: x for x in overlay.get("issues", [])})
    return {"papers": list(papers.values()), "issues": list(issues.values()),
            "version": int(time.time() * 1000), "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S")}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        return

    def cors(self):
        origin = self.headers.get("Origin", "")
        allow = "*" if "*" in ALLOWED_ORIGINS else (origin if origin in ALLOWED_ORIGINS else (ALLOWED_ORIGINS[0] if ALLOWED_ORIGINS else ""))
        if allow:
            self.send_header("Access-Control-Allow-Origin", allow)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization,Content-Type")

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def body_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length > 25 * 1024 * 1024:
            raise ValueError("请求内容过大")
        return json.loads(self.rfile.read(length).decode() or "{}")

    def auth(self):
        token = self.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        if not token:
            return None
        with db() as con:
            row = con.execute("""SELECT u.id,u.username,u.role,s.expires_at FROM sessions s
                JOIN users u ON u.id=s.user_id WHERE s.token_hash=?""", (token_hash(token),)).fetchone()
            if not row or row["expires_at"] <= int(time.time()):
                return None
            return dict(row)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        route = self.path.split("?")[0]
        if route in ("/", "/index.html"):
            if not PAGE.exists():
                return self.send_json(503, {"error": "静态页面尚未构建"})
            body = PAGE.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if route == "/health":
            return self.send_json(200, {"ok": True, "service": "henan-linxuan-cloud"})
        if route == "/api/v1/bank":
            return self.send_json(200, load_default_bank())
        user = self.auth()
        if not user:
            return self.send_json(401, {"error": "请先登录"})
        if route == "/api/v1/me":
            return self.send_json(200, {"user": user})
        if route == "/api/v1/state":
            with db() as con:
                row = con.execute("SELECT state_json,version,updated_at FROM user_states WHERE user_id=?", (user["id"],)).fetchone()
            if not row:
                return self.send_json(200, {"state": None, "version": 0})
            return self.send_json(200, {"state": json.loads(row["state_json"]), "version": row["version"], "updated_at": row["updated_at"]})
        return self.send_json(404, {"error": "not found"})

    def do_POST(self):
        route = self.path.split("?")[0]
        try:
            body = self.body_json()
        except Exception as exc:
            return self.send_json(400, {"error": str(exc)})
        if route in ("/api/v1/auth/register", "/api/v1/auth/login"):
            username = str(body.get("username", "")).strip()
            password = str(body.get("password", ""))
            if not re.fullmatch(r"[A-Za-z0-9_\u4e00-\u9fff]{3,32}", username) or len(password) < 8:
                return self.send_json(400, {"error": "账号需为3-32位字母、数字、下划线或中文；密码至少8位"})
            with db() as con:
                row = con.execute("SELECT * FROM users WHERE username=?", (username,)).fetchone()
                if route.endswith("register"):
                    if row:
                        return self.send_json(409, {"error": "账号已存在"})
                    salt = secrets.token_hex(16)
                    cur = con.execute("INSERT INTO users(username,password_salt,password_hash,created_at) VALUES(?,?,?,?)",
                                      (username, salt, password_hash(password, salt), int(time.time())))
                    user_id, role = cur.lastrowid, "user"
                    con.execute("INSERT INTO user_states(user_id,state_json,version,updated_at) VALUES(?, '{}', 0, ?)", (user_id, int(time.time())))
                else:
                    if not row or not hmac.compare_digest(row["password_hash"], password_hash(password, row["password_salt"])):
                        return self.send_json(401, {"error": "账号或密码错误"})
                    user_id, role = row["id"], row["role"]
                token = secrets.token_urlsafe(40)
                con.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)", (token_hash(token), user_id, int(time.time()) + 90 * 86400))
            return self.send_json(200, {"token": token, "user": {"id": user_id, "username": username, "role": role}})
        user = self.auth()
        if not user:
            return self.send_json(401, {"error": "请先登录"})
        if route == "/api/v1/auth/logout":
            token = self.headers.get("Authorization", "").removeprefix("Bearer ").strip()
            with db() as con:
                con.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash(token),))
            return self.send_json(200, {"ok": True})
        if route == "/api/v1/bank/refresh":
            with db() as con:
                row = con.execute("SELECT value FROM meta WHERE key='last_bank_refresh'").fetchone()
            now = int(time.time())
            if row and now - int(row["value"]) < SYNC_INTERVAL:
                return self.send_json(200, {"ok": True, "message": "最近已检查过，稍后再试", "rate_limited": True})
            result = subprocess.run([sys.executable, str(PROJECT / "sync_beichen_now.py")], cwd=PROJECT,
                                    capture_output=True, text=True, timeout=240)
            if result.returncode != 0:
                return self.send_json(500, {"error": result.stderr[-500:] or "同步失败"})
            lines = [x for x in result.stdout.splitlines() if x.strip()]
            payload = json.loads(lines[-1]) if lines else {"ok": True, "message": "同步完成"}
            overlay = json.loads(BANK_OVERLAY.read_text(encoding="utf-8")) if BANK_OVERLAY.exists() else {"papers": [], "issues": []}
            paper_map = {x["id"]: x for x in overlay.get("papers", [])}; issue_map = {x["id"]: x for x in overlay.get("issues", [])}
            for file in (PROJECT / "data" / "beichen_inbox").glob("*.json"):
                if file.name == "example.json":
                    continue
                try:
                    issue = json.loads(file.read_text(encoding="utf-8"))
                    if issue.get("papers"):
                        issue["status"] = "imported"; issue["imported_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
                        for paper in issue["papers"]: paper_map[paper["id"]] = paper
                    issue_map[issue["id"]] = issue
                except Exception:
                    continue
            BANK_OVERLAY.write_text(json.dumps({"papers": list(paper_map.values()), "issues": list(issue_map.values())}, ensure_ascii=False, indent=2), encoding="utf-8")
            with db() as con:
                con.execute("INSERT INTO meta(key,value) VALUES('last_bank_refresh',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (str(now),))
            return self.send_json(200, payload)
        return self.send_json(404, {"error": "not found"})

    def do_PUT(self):
        user = self.auth()
        if not user:
            return self.send_json(401, {"error": "请先登录"})
        if self.path.split("?")[0] != "/api/v1/state":
            return self.send_json(404, {"error": "not found"})
        try:
            body = self.body_json()
            state = sanitize_state(body.get("state", {})); expected = int(body.get("version", 0))
        except Exception as exc:
            return self.send_json(400, {"error": str(exc)})
        with db() as con:
            con.execute("BEGIN IMMEDIATE")
            row = con.execute("SELECT version,state_json FROM user_states WHERE user_id=?", (user["id"],)).fetchone()
            current = int(row["version"]) if row else 0
            if expected not in (0, current):
                con.rollback()
                return self.send_json(409, {"error": "云端数据已更新，请重新同步", "version": current,
                                          "state": json.loads(row["state_json"]) if row else None})
            new_version = current + 1
            con.execute("""INSERT INTO user_states(user_id,state_json,version,updated_at) VALUES(?,?,?,?)
                         ON CONFLICT(user_id) DO UPDATE SET state_json=excluded.state_json,
                         version=excluded.version,updated_at=excluded.updated_at""",
                        (user["id"], json.dumps(state, ensure_ascii=False), new_version, int(time.time())))
            con.commit()
        return self.send_json(200, {"ok": True, "version": new_version})


class LocalHTTPServer(ThreadingHTTPServer):
    daemon_threads = True

    def server_bind(self):
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[0], self.server_address[1]


if __name__ == "__main__":
    init_db()
    server = LocalHTTPServer((HOST, PORT), Handler)
    print(f"河南遴选云端服务：http://{HOST}:{PORT}", flush=True)
    server.serve_forever()
