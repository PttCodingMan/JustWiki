"""LDAP bind/search flow against a fake ldap3, plus the remaining
provisioning edge cases and the LDAP fallback in POST /api/auth/login.

No real directory is involved: `ldap3.Server`, `ldap3.Connection` and
`ldap3.Tls` are swapped for in-memory fakes so the code under test still
uses the real `escape_filter_chars` and `LDAPException` classes.
"""
import ssl

import ldap3
import pytest
from ldap3.core.exceptions import LDAPException, LDAPBindError
from pydantic import SecretStr

from app.config import settings
from app.services import ldap_auth
from app.services.ldap_auth import LdapError, LdapUser, provision_ldap_user


@pytest.fixture(autouse=True)
async def _drop_cov_users(db):
    """Hard-delete the cov-* users each test creates so the shared test DB's
    user count stays flat (tests elsewhere page through /api/users)."""
    rows = await db.execute_fetchall("SELECT COALESCE(MAX(id), 0) AS m FROM users")
    before = rows[0]["m"]
    yield
    await db.execute(
        "DELETE FROM users WHERE id > ? AND username LIKE 'cov-%'", (before,)
    )
    await db.commit()


class FakeEntry:
    def __init__(self, dn, attrs=None):
        self.entry_dn = dn
        self._attrs = attrs or {}

    def __contains__(self, key):
        return key in self._attrs

    def __getitem__(self, key):
        return self._attrs[key]


class FakeDirectory:
    """Scriptable stand-in for an LDAP server."""

    def __init__(self):
        self.svc_bind_error = None
        self.user_entries = []
        self.user_password = "secret"
        self.user_bind_error = None
        self.group_search = True  # True | False | Exception instance
        self.group_entries = []
        self.connections = []
        self.servers = []
        self.tls = []

    # ldap3 API surface -------------------------------------------------
    def Server(self, host, use_ssl=False, tls=None, get_info=None):
        self.servers.append({"host": host, "use_ssl": use_ssl, "tls": tls})
        return ("server", host)

    def Tls(self, validate):
        self.tls.append(validate)
        return ("tls", validate)

    def Connection(self, server, user=None, password=None, auto_bind=False):
        conn = FakeConnection(self, server, user, password, auto_bind)
        self.connections.append(conn)
        return conn


class FakeConnection:
    def __init__(self, directory, server, user, password, auto_bind):
        self.d = directory
        self.user = user
        self.password = password
        self.entries = []
        self.searches = []
        self.unbound = False
        self.result = {"description": "operationsError"}
        if auto_bind and directory.svc_bind_error:
            raise directory.svc_bind_error

    def bind(self):
        if self.d.user_bind_error:
            raise self.d.user_bind_error
        return self.password == self.d.user_password

    def search(self, search_base, search_filter, attributes):
        self.searches.append((search_base, search_filter, list(attributes)))
        if self.user == settings.LDAP_BIND_DN:
            self.entries = list(self.d.user_entries)
            return True
        outcome = self.d.group_search
        if isinstance(outcome, Exception):
            raise outcome
        if outcome:
            self.entries = list(self.d.group_entries)
        return outcome

    def unbind(self):
        self.unbound = True


@pytest.fixture
def directory(monkeypatch):
    d = FakeDirectory()
    monkeypatch.setattr(ldap3, "Server", d.Server)
    monkeypatch.setattr(ldap3, "Connection", d.Connection)
    monkeypatch.setattr(ldap3, "Tls", d.Tls)
    monkeypatch.setattr(settings, "LDAP_SERVER", "ldaps://ldap.example.com:636")
    monkeypatch.setattr(settings, "LDAP_TLS_VERIFY", True)
    monkeypatch.setattr(settings, "LDAP_BIND_DN", "cn=svc,dc=example,dc=com")
    monkeypatch.setattr(settings, "LDAP_BIND_PASSWORD", SecretStr("svcpw"))
    monkeypatch.setattr(settings, "LDAP_USER_BASE", "ou=people,dc=example,dc=com")
    monkeypatch.setattr(settings, "LDAP_USER_FILTER", "(uid={username})")
    monkeypatch.setattr(settings, "LDAP_ATTR_EMAIL", "mail")
    monkeypatch.setattr(settings, "LDAP_ATTR_DISPLAY_NAME", "displayName")
    monkeypatch.setattr(settings, "LDAP_SYNC_GROUPS", False)
    monkeypatch.setattr(settings, "LDAP_GROUP_BASE", "")
    monkeypatch.setattr(settings, "LDAP_GROUP_FILTER", "(member={user_dn})")
    d.user_entries = [
        FakeEntry(
            "uid=alice,ou=people,dc=example,dc=com",
            {"mail": "alice@example.com", "displayName": "Alice A"},
        )
    ]
    return d


