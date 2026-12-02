"""Build an upgrade fixture: a database written by a released JustWiki version.

Usage (from the repo root):
    python3 backend/scripts/make_upgrade_fixture.py v0.1.11

Checks the tag out into a temporary git worktree, installs that version's
backend requirements into its own venv with `uv`, starts it, fills it through
its own HTTP API, and copies the data directory to
backend/tests/fixtures/upgrade/<tag>/. Alongside the data it writes
expected.json: what that version itself answered (permissions per user and
page, search hits, comments, media and diagram references, notifications), so
tests/test_upgrade_fixtures.py can check the current code answers the same
after migrating.

Run it once per release, right after tagging, and commit the result; the
fixture is never regenerated for an old tag.
"""
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx

REPO = Path(__file__).resolve().parents[2]
FIXTURES = REPO / "backend" / "tests" / "fixtures" / "upgrade"

ADMIN_PASS = "Upgrade-Admin-Pass-1"
# 帳號密碼只存在測試資料裡，測試用它們登入檢查遷移後的權限
USERS = {
    "alice": ("Alice-Pass-12345", "editor"),
    "bob": ("Bob-Pass-12345", "editor"),
    "carol": ("Carol-Pass-12345", "viewer"),
}
MAX_MEDIA_BYTES = 100_000
SEARCH_QUERIES = ["部署流程", "權限", "デプロイ", "배포", "rollback"]

# 1x1 PNG
PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082"
)
DRAWIO_XML = (
    '<mxfile><diagram name="p1"><mxGraphModel><root><mxCell id="0"/>'
    '<mxCell id="1" parent="0"/><mxCell id="2" value="部署" vertex="1" parent="1">'
    '<mxGeometry x="10" y="10" width="80" height="40" as="geometry"/></mxCell>'
    "</root></mxGraphModel></diagram></mxfile>"
)
DRAWIO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><text>部署</text></svg>'


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Api:
    def __init__(self, base: str, username: str, password: str):
        # 舊版的 CSRF 檢查要求帶 cookie 的寫入請求附上同源 Origin
        self.c = httpx.Client(base_url=base, headers={"Origin": base}, timeout=30)
        r = self.c.post("/api/auth/login", json={"username": username, "password": password})
        r.raise_for_status()
        self.user = r.json()["user"]

    def call(self, method: str, path: str, **kw):
        r = self.c.request(method, path, **kw)
        if r.status_code >= 400:
            raise RuntimeError(f"{method} {path} -> {r.status_code}: {r.text[:300]}")
        return r.json() if r.content and r.headers.get("content-type", "").startswith("application/json") else None


_sessions: dict[tuple[str, str], Api] = {}


def login(base: str, username: str, password: str) -> Api:
    # 登入有速率限制，同一個帳號整個流程共用一個 session
    key = (base, username)
    if key not in _sessions:
        _sessions[key] = Api(base, username, password)
    return _sessions[key]


def start_server(src: Path, data: Path, port: int) -> subprocess.Popen:
    base = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "SECRET_KEY": "upgrade-fixture-secret-key-0123456789abcdef",
        "ADMIN_USER": "admin",
        "ADMIN_PASS": ADMIN_PASS,
        "DATA_DIR": str(data),
        "DB_PATH": str(data / "just-wiki.db"),
        "MEDIA_DIR": str(data / "media"),
        "PUBLIC_BASE_URL": base,
        "ALLOWED_ORIGINS": base,
    }
    proc = subprocess.Popen(
        [str(src / "backend" / ".venv" / "bin" / "uvicorn"), "app.main:app",
         "--host", "127.0.0.1", "--port", str(port)],
        cwd=src / "backend", env=env,
        stdout=subprocess.DEVNULL, stderr=open(data.parent / "server.log", "w"),
    )
    for _ in range(300):
        try:
            if httpx.get(f"{base}/api/health", timeout=1).status_code == 200:
                return proc
        except httpx.HTTPError:
            pass
        if proc.poll() is not None:
            raise RuntimeError(f"server exited, see {data.parent / 'server.log'}")
        time.sleep(0.2)
    proc.kill()
    raise RuntimeError("server did not start")


