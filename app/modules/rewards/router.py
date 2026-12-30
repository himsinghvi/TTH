from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner, require_owner_role
from app.core.errors import AppError, not_found
from app.models import Customer, Reward
from app.modules.rewards.service import REWARD_TYPES, expire_rewards, issue_reward, serialize_reward
from app.shared.audit import audit
from app.shared.notify import customer_message

router = APIRouter(prefix="/rewards", tags=["rewards"])


class RevokeIn(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


class GrantIn(BaseModel):
    customer_id: str
    reward: dict
    reason: str = Field(min_length=3, max_length=300)


@router.get("")
def list_rewards(
    status: str | None = None,
    q: str | None = None,
    limit: int = Query(100, le=500),
    offset: int = 0,
    ctx: OwnerContext = Depends(get_owner),
    db: Session = Depends(get_db),
):
    expire_rewards(db, ctx.shop_id)
    db.commit()
    query = select(Reward).join(Customer, Customer.id == Reward.customer_id).where(Reward.shop_id == ctx.shop_id)
    if status and status != "ALL":
        query = query.where(Reward.status == status)
    if q:
        term = f"%{q.strip().lower()}%"
        query = query.where(or_(func.lower(Customer.name).like(term), Customer.phone.like(term), func.lower(Reward.name).like(term)))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    items = db.scalars(query.order_by(Reward.earned_at.desc()).offset(offset).limit(limit)).all()
    counts = dict(db.execute(select(Reward.status, func.count(Reward.id)).where(Reward.shop_id == ctx.shop_id).group_by(Reward.status)).all())
    return {"items": [serialize_reward(r) for r in items], "total": total, "counts": counts}


@router.get("/eligible/{customer_id}")
def eligible(customer_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    expire_rewards(db, ctx.shop_id)
    db.commit()
    items = db.scalars(select(Reward).where(Reward.shop_id == ctx.shop_id, Reward.customer_id == customer_id, Reward.status == "AVAILABLE")).all()
    return {"items": [serialize_reward(r) for r in items]}


@router.get("/{reward_id}")
def get_reward(reward_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    r = db.get(Reward, reward_id)
    if not r or r.shop_id != ctx.shop_id:
        raise not_found("Reward")
    return serialize_reward(r)


@router.post("/{reward_id}/revoke")
def revoke(reward_id: str, body: RevokeIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    r = db.get(Reward, reward_id)
    if not r or r.shop_id != ctx.shop_id:
        raise not_found("Reward")
    if r.status != "AVAILABLE":
        raise AppError(400, "NOT_REVOCABLE", f"Only available rewards can be revoked (this one is {r.status.lower()})")
    r.status = "REVOKED"
    r.revoked_reason = body.reason
    audit(db, ctx.shop_id, "REWARD_REVOKED", "reward", r.id, {"reason": body.reason, "name": r.name}, ctx.user.id)
    db.commit()
    return serialize_reward(r)


@router.post("/grant")
def grant(body: GrantIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    c = db.get(Customer, body.customer_id)
    if not c or c.shop_id != ctx.shop_id or c.status != "ACTIVE":
        raise not_found("Customer")
    if body.reward.get("type") not in REWARD_TYPES:
        raise AppError(400, "INVALID_REWARD", "Choose a reward type")
    r = issue_reward(db, ctx.shop, c, body.reward, "MANUAL", description=body.reason)
    if not r:
        raise AppError(400, "INVALID_REWARD", "Could not create this reward")
    customer_message(db, ctx.shop, c, "REWARD_READY", {"reward": r.name}, dedupe_key=f"reward:{r.id}")
    audit(db, ctx.shop_id, "REWARD_GRANTED", "reward", r.id, {"reason": body.reason, "name": r.name}, ctx.user.id)
    db.commit()
    return serialize_reward(r)
