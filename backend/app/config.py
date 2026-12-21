import json
import re

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings
from pathlib import Path
from typing import Literal


_CSP_HTTPS_SOURCE = re.compile(r"https://[A-Za-z0-9.-]+(:[0-9]+)?(/[A-Za-z0-9._~/-]*)?")


class Settings(BaseSettings):
    # Secrets use SecretStr so `repr(settings)` / a debug dump / a stray
    # log line can't leak them. Read the plaintext at the point of use
    # via `.get_secret_value()`.
    SECRET_KEY: SecretStr = SecretStr("change-me-to-random-string")
    ADMIN_USER: str = "admin"
    ADMIN_PASS: SecretStr = SecretStr("admin")

    DATA_DIR: str = "./data"
    DB_PATH: str = "./data/just-wiki.db"
    MEDIA_DIR: str = "./data/media"

    COOKIE_SECURE: bool = False  # Set to True in production with HTTPS
    # Serve the interactive API docs (/docs, /redoc) and the schema
    # (/openapi.json). On by default; turn off to keep an exposed
    # instance from publishing its API map to anyone who asks.
    EXPOSE_API_DOCS: bool = True
    # Add includeSubDomains to the HSTS header (sent only when cookies are
    # secure). Off by default: on a wiki at an apex or parent domain it
    # makes browsers refuse plain HTTP on every subdomain for a year, and
    # turning it off again doesn't undo that for past visitors.
    HSTS_INCLUDE_SUBDOMAINS: bool = False
    # Set by the Docker image. A container is assumed to be reachable from
    # other hosts, so insecure defaults (SECRET_KEY, ADMIN_PASS) are fatal
    # there even when PUBLIC_BASE_URL still says localhost.
    RUNNING_IN_DOCKER: bool = False

    # Comma-separated list of origins allowed for CSRF/CORS. The localhost
    # dev origins are added only while PUBLIC_BASE_URL is itself localhost.
    # Set this to your public URL(s) in production, e.g.
    # "https://wiki.example.com".
    ALLOWED_ORIGINS: str = ""

    # Space-separated https:// sources added to the CSP script-src, for a
    # script a proxy injects into every page (e.g. Cloudflare Web Analytics:
    # "https://static.cloudflareinsights.com"). Plain hosts only, so a typo
    # can't open the policy up or append another directive.
    CSP_EXTRA_SCRIPT_SRC: str = ""

    # When deployed behind a reverse proxy (nginx/Caddy/ALB/Traefik), the
    # direct TCP peer is the proxy — rate limiters keyed on `request.client.host`
    # then see every client as the same IP and either deny everyone or no-one.
    # Setting this to True makes the rate limiters read the client IP from
    # `X-Forwarded-For`. Only enable this when a trusted proxy is actually in
    # front of the app; otherwise a client can spoof the header.
    TRUST_PROXY: bool = False

    # Number of trusted reverse-proxy hops in front of the app. The client IP
    # is taken as the Nth-from-the-right `X-Forwarded-For` entry — the leftmost
    # entries are client-supplied and MUST NOT be trusted. For a single nginx
    # doing `proxy_add_x_forwarded_for`, the rightmost entry is the real client,
    # so the default of 1 is correct. Increase only if you chain more proxies.
    TRUST_PROXY_HOPS: int = 1

    # 必須明確指定標頭：只設 X-Real-IP 的 proxy 通常會把客戶端自帶的
    # X-Forwarded-For 原樣放行，若讀 XFF（或優先於 X-Real-IP），攻擊者每次
    # 換一個 XFF 就能得到新的限流桶。只信任 proxy 會覆寫或附加的那個標頭。
    TRUST_PROXY_HEADER: Literal["x-forwarded-for", "x-real-ip"] = "x-forwarded-for"

    # Public base URL the browser can reach. Used to build OIDC redirect_uri
    # and SSO-error redirects. In dev leave as localhost:8000; in prod set to
    # e.g. "https://wiki.example.com".
    PUBLIC_BASE_URL: str = "http://localhost:8000"

    # ── OIDC / OAuth SSO (optional) ──
    OIDC_ENABLED: bool = False
    OIDC_PROVIDERS: str = ""             # comma-separated: google,github,generic

    # When True, requests without valid credentials are treated as a
    # synthetic "guest" viewer (id=0, role=viewer) instead of being rejected
    # with 401. ACL still gates access — guests only see pages with no ACL
    # anchor in their parent chain (the open-default set). All write/admin
    # endpoints remain login-required (see auth.require_real_user).
    # Default off so existing private-wiki deployments are unaffected.
    ANONYMOUS_READ: bool = False

    # Access-control layers. Any rule that is set and does not match → 403.
    OIDC_ALLOW_SIGNUP: bool = False      # if False, only pre-provisioned users
    OIDC_ALLOWED_EMAILS: str = ""        # comma-separated individual whitelist
    OIDC_ALLOWED_EMAIL_DOMAINS: str = ""  # comma-separated domain whitelist
    OIDC_REQUIRED_GROUPS: str = ""       # IdP must return these in groups claim
    OIDC_DEFAULT_ROLE: str = "editor"    # role for newly signed-up users

    # Google
    OIDC_GOOGLE_CLIENT_ID: str = ""
    OIDC_GOOGLE_CLIENT_SECRET: SecretStr = SecretStr("")
    OIDC_GOOGLE_DISCOVERY: str = (
        "https://accounts.google.com/.well-known/openid-configuration"
    )

    # GitHub (non-OIDC OAuth2; no discovery URL)
    OIDC_GITHUB_CLIENT_ID: str = ""
    OIDC_GITHUB_CLIENT_SECRET: SecretStr = SecretStr("")

    # Generic OIDC (Keycloak / Authentik / Okta / self-hosted IdP)
    OIDC_GENERIC_NAME: str = "Company SSO"
    OIDC_GENERIC_CLIENT_ID: str = ""
    OIDC_GENERIC_CLIENT_SECRET: SecretStr = SecretStr("")
    OIDC_GENERIC_DISCOVERY: str = ""

    # ── LDAP / Active Directory (optional) ──
    LDAP_ENABLED: bool = False
    LDAP_SERVER: str = ""                # must be ldaps:// (plain ldap:// is always rejected)
    LDAP_TLS_VERIFY: bool = True
    LDAP_BIND_DN: str = ""
    LDAP_BIND_PASSWORD: SecretStr = SecretStr("")
    LDAP_USER_BASE: str = ""
    LDAP_USER_FILTER: str = "(&(objectClass=person)(uid={username}))"
    LDAP_ATTR_EMAIL: str = "mail"
    LDAP_ATTR_DISPLAY_NAME: str = "displayName"
    LDAP_DEFAULT_ROLE: str = "editor"

    LDAP_SYNC_GROUPS: bool = False
    LDAP_GROUP_BASE: str = ""
    LDAP_GROUP_FILTER: str = "(&(objectClass=groupOfNames)(member={user_dn}))"
    LDAP_ADMIN_GROUPS: str = ""          # CNs that grant role=admin

    # ── Outgoing email (optional) ──
    # Email digests stay hidden until SMTP_HOST is set. SMTP_FROM falls back
    # to SMTP_USER, which is what most relays expect as the sender.
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: SecretStr = SecretStr("")
    SMTP_FROM: str = ""
    SMTP_TLS: Literal["starttls", "ssl", "none"] = "starttls"

    # Dashboard / updates
    # Off by default so air-gapped installs never make an outbound call.
    CHECK_UPDATES: bool = False
    # Repo on ghcr.io for the image-tag lookup. Matches docker-compose.yml.
    UPDATE_CHECK_IMAGE: str = "pttcodingman/justwiki"

    # ── Built-in question answering (optional) ──
    # Answers questions from the wiki's own pages with a model served over
    # an OpenAI-compatible API, meant for offline use with a local model
    # (llama.cpp's llama-server, Ollama). Off until ASK_BASE_URL is set, e.g.
    # "http://127.0.0.1:8080/v1". Cloud AI tools read the wiki through /mcp.
    ASK_BASE_URL: str = ""
    # llama-server ignores the name; Ollama and hosted APIs need the real one.
    ASK_MODEL: str = "local"
    ASK_API_KEY: SecretStr = SecretStr("")
    # Characters of page text put in one prompt. A small model silently drops
    # what exceeds its context, so keep this, the history and the answer
    # under the context length the model server was started with (a CJK
    # character is roughly one token).
    ASK_CONTEXT_CHARS: int = 3000
    # Longest single passage; longer sections are cut at paragraphs.
    ASK_PASSAGE_CHARS: int = 800
    ASK_MAX_PASSAGES: int = 8
    # Characters of earlier questions and answers sent along; 0 sends none.
    ASK_HISTORY_CHARS: int = 600
    # Upper bound on the answer's length, in tokens.
    ASK_MAX_TOKENS: int = 700
    ASK_TEMPERATURE: float = 0.2
    # Seconds to wait for the model's next piece of text. A CPU-only machine
    # can take a while before the first one.
    ASK_TIMEOUT_SECONDS: int = 120
    # Questions one user (or one guest IP) may ask per minute; 0 = no limit.
    # Each caller also gets only one answer at a time.
    ASK_RATE_LIMIT_PER_MINUTE: int = 10
    # JSON object merged into the request to the model server, for options
    # outside the OpenAI API, e.g. '{"chat_template_kwargs": {"enable_thinking": false}}'.
    ASK_EXTRA_BODY: str = ""
    # Shown on the Ask page while the model server doesn't answer: how to
    # start it on this installation.
    ASK_START_HINT: str = ""

    # Built frontend (Vite `dist/`) to serve alongside the API. The Docker
    # image copies it to backend/static; in `make dev` the directory doesn't
    # exist and Vite serves the frontend instead. Point this at
    # frontend/dist to serve a local `make build` from the backend.
    FRONTEND_DIST_DIR: str = str(Path(__file__).resolve().parent.parent / "static")

    # Repeat views by the same user within this window don't re-increment
    # a page's view_count. Keeps counts meaningful across refreshes / tab
    # switches without permanently storing per-user reading history.
    VIEW_DEDUP_MINUTES: int = 30

    # Look for .env in both the cwd (docker image's /app) and the repo root
    # one directory up (so `make dev-backend`, which cds into backend/, still
    # picks up the project-root .env). pydantic-settings uses the first file
    # that exists.
    #
    # extra='ignore' so renaming/removing a setting doesn't crash on existing
    # deployments where the user's .env still has the old key.
    @field_validator("CSP_EXTRA_SCRIPT_SRC")
    @classmethod
    def _plain_https_sources(cls, value: str) -> str:
        for source in value.split():
            if not _CSP_HTTPS_SOURCE.fullmatch(source):
                raise ValueError(
                    f"CSP_EXTRA_SCRIPT_SRC: {source!r} is not an https:// host source"
                )
        return value

    @field_validator("ASK_EXTRA_BODY")
    @classmethod
    def _json_object(cls, value: str) -> str:
        if value.strip() and not isinstance(json.loads(value), dict):
            raise ValueError("ASK_EXTRA_BODY must be a JSON object")
        return value

    @property
    def ask_enabled(self) -> bool:
        return bool(self.ASK_BASE_URL.strip())

    @property
    def cookie_secure(self) -> bool:
        """Effective Secure flag for auth cookies: COOKIE_SECURE, or implied
        by an https:// PUBLIC_BASE_URL so a TLS deployment that forgot to
        flip the flag still never sends the session cookie in plaintext."""
        return self.COOKIE_SECURE or self.PUBLIC_BASE_URL.startswith("https://")

    model_config = {
        "env_file": (".env", "../.env"),
        "env_file_encoding": "utf-8",
        "extra": "ignore",
    }


settings = Settings()

# Ensure directories exist
Path(settings.DATA_DIR).mkdir(parents=True, exist_ok=True)
Path(settings.MEDIA_DIR).mkdir(parents=True, exist_ok=True)