def seed(base: str) -> dict:
    admin = login(base, "admin", ADMIN_PASS)
    ids = {}
    for name, (pw, role) in USERS.items():
        ids[name] = admin.call("POST", "/api/users", json={"username": name, "password": pw, "role": role})["id"]
    ids["admin"] = admin.user["id"]
    alice = login(base, "alice", USERS["alice"][0])
    bob = login(base, "bob", USERS["bob"][0])

    group = admin.call("POST", "/api/groups", json={"name": "研發部", "description": "R&D"})
    for name in ("alice", "bob"):
        admin.call("POST", f"/api/groups/{group['id']}/members", json={"user_id": ids[name]})

    def page(api, title, content, parent=None, **extra):
        return api.call("POST", "/api/pages", json={"title": title, "content_md": content, "parent_id": parent, **extra})

    root = page(alice, "工程手冊", "團隊的工程手冊。\n\n先讀 [[部署流程]]。")
    deploy = page(alice, "部署流程", "## 步驟\n\n1. 建置 image\n2. 部署到伺服器\n", root["id"])
    ja = page(bob, "デプロイ手順", "本番環境へのデプロイ手順です。ロールバック（rollback）も記載。", root["id"])
    ko = page(bob, "배포 가이드", "서버 배포 절차와 권한 설정을 설명합니다.", root["id"])
    secret = page(alice, "機密：權限與薪資規劃", "只給研發部看的內容，權限設定請勿外流。", root["id"])
    mindmap = page(alice, "季度目標", "# 季度目標\n## 穩定性\n### 降低錯誤\n## 文件\n", root["id"], page_type="mindmap")
    trashed = page(bob, "過時的筆記", "這頁會被刪除。", root["id"])

    # 多個版本：同一頁改三次，每次都帶 base_version 走樂觀鎖
    current = deploy
    for i, extra in enumerate(["3. 驗證健康檢查\n", "4. 如需 rollback，部署上一版\n"], start=1):
        current = alice.call("PUT", f"/api/pages/{deploy['slug']}", json={
            "content_md": current["content_md"] + extra, "base_version": current["version"]})
    bob.call("PUT", f"/api/pages/{ja['slug']}", json={"title": "デプロイ手順（改訂）", "base_version": ja["version"]})

    media = alice.call("POST", "/api/media/upload", files={"file": ("架構圖.png", PNG, "image/png")})
    diagram = alice.call("POST", "/api/diagrams", json={"name": "部署架構", "xml_data": DRAWIO_XML, "page_id": root["id"]})
    alice.call("PUT", f"/api/diagrams/{diagram['id']}", json={"svg_cache": DRAWIO_SVG})
    root = alice.call("PUT", f"/api/pages/{root['slug']}", json={
        "content_md": root["content_md"] + f"\n\n![架構圖]({media['url']})\n\n::drawio[{diagram['id']}]\n",
        "base_version": root["version"]})

    for slug, tag in [(deploy["slug"], "部署"), (deploy["slug"], "infra"), (ko["slug"], "部署"), (ja["slug"], "日本語")]:
        alice.call("POST", f"/api/pages/{slug}/tags", json={"name": tag})

    admin.call("PUT", f"/api/pages/{secret['slug']}/acl", json={"rows": [
        {"principal_type": "group", "principal_id": group["id"], "permission": "read"},
        {"principal_type": "user", "principal_id": ids["alice"], "permission": "write"},
    ]})

    # bob 關注部署流程後 alice 留言、改內容，bob 會收到通知
    bob.call("POST", f"/api/pages/{deploy['slug']}/watch")
    alice.call("POST", f"/api/pages/{deploy['slug']}/comments", json={"content": "部署前記得先備份。"})
    bob.call("POST", f"/api/pages/{deploy['slug']}/comments", json={"content": "收到，會先跑 rollback 演練。"})
    bob.call("POST", f"/api/pages/{ko['slug']}/comments", json={"content": "한국어 댓글입니다."})
    current = alice.call("GET", f"/api/pages/{deploy['slug']}")
    alice.call("PUT", f"/api/pages/{deploy['slug']}", json={
        "content_md": current["content_md"] + "\n備註：週五不部署。\n", "base_version": current["version"]})

    alice.call("POST", f"/api/bookmarks/{deploy['slug']}")
    token = alice.call("POST", "/api/auth/tokens", json={"name": "ci", "expires_in_days": 0})
    bob.call("DELETE", f"/api/pages/{trashed['slug']}")

    pages = {"root": root, "deploy": deploy, "ja": ja, "ko": ko, "secret": secret, "mindmap": mindmap, "trashed": trashed}
    return {"ids": ids, "group_id": group["id"], "token": token["token"],
            "media_filename": media["filename"], "diagram_id": diagram["id"],
            "page_ids": {k: v["id"] for k, v in pages.items()}}


