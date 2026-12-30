from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner, require_owner_role
from app.core.timeutil import iso
from app.models import AuditLog, CustomerFeedback, User
from app.shared.audit import audit
from app.shared.settings import DEFAULT_SETTINGS, shop_settings

router = APIRouter(tags=["settings"])


class SettingsPatch(BaseModel):
    name: str | None = None
    phone: str | None = None
    address: str | None = None
    settings: dict | None = None


def _out(shop) -> dict:
    return {"id": shop.id, "name": shop.name, "slug": shop.slug, "phone": shop.phone, "address": shop.address,
            "timezone": shop.timezone, "currency": shop.currency, "settings": shop_settings(shop),
            "template_keys": list(DEFAULT_SETTINGS["templates"])}


@router.get("/settings")
def get_settings(ctx: OwnerContext = Depends(get_owner)):
    return _out(ctx.shop)


@router.patch("/settings")
def update_settings(body: SettingsPatch, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    shop = ctx.shop
    changes = body.model_dump(exclude_unset=True)
    for f in ("name", "phone", "address"):
        if f in changes and changes[f] is not None:
            setattr(shop, f, changes[f])
    if changes.get("settings") is not None:
        merged = shop_settings(shop)
        for k, v in changes["settings"].items():
            if k not in DEFAULT_SETTINGS:
                continue
            if isinstance(v, dict) and isinstance(merged.get(k), dict):
                merged[k] = {**merged[k], **{kk: vv for kk, vv in v.items() if kk in DEFAULT_SETTINGS[k]}}
            else:
                merged[k] = v
        shop.settings = merged
    audit(db, shop.id, "SETTINGS_UPDATED", "shop", shop.id, {"fields": list(changes)}, ctx.user.id)
    db.commit()
    return _out(shop)


@router.get("/audit-logs")
def audit_logs(limit: int = Query(100, le=500), offset: int = 0, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    rows = db.scalars(select(AuditLog).where(AuditLog.shop_id == ctx.shop_id).order_by(AuditLog.created_at.desc()).offset(offset).limit(limit)).all()
    users = {u.id: u.name for u in db.scalars(select(User).where(User.shop_id == ctx.shop_id))}
    return {"items": [
        {"id": a.id, "action": a.action, "entity_type": a.entity_type, "entity_id": a.entity_id, "details": a.details,
         "actor_type": a.actor_type, "actor_name": users.get(a.actor_id) if a.actor_type == "USER" else a.actor_type.title(),
         "created_at": iso(a.created_at)} for a in rows
    ]}


@router.get("/feedback")
def feedback(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    rows = db.scalars(select(CustomerFeedback).where(CustomerFeedback.shop_id == ctx.shop_id).order_by(CustomerFeedback.created_at.desc()).limit(100)).all()
    avg = round(sum(r.rating for r in rows) / len(rows), 1) if rows else None
    return {"average": avg, "items": [
        {"id": f.id, "rating": f.rating, "comment": f.comment, "customer_id": f.customer_id, "customer_name": f.customer.name,
         "created_at": iso(f.created_at)} for f in rows
    ]}