# ── Config validation ─────────────────────────────────────────────────────


def test_empty_server_rejected(directory, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_SERVER", "")
    with pytest.raises(LdapError, match="LDAP_SERVER is empty"):
        ldap_auth._ldap_authenticate_sync("alice", "secret")


@pytest.mark.parametrize(
    "url, msg",
    [
        ("http://ldap.example.com", "must start with ldaps://"),
        ("ldap://ldap.example.com", "plaintext"),
        ("LDAP://ldap.example.com", "plaintext"),
    ],
)
def test_non_ldaps_server_rejected(directory, monkeypatch, url, msg):
    monkeypatch.setattr(settings, "LDAP_SERVER", url)
    with pytest.raises(LdapError, match=msg):
        ldap_auth._ldap_authenticate_sync("alice", "secret")
    assert directory.connections == []  # nothing contacted


def test_empty_bind_dn_rejected(directory, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_BIND_DN", "")
    with pytest.raises(LdapError, match="LDAP_BIND_DN is empty"):
        ldap_auth._ldap_authenticate_sync("alice", "secret")


def test_service_bind_failure_raises_ldap_error(directory):
    directory.svc_bind_error = LDAPBindError("invalid credentials")
    with pytest.raises(LdapError, match="Service account bind failed"):
        ldap_auth._ldap_authenticate_sync("alice", "secret")


# ── Bind + search ────────────────────────────────────────────────────────


def test_successful_auth_without_group_sync(directory):
    lu = ldap_auth._ldap_authenticate_sync("alice", "secret")
    assert lu == LdapUser(
        dn="uid=alice,ou=people,dc=example,dc=com",
        username="alice",
        email="alice@example.com",
        display_name="Alice A",
        groups=[],
        groups_known=True,
    )
    # Scheme stripped for the host, TLS verification required.
    assert directory.servers == [
        {"host": "ldap.example.com:636", "use_ssl": True, "tls": ("tls", ssl.CERT_REQUIRED)}
    ]
    svc, user_conn = directory.connections
    assert svc.user == "cn=svc,dc=example,dc=com"
    assert svc.password == "svcpw"
    assert svc.searches == [
        ("ou=people,dc=example,dc=com", "(uid=alice)", ["mail", "displayName"])
    ]
    assert svc.unbound and user_conn.unbound
    # Second bind is as the user's DN with the supplied password.
    assert user_conn.user == "uid=alice,ou=people,dc=example,dc=com"
    assert user_conn.password == "secret"
    # No group search when sync is off.
    assert user_conn.searches == []


def test_tls_verify_off_uses_cert_none(directory, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_TLS_VERIFY", False)
    assert ldap_auth._ldap_authenticate_sync("alice", "secret") is not None
    assert directory.tls == [ssl.CERT_NONE]


def test_username_is_filter_escaped(directory):
    ldap_auth._ldap_authenticate_sync("a*)(uid=*", "secret")
    svc = directory.connections[0]
    filt = svc.searches[0][1]
    assert "*" not in filt.replace("\\2a", "")
    assert filt == "(uid=a\\2a\\29\\28uid=\\2a)"


def test_unknown_user_returns_none(directory):
    directory.user_entries = []
    assert ldap_auth._ldap_authenticate_sync("ghost", "secret") is None
    # Service connection still released; no user bind attempted.
    assert len(directory.connections) == 1
    assert directory.connections[0].unbound


def test_missing_optional_attributes_default_to_empty(directory):
    directory.user_entries = [FakeEntry("uid=bare,dc=example,dc=com", {})]
    lu = ldap_auth._ldap_authenticate_sync("bare", "secret")
    assert lu.email == "" and lu.display_name == ""


def test_wrong_password_returns_none(directory):
    assert ldap_auth._ldap_authenticate_sync("alice", "nope") is None


def test_user_bind_exception_returns_none(directory):
    directory.user_bind_error = LDAPException("socket closed")
    assert ldap_auth._ldap_authenticate_sync("alice", "secret") is None


def _enable_group_sync(monkeypatch):
    monkeypatch.setattr(settings, "LDAP_SYNC_GROUPS", True)
    monkeypatch.setattr(settings, "LDAP_GROUP_BASE", "ou=groups,dc=example,dc=com")


def test_group_search_success(directory, monkeypatch):
    _enable_group_sync(monkeypatch)
    directory.group_entries = [
        FakeEntry("cn=dev,ou=groups,dc=example,dc=com"),
        FakeEntry("cn=ops,ou=groups,dc=example,dc=com"),
    ]
    lu = ldap_auth._ldap_authenticate_sync("alice", "secret")
    assert lu.groups == [
        "cn=dev,ou=groups,dc=example,dc=com",
        "cn=ops,ou=groups,dc=example,dc=com",
    ]
    assert lu.groups_known is True
    user_conn = directory.connections[1]
    base, filt, attrs = user_conn.searches[0]
    assert base == "ou=groups,dc=example,dc=com"
    # The user DN is escaped before being placed into the group filter.
    assert filt == "(member=uid=alice,ou=people,dc=example,dc=com)"
    assert attrs == []
    assert user_conn.unbound


def test_group_search_error_result_marks_groups_unknown(directory, monkeypatch):
    _enable_group_sync(monkeypatch)
    directory.group_search = False
    lu = ldap_auth._ldap_authenticate_sync("alice", "secret")
    assert lu.groups == []
    assert lu.groups_known is False
    assert directory.connections[1].unbound


def test_group_search_exception_marks_groups_unknown(directory, monkeypatch):
    _enable_group_sync(monkeypatch)
    directory.group_search = LDAPException("timeout")
    lu = ldap_auth._ldap_authenticate_sync("alice", "secret")
    assert lu.groups == []
    assert lu.groups_known is False
    assert directory.connections[1].unbound


def test_group_sync_without_base_skips_search(directory, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_SYNC_GROUPS", True)
    monkeypatch.setattr(settings, "LDAP_GROUP_BASE", "")
    lu = ldap_auth._ldap_authenticate_sync("alice", "secret")
    assert lu.groups_known is True
    assert directory.connections[1].searches == []


@pytest.mark.asyncio
async def test_authenticate_runs_sync_flow_off_thread(directory):
    lu = await ldap_auth.authenticate("alice", "secret")
    assert lu is not None and lu.dn == "uid=alice,ou=people,dc=example,dc=com"
    assert await ldap_auth.authenticate("alice", "wrong") is None


# ── Provisioning edge cases ───────────────────────────────────────────────


@pytest.mark.asyncio
async def test_group_name_collision_gets_suffixed(db, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_SYNC_GROUPS", True)
    monkeypatch.setattr(settings, "LDAP_GROUP_BASE", "ou=groups,dc=ex,dc=com")
    monkeypatch.setattr(settings, "LDAP_ADMIN_GROUPS", "")
    monkeypatch.setattr(settings, "LDAP_DEFAULT_ROLE", "editor")

    await db.execute(
        "INSERT INTO groups (name, description, ldap_dn) VALUES ('cov-collide', 'manual', NULL)"
    )
    await db.commit()

    dn = "cn=cov-collide,ou=groups,dc=ex,dc=com"
    user = await provision_ldap_user(
        db,
        LdapUser(
            dn="uid=cov-collider,ou=people,dc=ex,dc=com",
            username="cov-collider",
            email="c@example.com",
            display_name="C",
            groups=[dn],
        ),
    )
    rows = await db.execute_fetchall(
        "SELECT name, description FROM groups WHERE ldap_dn = ?", (dn,)
    )
    assert [dict(r) for r in rows] == [
        {"name": "cov-collide-ldap", "description": "Auto-imported from LDAP"}
    ]
    # The manual group is untouched and the user joined the LDAP one only.
    members = await db.execute_fetchall(
        """SELECT g.name FROM group_members gm JOIN groups g ON g.id = gm.group_id
           WHERE gm.user_id = ?""",
        (user["id"],),
    )
    assert [r["name"] for r in members] == ["cov-collide-ldap"]


@pytest.mark.asyncio
async def test_existing_ldap_group_is_reused(db, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_SYNC_GROUPS", True)
    monkeypatch.setattr(settings, "LDAP_GROUP_BASE", "ou=groups,dc=ex,dc=com")
    monkeypatch.setattr(settings, "LDAP_ADMIN_GROUPS", "")
    dn = "cn=cov-reuse,ou=groups,dc=ex,dc=com"
    cur = await db.execute(
        "INSERT INTO groups (name, description, ldap_dn) VALUES ('cov-reuse', '', ?)", (dn,)
    )
    gid = cur.lastrowid
    await db.commit()

    user = await provision_ldap_user(
        db,
        LdapUser(
            dn="uid=cov-reuser,dc=ex", username="cov-reuser", email="", display_name="",
            groups=[dn],
        ),
    )
    rows = await db.execute_fetchall("SELECT id FROM groups WHERE ldap_dn = ?", (dn,))
    assert [r["id"] for r in rows] == [gid]
    members = await db.execute_fetchall(
        "SELECT group_id FROM group_members WHERE user_id = ?", (user["id"],)
    )
    assert [r["group_id"] for r in members] == [gid]


@pytest.mark.asyncio
async def test_deactivated_linked_user_is_refused(db, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_SYNC_GROUPS", False)
    monkeypatch.setattr(settings, "LDAP_ADMIN_GROUPS", "")
    lu = LdapUser(
        dn="uid=cov-inactive,dc=ex", username="cov-inactive", email="i@example.com",
        display_name="I", groups=[],
    )
    user = await provision_ldap_user(db, lu)
    await db.execute("UPDATE users SET is_active = 0 WHERE id = ?", (user["id"],))
    await db.commit()

    with pytest.raises(LdapError, match="disabled"):
        await provision_ldap_user(db, lu)


# ── Login router: LDAP fallback ───────────────────────────────────────────


@pytest.mark.asyncio
async def test_login_ldap_success_provisions_and_sets_cookie(client, db, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_ENABLED", True)
    monkeypatch.setattr(settings, "LDAP_SYNC_GROUPS", False)
    monkeypatch.setattr(settings, "LDAP_ADMIN_GROUPS", "")
    monkeypatch.setattr(settings, "LDAP_DEFAULT_ROLE", "editor")
    seen = []

    async def fake_auth(username, password):
        seen.append((username, password))
        return LdapUser(
            dn="uid=cov-ldaplogin,dc=ex", username=username,
            email="ll@example.com", display_name="LDAP Login", groups=[],
        )

    monkeypatch.setattr(ldap_auth, "authenticate", fake_auth)
    res = await client.post(
        "/api/auth/login", json={"username": "cov-ldaplogin", "password": "dirpw"}
    )
    assert res.status_code == 200, res.text
    body = res.json()["user"]
    assert body["username"] == "cov-ldaplogin"
    assert body["role"] == "editor"
    assert body["email"] == "ll@example.com"
    assert body["display_name"] == "LDAP Login"
    assert "token" in res.cookies
    assert seen == [("cov-ldaplogin", "dirpw")]


@pytest.mark.asyncio
async def test_login_ldap_not_consulted_when_local_password_ok(client, db, monkeypatch):
    from app.auth import hash_password

    await db.execute(
        "INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'editor')",
        ("cov-local-pw", hash_password("localpw")),
    )
    await db.commit()
    monkeypatch.setattr(settings, "LDAP_ENABLED", True)

    async def boom(username, password):  # pragma: no cover - must not run
        raise AssertionError("LDAP should not be consulted")

    monkeypatch.setattr(ldap_auth, "authenticate", boom)
    res = await client.post(
        "/api/auth/login", json={"username": "cov-local-pw", "password": "localpw"}
    )
    assert res.status_code == 200
    assert res.json()["user"]["username"] == "cov-local-pw"


@pytest.mark.asyncio
async def test_login_ldap_config_error_is_generic_401(client, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_ENABLED", True)

    async def broken(username, password):
        raise LdapError("LDAP_SERVER is empty")

    monkeypatch.setattr(ldap_auth, "authenticate", broken)
    res = await client.post("/api/auth/login", json={"username": "nobody", "password": "x"})
    assert res.status_code == 401
    assert res.json()["detail"] == "Invalid credentials"


@pytest.mark.asyncio
async def test_login_ldap_takeover_guard_returns_403(client, db, monkeypatch):
    monkeypatch.setattr(settings, "LDAP_ENABLED", True)
    monkeypatch.setattr(settings, "LDAP_SYNC_GROUPS", False)
    await db.execute(
        "INSERT OR IGNORE INTO users (username, password_hash, role) VALUES (?, ?, 'editor')",
        ("cov-local-owner", "$2b$12$notarealbcrypthashxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"),
    )
    await db.commit()

    async def fake_auth(username, password):
        return LdapUser(
            dn="uid=cov-intruder,dc=ex", username=username, email="", display_name="",
            groups=[],
        )

    monkeypatch.setattr(ldap_auth, "authenticate", fake_auth)
    res = await client.post(
        "/api/auth/login", json={"username": "cov-local-owner", "password": "whatever"}
    )
    assert res.status_code == 403
    assert "local account" in res.json()["detail"]
