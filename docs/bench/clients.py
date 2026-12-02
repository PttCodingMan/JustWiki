import html
import time

import requests

ADMIN_PASS = "Bench-Pass-123"


class JustWiki:
    name = "JustWiki"

    def __init__(self, base):
        self.base = base
        self.s = requests.Session()
        self.s.headers["Origin"] = base
        r = self.s.post(f"{base}/api/auth/login", json={"username": "admin", "password": ADMIN_PASS})
        r.raise_for_status()
        self.ref = {}  # slug -> corpus key

    def create(self, p):
        r = self.s.post(f"{self.base}/api/pages", json={"title": p["title"], "content_md": p["body"]})
        r.raise_for_status()
        self.ref[r.json()["slug"]] = p["key"]

    def search(self, q):
        out, page = [], 1
        while True:
            r = self.s.get(f"{self.base}/api/search", params={"q": q, "page": page, "per_page": 100})
            r.raise_for_status()
            d = r.json()
            out += [x["slug"] for x in d["results"]]
            if len(d["results"]) < 100 or page >= 10:
                return out, d["total"]
            page += 1

    def keys(self, ids):
        return [self.ref.get(i) for i in ids]


class WikiJS:
    name = "Wiki.js 3"

    def __init__(self, base):
        self.base = base
        self.s = requests.Session()
        boot = self.s.get(f"{base}/_api/bootstrap").json()
        self.site = boot["site"]["id"]
        strat = boot["site"]["authStrategies"][0]["id"]
        r = self.s.put(f"{base}/_api/sites/{self.site}/auth/login",
                       json={"strategyId": strat, "username": "admin@example.com", "password": ADMIN_PASS})
        r.raise_for_status()
        d = r.json()
        assert d.get("authenticated"), d
        self.ref = {}

    def create(self, p):
        path = f"bench/{p['key']}"
        render = "".join(f"<p>{html.escape(par)}</p>" for par in p["body"].split("\n\n"))
        r = self.s.post(f"{self.base}/_api/sites/{self.site}/pages", json={
            "path": path, "title": p["title"], "editor": "markdown",
            "content": p["body"], "render": render,
        })
        if r.status_code != 200:
            raise RuntimeError(r.text[:500])
        self.ref[path] = p["key"]

    def search(self, q):
        out, off = [], 0
        while True:
            r = self.s.get(f"{self.base}/_api/sites/{self.site}/pages/search",
                           params={"query": q, "limit": 100, "offset": off})
            r.raise_for_status()
            d = r.json()
            out += [x["path"] for x in d["results"]]
            if len(d["results"]) < 100 or off >= 900:
                return out, d["totalHits"]
            off += 100

    def keys(self, ids):
        return [self.ref.get(i) for i in ids]


def load(client, pages):
    t = time.perf_counter()
    for p in pages:
        client.create(p)
    return time.perf_counter() - t
