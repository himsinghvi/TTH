from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner
from app.core.errors import AppError
from app.core.security import create_token, hash_password, verify_password
from app.core.timeutil import iso, utcnow
from app.models import User
from app.shared.audit import audit

router = APIRouter(prefix="/auth", tags=["auth"])
settings = get_settings()


class LoginIn(BaseModel):
    email: str
    password: str


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8)


def _user_out(user: User, shop) -> dict:
    return {
        "user_id": user.id, "shop_id": user.shop_id, "name": user.name, "email": user.email, "role": user.role,
        "shop_name": shop.name if shop else None, "last_login_at": iso(user.last_login_at),
    }


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.strip().lower()))
    if not user or not user.is_active or not verify_password(body.password, user.password_hash):
        raise AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect")
    user.last_login_at = utcnow()
    audit(db, user.shop_id, "LOGIN", "user", user.id, actor_id=user.id)
    db.commit()
    from app.models import Shop

    token = create_token(user.id, user.shop_id, "user", settings.ACCESS_TOKEN_EXPIRE_MINUTES, {"role": user.role})
    return {"success": True, "access_token": token, "data": _user_out(user, db.get(Shop, user.shop_id))}


@router.post("/logout")
def logout(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    audit(db, ctx.shop_id, "LOGOUT", "user", ctx.user.id, actor_id=ctx.user.id)
    db.commit()
    return {"success": True}


@router.post("/refresh")
def refresh(ctx: OwnerContext = Depends(get_owner)):
    token = create_token(ctx.user.id, ctx.shop_id, "user", settings.ACCESS_TOKEN_EXPIRE_MINUTES, {"role": ctx.user.role})
    return {"success": True, "access_token": token}


@router.get("/me")
def me(ctx: OwnerContext = Depends(get_owner)):
    return _user_out(ctx.user, ctx.shop)


@router.post("/change-password")
def change_password(body: ChangePasswordIn, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, ctx.user.password_hash):
        raise AppError(400, "INVALID_PASSWORD", "Current password is incorrect")
    ctx.user.password_hash = hash_password(body.new_password)
    audit(db, ctx.shop_id, "PASSWORD_CHANGED", "user", ctx.user.id, actor_id=ctx.user.id)
    db.commit()
    return {"success": True}
