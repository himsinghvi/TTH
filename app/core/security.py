import hashlib
import secrets
import string
from datetime import timedelta

import bcrypt
import jwt

from app.core.config import get_settings
from app.core.timeutil import utcnow

settings = get_settings()
ALGORITHM = "HS256"


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), password_hash.encode())
    except ValueError:
        return False


def create_token(subject: str, shop_id: str, kind: str, minutes: int, extra: dict | None = None) -> str:
    now = utcnow()
    payload = {"sub": subject, "shop_id": shop_id, "kind": kind, "iat": now, "exp": now + timedelta(minutes=minutes)}
    if extra:
        payload.update(extra)
    return jwt.encode(payload, settings.JWT_SECRET, algorithm=ALGORITHM)


def decode_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, settings.JWT_SECRET, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None


def random_token(nbytes: int = 18) -> str:
    return secrets.token_urlsafe(nbytes)


def random_code(length: int = 6, alphabet: str = string.ascii_uppercase + string.digits) -> str:
    alphabet = alphabet.replace("O", "").replace("0", "").replace("I", "").replace("1", "")
    return "".join(secrets.choice(alphabet) for _ in range(length))


def random_otp() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()
