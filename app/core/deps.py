from dataclasses import dataclass

from fastapi import Depends, Header
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.errors import AppError
from app.core.security import decode_token
from app.models import Customer, Shop, User


def _bearer(authorization: str | None) -> dict:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise AppError(401, "UNAUTHENTICATED", "Please log in")
    payload = decode_token(authorization.split(" ", 1)[1])
    if not payload:
        raise AppError(401, "UNAUTHENTICATED", "Session expired, please log in again")
    return payload


@dataclass
class OwnerContext:
    user: User
    shop: Shop

    @property
    def shop_id(self) -> str:
        return self.shop.id


def get_owner(authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> OwnerContext:
    payload = _bearer(authorization)
    if payload.get("kind") != "user":
        raise AppError(403, "FORBIDDEN", "Owner access required")
    user = db.get(User, payload["sub"])
    if not user or not user.is_active or user.shop_id != payload.get("shop_id"):
        raise AppError(401, "UNAUTHENTICATED", "Account not available")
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


def get_portal_customer(authorization: str | None = Header(default=None), db: Session = Depends(get_db)) -> CustomerContext:
    payload = _bearer(authorization)
    if payload.get("kind") != "customer":
        raise AppError(403, "FORBIDDEN", "Customer access required")
    customer = db.get(Customer, payload["sub"])
    if not customer or customer.status != "ACTIVE" or customer.shop_id != payload.get("shop_id"):
        raise AppError(401, "UNAUTHENTICATED", "Account not available")
    return CustomerContext(customer=customer, shop=db.get(Shop, customer.shop_id))
