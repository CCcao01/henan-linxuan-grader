#!/usr/bin/env python3
"""多用户云端服务烟雾测试；使用临时 SQLite，不接触真实数据。"""
import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def request(port, method, path, body=None, token=None):
    con = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    con.request(method, path, json.dumps(body) if body is not None else None, headers)
    response = con.getresponse()
    data = json.loads(response.read())
    con.close()
    return response.status, data


def main():
    with tempfile.TemporaryDirectory() as temp:
        sock = socket.socket(); sock.bind(("127.0.0.1", 0)); port = sock.getsockname()[1]; sock.close()
        env = os.environ.copy(); env.update({"CLOUD_PORT": str(port), "CLOUD_DATA_DIR": temp})
        process = subprocess.Popen([sys.executable, str(ROOT / "cloud" / "server.py")], cwd=ROOT, env=env,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            for _ in range(50):
                try:
                    status, health = request(port, "GET", "/health")
                    if status == 200:
                        break
                except OSError:
                    time.sleep(0.1)
            else:
                raise RuntimeError("cloud server did not start")
            status, auth = request(port, "POST", "/api/v1/auth/register", {"username": "smoke_user", "password": "password123"})
            assert status == 200 and auth.get("token")
            token = auth["token"]
            state = {"records": [{"id": "r1"}], "settings": {"llm_profiles": [{"id": "m", "api_key": "SECRET"}]}}
            status, saved = request(port, "PUT", "/api/v1/state", {"state": state, "version": 0}, token)
            assert status == 200 and saved["version"] == 1
            status, loaded = request(port, "GET", "/api/v1/state", token=token)
            assert loaded["state"]["settings"]["llm_profiles"][0]["api_key"] == ""
            status, bank = request(port, "GET", "/api/v1/bank")
            assert status == 200 and len(bank["papers"]) >= 10
            print("cloud smoke ok", len(bank["papers"]), "papers")
        finally:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()


if __name__ == "__main__":
    main()
