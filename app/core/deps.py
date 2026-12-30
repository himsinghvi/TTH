import time
from dataclasses import dataclass
from datetime import timedelta

from fastapi import Depends, Header, Response
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.errors import AppError
from app.core.security import create_token, decode_token
from app.models import Customer, Shop, User

settings = get_settings()
SESSION_TOKEN_HEADER = "X-Session-Token"
RENEW_AFTER = timedelta(days=1)


def _bearer(authorization: str | None) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AppError(401, "UNAUTHENTICATED", "Please log in")
    payload = decode_token(authorization.split(" ", 1)[1])
    if not payload:
        raise AppError(401, "UNAUTHENTICATED", "Session expired, please log in again")
    return payload


def _renew_if_old(response: Response, payload: dict, minutes: int, extra: dict | None = None) -> None:
    """Sliding session: a token older than a day gets a fresh one, so a device in regular use stays signed in."""
    issued = payload.get("iat")
    if issued is None or time.time() - issued > RENEW_AFTER.total_seconds():
        response.headers[SESSION_TOKEN_HEADER] = create_token(payload["sub"], payload["shop_id"], payload["kind"], minutes, extra)


@dataclass
class OwnerContext:
    user: User
    shop: Shop

    @property
    def shop_id(self) -> str:
        return self.shop.id


def get_owner(response: Response, authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> OwnerContext:
    payload = _bearer(authorization)
    if payload.get("kind") != "user":
        raise AppError(403, "FORBIDDEN", "Owner access required")
    user = db.get(User, payload["sub"])
    if not user or not user.is_active or user.shop_id != payload.get("shop_id"):
        raise AppError(401, "UNAUTHENTICATED", "Account not available")
    _renew_if_old(response, payload, settings.ACCESS_TOKEN_EXPIRE_MINUTES, {"role": user.role})
    shop = db.get(Shop, user.shop_id)
    return OwnerContext(user=user, shop=shop)


def require_owner_role(ctx: OwnerContext = Depends(get_owner)) -> OwnerContext:
    if ctx.user.role != "OWNER":
        raise AppError(403, "FORBIDDEN", "Only the owner can do this")
    return ctx


@dataclass
class CustomerContext:
    customer: Customer
    shop: Shop


def get_portal_customer(response: Response, authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> CustomerContext:
    payload = _bearer(authorization)
    if payload.get("kind") != "customer":
        raise AppError(403, "FORBIDDEN", "Customer access required")
    customer = db.get(Customer, payload["sub"])
    if not customer or customer.status != "ACTIVE" or customer.shop_id != payload.get("shop_id"):
        raise AppError(401, "UNAUTHENTICATED", "Account not available")
    _renew_if_old(response, payload, settings.CUSTOMER_TOKEN_EXPIRE_MINUTES)
    return CustomerContext(customer=customer, shop=db.get(Shop, customer.shop_id))