def observe(base: str, seeded: dict) -> dict:
    """What this version answers; the current code must answer the same after migrating."""
    logins = {"admin": ADMIN_PASS, **{k: v[0] for k, v in USERS.items()}}
    page_ids = seeded["page_ids"]
    live = {k: v for k, v in page_ids.items() if k != "trashed"}
    out = {"permissions": {}, "search": {}, "comments": {}, "notifications": {}, "tags": {}}
    admin = login(base, "admin", ADMIN_PASS)
    slug_of = {p["id"]: p["slug"] for p in admin.call("GET", "/api/pages", params={"per_page": 100})["pages"]}
    for user, pw in logins.items():
        api = login(base, user, pw)
        out["permissions"][user] = {}
        for key, pid in live.items():
            r = api.c.get(f"/api/pages/{slug_of[pid]}")
            out["permissions"][user][key] = r.json().get("effective_permission") if r.status_code == 200 else r.status_code
        out["notifications"][user] = sorted(
            [n["event"], n["page_id"]] for n in api.call("GET", "/api/notifications")["items"])
        out["search"][user] = {q: sorted(
            r["id"] for r in api.call("GET", "/api/search", params={"q": q})["results"]) for q in SEARCH_QUERIES}
    for key in ("deploy", "ko"):
        out["comments"][key] = [c["content"] for c in admin.call("GET", f"/api/pages/{slug_of[page_ids[key]]}/comments")["comments"]]
    for key in live:
        out["tags"][key] = sorted(t["name"] for t in admin.call("GET", f"/api/pages/{slug_of[page_ids[key]]}/tags"))
    return out


def shrink_media(media: Path) -> list[str]:
    # 舊版首次啟動會放一張數 MB 的 logo，每版一份會讓 repo 膨脹；遷移只看檔名與引用，
    # 不看內容，所以大檔換成同名的小圖
    shrunk = []
    for f in sorted(media.iterdir()):
        if f.is_file() and f.stat().st_size > MAX_MEDIA_BYTES:
            f.write_bytes(PNG)
            shrunk.append(f.name)
    return shrunk


def main(tag: str) -> None:
    dest = FIXTURES / tag
    if dest.exists():
        sys.exit(f"{dest} already exists; fixtures for a released tag are never regenerated")
    with tempfile.TemporaryDirectory(prefix=f"jw-{tag}-") as tmp:
        tmp = Path(tmp)
        src = tmp / "src"
        subprocess.run(["git", "-C", str(REPO), "worktree", "add", "--detach", str(src), tag], check=True)
        try:
            (src / "VERSION").write_text(tag.lstrip("v") + "\n")
            subprocess.run(["uv", "venv", "-q", "--python", "3.12"], cwd=src / "backend", check=True)
            subprocess.run(["uv", "pip", "install", "-q", "-r", "requirements.txt"], cwd=src / "backend", check=True)
            data = tmp / "data"
            data.mkdir()
            port = free_port()
            proc = start_server(src, data, port)
            try:
                base = f"http://127.0.0.1:{port}"
                seeded = seed(base)
                expected = observe(base, seeded)
            finally:
                proc.terminate()
                proc.wait(timeout=30)
            dest.mkdir(parents=True)
            # 用 sqlite backup 收進 WAL 裡還沒 checkpoint 的寫入，存成單一檔案
            with sqlite3.connect(data / "just-wiki.db") as s, sqlite3.connect(dest / "just-wiki.db") as d:
                s.backup(d)
            shutil.copytree(data / "media", dest / "media")
            shrunk = shrink_media(dest / "media")
            (dest / "expected.json").write_text(json.dumps({
                "version": tag, "admin_password": ADMIN_PASS,
                "users": {k: v[0] for k, v in USERS.items()},
                "search_queries": SEARCH_QUERIES, "shrunk_media": shrunk, **seeded, **expected,
            }, ensure_ascii=False, indent=2) + "\n")
        finally:
            subprocess.run(["git", "-C", str(REPO), "worktree", "remove", "--force", str(src)], check=True)
    print(f"wrote {dest}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
