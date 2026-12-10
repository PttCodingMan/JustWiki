"""TOTP 兩步驟驗證：密鑰加密存放、驗證碼與復原碼的檢查，以及強制設定的判斷。

`user_mfa` 一列代表一位使用者的驗證器；`enabled_at` 為 NULL 時是還沒確認的綁定。
復原碼只存雜湊，用掉就刪除。
"""
import base64
import hashlib
import hmac
import logging
import math
import secrets
import time
from urllib.parse import urlsplit

import pyotp
from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from fastapi import HTTPException

from app.config import settings
from app.services import site_settings

logger = logging.getLogger(__name__)

RECOVERY_CODE_COUNT = 10
_RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_RECOVERY_GROUPS = 4
_RECOVERY_GROUP_LEN = 4
# 驗證器時鐘可能差一點，前後各容許一個 30 秒區間。
_ALLOWED_DRIFT_STEPS = 1
# 第二步的錯誤次數以帳號計算，登入、停用、重新產生復原碼共用同一份：每次密碼正確都會
# 發新的 challenge，限流又只看 IP，只靠這兩者，換 IP 重新登入或拿著別人的 session
# 就能一直猜。只放記憶體，和登入 challenge 一樣依賴單一 worker。
SECOND_FACTOR_MAX_FAILURES = 10
SECOND_FACTOR_LOCKOUT_WINDOW = 900  # seconds
SECOND_FACTOR_LOCKED = "Too many wrong codes. Please wait before trying again."
_second_factor_failures: dict[int, list[float]] = {}


def now() -> float:
    return time.time()


def _fernet() -> Fernet:
    # 從 SECRET_KEY 衍生出專用金鑰，避免同一把金鑰同時拿來簽 JWT 又拿來加密。
    key = HKDF(
        algorithm=hashes.SHA256(), length=32, salt=None, info=b"justwiki-totp-secret"
    ).derive(settings.SECRET_KEY.get_secret_value().encode())
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt_secret(secret: str) -> str:
    return _fernet().encrypt(secret.encode()).decode()


def decrypt_secret(token: str) -> str | None:
    """解不開時回傳 None：通常是 SECRET_KEY 換過，這時只剩復原碼能用。"""
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken:
        logger.warning("TOTP secret cannot be decrypted; was SECRET_KEY changed?")
        return None


def new_secret() -> str:
    return pyotp.random_base32()


def provisioning_uri(secret: str, username: str, issuer: str) -> str:
    # 帳號帶上網域，同一個人在多個站（例如正式站與 beta）綁定時驗證器裡才分得出來；
    # 不帶 port，因為標籤用 `:` 分隔 issuer 和帳號。
    host = urlsplit(settings.PUBLIC_BASE_URL).hostname
    return pyotp.TOTP(secret).provisioning_uri(name=f"{username}@{host}", issuer_name=issuer)


def _matching_step(secret: str, code: str) -> int | None:
    totp = pyotp.TOTP(secret)
    current = int(now()) // totp.interval
    for step in range(current - _ALLOWED_DRIFT_STEPS, current + _ALLOWED_DRIFT_STEPS + 1):
        if hmac.compare_digest(totp.at(step * totp.interval), code):
            return step
    return None


def _is_totp_code(code: str) -> bool:
    return len(code) == 6 and code.isdigit()


def generate_recovery_codes() -> list[str]:
    def one() -> str:
        groups = (
            "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(_RECOVERY_GROUP_LEN))
            for _ in range(_RECOVERY_GROUPS)
        )
        return "-".join(groups)

    return [one() for _ in range(RECOVERY_CODE_COUNT)]


def _hash_recovery_code(code: str) -> str:
    # 復原碼本身有 80 bits 的隨機性，和 API token 一樣用 SHA-256 就夠。
    normalized = code.replace("-", "").replace(" ", "").upper()
    return hashlib.sha256(normalized.encode()).hexdigest()


async def is_enabled(db, user_id: int) -> bool:
    rows = await db.execute_fetchall(
        "SELECT 1 FROM user_mfa WHERE user_id = ? AND enabled_at IS NOT NULL", (user_id,)
    )
    return bool(rows)


async def recovery_codes_remaining(db, user_id: int) -> int:
    rows = await db.execute_fetchall(
        "SELECT COUNT(*) AS n FROM mfa_recovery_codes WHERE user_id = ?", (user_id,)
    )
    return rows[0]["n"]


async def start_setup(db, user_id: int) -> str:
    """建立（或換掉）還沒確認的綁定，回傳新密鑰。呼叫端要包在 write_transaction 裡。"""
    secret = new_secret()
    await db.execute(
        """INSERT INTO user_mfa (user_id, secret_enc) VALUES (?, ?)
           ON CONFLICT(user_id) DO UPDATE SET secret_enc = excluded.secret_enc,
                                              enabled_at = NULL, last_step = 0""",
        (user_id, encrypt_secret(secret)),
    )
    return secret


