"""給瀏覽器基準測試（frontend/e2e/bench）灌固定的資料。

用法：python seed_ui.py BASE_URL ADMIN_PASS OUT.json [PAGES]

- 和 stress.py 一樣，用 corpus.py 的亂數種子建 PAGES 頁（預設 300，繁中、日、韓、英各四分之一），
  排成三層樹：每 100 頁一個最上層頁面，每 10 頁一個第二層，其餘掛在第二層底下；
  每頁連到兩個先建好的頁面，關係圖才有頁面之間的連線
- 一頁「重頁面」：12 節、約 200 段文字、10 段程式碼、18 個 KaTeX 公式、3 張 mermaid 圖、5 張圖片，
  用來量渲染、捲動和打字。由另一個使用者 writer 建立，這樣 admin 看這頁時才有「感謝」可以按
- 重頁面第一段上有一則行內留言，用來觸發留言錨點和留言串的閃爍動畫
- 刪掉內建導覽：有導覽時 / 會轉去導覽頁，從首頁出發的情境量的是頁面清單
- 每次內容都一樣：同一個種子、同一份文字，結果才能跨次比較
"""
import json
import os
import random
import sys
import zlib

import httpx

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from corpus import QUERIES, build  # noqa: E402

DEFAULT_PAGES = 300
LINKS_PER_PAGE = 2
WRITER = {"username": "writer", "password": "Bench-Writer-Pass-123"}
ANCHOR_QUOTE = "第 1 節的開頭"


