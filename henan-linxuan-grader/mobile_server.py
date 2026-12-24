#!/usr/bin/env python3
"""在局域网提供通用手机单文件；不提供任何 API Key、个人数据或后台接口。"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from socketserver import TCPServer

ROOT = Path(__file__).resolve().parent
FILE = ROOT / "dist" / "henan-linxuan-grader-mobile.html"
HOST, PORT = "0.0.0.0", 8088


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        return

    def do_GET(self):
        route = self.path.split("?")[0]
        if route not in ("/", "/index.html", "/mobile"):
            self.send_error(404)
            return
        if not FILE.exists():
            self.send_error(503, "手机版尚未生成")
            return
        body = FILE.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)


class LocalHTTPServer(ThreadingHTTPServer):
    daemon_threads = True

    def server_bind(self):
        TCPServer.server_bind(self)
        self.server_name = self.server_address[0]
        self.server_port = self.server_address[1]


if __name__ == "__main__":
    server = LocalHTTPServer((HOST, PORT), Handler)
    print(f"手机通用版：http://本机IP:{PORT}", flush=True)
    server.serve_forever()