async def _consume_totp(db, user_id: int, code: str, *, enabled: bool) -> bool:
    rows = await db.execute_fetchall(
        "SELECT secret_enc FROM user_mfa WHERE user_id = ? AND enabled_at IS "
        + ("NOT NULL" if enabled else "NULL"),
        (user_id,),
    )
    if not rows:
        return False
    secret = decrypt_secret(rows[0]["secret_enc"])
    if secret is None:
        return False
    step = _matching_step(secret, code)
    if step is None:
        return False
    # 只接受比上次用過的更新的區間，同一組驗證碼不能用第二次；用條件式 UPDATE 讓並發的兩個請求只有一個成功。
    cursor = await db.execute(
        "UPDATE user_mfa SET last_step = ? WHERE user_id = ? AND last_step < ?",
        (step, user_id, step),
    )
    return cursor.rowcount == 1


async def _consume_recovery_code(db, user_id: int, code: str) -> bool:
    if not await is_enabled(db, user_id):
        return False
    cursor = await db.execute(
        "DELETE FROM mfa_recovery_codes WHERE user_id = ? AND code_hash = ?",
        (user_id, _hash_recovery_code(code)),
    )
    return cursor.rowcount == 1


def _recent_second_factor_failures(user_id: int) -> list[float]:
    current = now()
    recent = [
        t for t in _second_factor_failures.pop(user_id, [])
        if current - t < SECOND_FACTOR_LOCKOUT_WINDOW
    ]
    if recent:
        _second_factor_failures[user_id] = recent
    return recent


async def verify_second_factor(db, user_id: int, code: str) -> bool:
    """檢查已啟用 MFA 的使用者輸入的驗證碼或復原碼，通過就把它用掉。

    時間窗內錯太多次就回 429，正確碼也拒絕。呼叫端要包在 write_transaction 裡：
    寫入鎖讓同時送出的猜測依序檢查與記錄，否則會全部趕在第一次失敗被記下前通過。"""
    failures = _recent_second_factor_failures(user_id)
    if len(failures) >= SECOND_FACTOR_MAX_FAILURES:
        logger.warning("second factor locked user_id=%s", user_id)
        retry_after = math.ceil(SECOND_FACTOR_LOCKOUT_WINDOW - (now() - failures[0]))
        raise HTTPException(
            status_code=429,
            detail=SECOND_FACTOR_LOCKED,
            headers={"Retry-After": str(max(retry_after, 1))},
        )
    code = code.strip().replace(" ", "")
    if _is_totp_code(code):
        passed = await _consume_totp(db, user_id, code, enabled=True)
    else:
        passed = await _consume_recovery_code(db, user_id, code)
    if passed:
        _second_factor_failures.pop(user_id, None)
    else:
        _second_factor_failures.setdefault(user_id, []).append(now())
    return passed


async def replace_recovery_codes(db, user_id: int) -> list[str]:
    codes = generate_recovery_codes()
    await db.execute("DELETE FROM mfa_recovery_codes WHERE user_id = ?", (user_id,))
    await db.executemany(
        "INSERT INTO mfa_recovery_codes (user_id, code_hash) VALUES (?, ?)",
        [(user_id, _hash_recovery_code(c)) for c in codes],
    )
    return codes


async def confirm_setup(db, user_id: int, code: str) -> list[str] | None:
    """用待確認密鑰算出的驗證碼啟用 MFA，回傳新的復原碼；驗證碼不對回傳 None。
    呼叫端要包在 write_transaction 裡。"""
    code = code.strip().replace(" ", "")
    if not _is_totp_code(code) or not await _consume_totp(db, user_id, code, enabled=False):
        return None
    await db.execute(
        "UPDATE user_mfa SET enabled_at = CURRENT_TIMESTAMP WHERE user_id = ?", (user_id,)
    )
    return await replace_recovery_codes(db, user_id)


async def remove(db, user_id: int) -> None:
    await db.execute("DELETE FROM user_mfa WHERE user_id = ?", (user_id,))
    await db.execute("DELETE FROM mfa_recovery_codes WHERE user_id = ?", (user_id,))


async def required_for_role(role: str) -> bool:
    level = await site_settings.get_choice("mfa_enforcement")
    return level == "all" or (level == "admins" and role == "admin")


async def enrollment_required(db, user: dict) -> bool:
    """站台強制這個角色使用 MFA，但使用者還沒綁定。"""
    return await required_for_role(user["role"]) and not await is_enabled(db, user["id"])