def png(seed, size=480):
    """有雜訊的 PNG，壓不小，接近真實照片的解碼成本。"""
    rnd = random.Random(seed)
    row = lambda: b"\x00" + bytes(rnd.randrange(256) for _ in range(size * 3))  # noqa: E731
    raw = b"".join(row() for _ in range(size // 2)) * 2

    def chunk(kind, data):
        body = kind + data
        return len(data).to_bytes(4, "big") + body + zlib.crc32(body).to_bytes(4, "big")

    header = size.to_bytes(4, "big") * 2 + b"\x08\x02\x00\x00\x00"
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


CODE = [
    ("python", "def backup(db, dest):\n    with db.snapshot() as snap:\n        for table in snap.tables():\n            dest.write(table.name, table.rows())\n    return dest.close()\n"),
    ("javascript", "export async function save(slug, content, baseVersion) {\n  const res = await api.put(`/pages/${slug}`, { content_md: content, base_version: baseVersion })\n  if (res.status === 409) throw new ConflictError(res.data.detail)\n  return res.data\n}\n"),
    ("sql", "SELECT p.slug, p.title, count(c.id) AS comments\nFROM pages p LEFT JOIN comments c ON c.page_id = p.id\nWHERE p.deleted_at IS NULL\nGROUP BY p.id ORDER BY comments DESC LIMIT 20;\n"),
    ("bash", "docker run -d --name jw -p 3000:8000 \\\n  -v ./data:/app/data \\\n  -e SECRET_KEY=$(openssl rand -hex 32) \\\n  ghcr.io/pttcodingman/justwiki:latest\n"),
    ("rust", "fn checksum(bytes: &[u8]) -> u32 {\n    bytes.iter().fold(0u32, |acc, b| acc.rotate_left(5) ^ u32::from(*b))\n}\n"),
]

MERMAID = [
    "flowchart LR\n  A[撰寫] --> B{審閱}\n  B -- 通過 --> C[發布]\n  B -- 退回 --> A\n  C --> D[定期複查]\n  D --> B",
    "sequenceDiagram\n  participant U as 使用者\n  participant W as 瀏覽器\n  participant S as 伺服器\n  U->>W: 存檔\n  W->>S: PUT /api/pages/slug\n  S-->>W: 200 或 409\n  W-->>U: 顯示結果",
    "graph TD\n  root[知識庫] --> a[部署]\n  root --> b[權限]\n  root --> c[備份]\n  a --> a1[Docker]\n  a --> a2[反向代理]\n  b --> b1[群組]\n  c --> c1[自動備份]\n  c --> c2[git 備份]",
]

FORMULAS = [r"e^{i\pi} + 1 = 0", r"\sum_{k=1}^{n} k = \frac{n(n+1)}{2}", r"\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}",
            r"p_{95} = Q(0.95)", r"\nabla \cdot \vec{E} = \frac{\rho}{\varepsilon_0}"]


def heavy_markdown(corpus, images):
    rnd = random.Random(7)
    zh = [p["body"] for p in corpus if p["lang"] == "zh"]
    en = [p["body"] for p in corpus if p["lang"] == "en"]
    out = ["這一頁是基準測試用的重頁面：內容很多、有圖、有公式、有程式碼，用來量渲染、捲動和打字的流暢度。"]
    code_i = formula_i = 0
    for n in range(1, 13):
        out.append(f"## 第 {n} 節")
        paras = [rnd.choice(zh if i % 2 == 0 else en).split("\n\n")[0] for i in range(16)]
        paras[0] = f"{ANCHOR_QUOTE}：{paras[0]}" if n == 1 else paras[0]
        for i, p in enumerate(paras):
            if i == 4:
                out.append(f"### {n}.1 細節")
            if i == 10:
                out.append(f"### {n}.2 補充")
            # 每節 1 個行內公式、偶數節再加 1 個區塊公式：12 + 6 = 18 個
            if i == 2:
                p += f" ${FORMULAS[formula_i % len(FORMULAS)]}$"
                formula_i += 1
            out.append(p)
        if n % 2 == 0:
            out.append(f"$$\n{FORMULAS[formula_i % len(FORMULAS)]}\n$$")
            formula_i += 1
        if n <= 10:
            lang, code = CODE[code_i % len(CODE)]
            out.append(f"```{lang}\n{code}```")
            code_i += 1
        if n in (3, 6, 9):
            out.append(f"```mermaid\n{MERMAID[n // 3 - 1]}\n```")
        if n in (2, 4, 6, 8, 10):
            out.append(f"![範例圖片 {n}]({images[n // 2 - 1]})")
        if n == 5:
            out.append(":::tip\n先在 beta 版試過再發布。\n:::")
            out.append("| 項目 | 數量 | 備註 |\n| --- | --- | --- |\n| 頁面 | 300 | 四種語言 |\n| 使用者 | 2 | admin、writer |")
    return "\n\n".join(out) + "\n"


def client(base):
    return httpx.Client(base_url=base, headers={"Origin": base}, timeout=60)


def login(base, username, password):
    c = client(base)
    c.post("/api/auth/login", json={"username": username, "password": password}).raise_for_status()
    return c


def tree_parent(ids, i):
    """第 i 頁的上層：和 backend/scripts/bench.py 一樣的三層樹。"""
    if i % 100 == 0:
        return None
    return ids[i - i % 100] if i % 10 == 0 else ids[i - i % 10]


def main(base, admin_pass, out, pages=DEFAULT_PAGES):
    admin = login(base, "admin", admin_pass)
    admin.post("/api/users", json={**WRITER, "role": "editor"}).raise_for_status()
    writer = login(base, WRITER["username"], WRITER["password"])

    letters = admin.get("/api/settings").raise_for_status().json()["welcome_page_slugs"]
    for slug in letters.values():
        admin.delete(f"/api/pages/{slug}").raise_for_status()

    corpus = build(int(pages) // 4)
    rnd = random.Random(11)
    ids, slugs = [], []
    for i, p in enumerate(corpus):
        targets = rnd.sample(range(i), min(LINKS_PER_PAGE, i))
        links = "、".join(f"[[{slugs[j]}|{corpus[j]['title']}]]" for j in targets)
        r = admin.post("/api/pages", json={
            "title": p["title"], "content_md": f"{p['body']}\n\n{links}\n" if links else p["body"],
            "parent_id": tree_parent(ids, i)})
        r.raise_for_status()
        ids.append(r.json()["id"])
        slugs.append(r.json()["slug"])

    images = []
    for i in range(5):
        r = writer.post("/api/media/upload", files={"file": (f"bench-{i}.png", png(1000 + i), "image/png")})
        r.raise_for_status()
        images.append(r.json()["url"])

    r = writer.post("/api/pages", json={"title": "基準測試重頁面", "content_md": heavy_markdown(corpus, images)})
    r.raise_for_status()
    heavy = r.json()["slug"]

    r = admin.post(f"/api/pages/{heavy}/comments", json={
        "content": "這段要再確認一次。", "anchor": {"quote": ANCHOR_QUOTE, "prefix": "", "suffix": "："}})
    r.raise_for_status()

    fixture = {
        "heavy": heavy,
        "pages": slugs,
        "thread_id": r.json()["id"],
        "queries": {lang: qs[0][0] for lang, qs in QUERIES.items()},
    }
    with open(out, "w") as f:
        json.dump(fixture, f, ensure_ascii=False, indent=1)
    for c in (admin, writer):
        c.close()


if __name__ == "__main__":
    if len(sys.argv) not in (4, 5):
        sys.exit(__doc__)
    main(*sys.argv[1:])
