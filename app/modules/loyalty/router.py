from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner, require_owner_role
from app.core.errors import AppError, not_found
from app.models import Customer, LoyaltyEvent, LoyaltyProgram
from app.modules.loyalty import service as svc
from app.modules.rewards.service import REWARD_TYPES
from app.shared.audit import audit

router = APIRouter(prefix="/loyalty", tags=["loyalty"])


class MilestoneIn(BaseModel):
    visit: int = Field(ge=1, le=100)
    reward: dict


class ProgramPatch(BaseModel):
    name: str | None = None
    description: str | None = None
    minimum_bill_paise: int | None = Field(default=None, ge=0)
    max_visits_per_day: int | None = Field(default=None, ge=0, le=20)
    repeat_cycle_enabled: bool | None = None
    reward_validity_days: int | None = Field(default=None, ge=0, le=730)
    milestones: list[MilestoneIn] | None = None
    is_active: bool | None = None


class AdjustIn(BaseModel):
    customer_id: str
    delta: int
    reason: str = Field(min_length=3, max_length=300)


@router.get("/programs")
def programs(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    items = db.scalars(select(LoyaltyProgram).where(LoyaltyProgram.shop_id == ctx.shop_id)).all()
    return {"items": [svc.serialize_program(db, p) for p in items]}


@router.patch("/programs/{program_id}")
def update_program(program_id: str, body: ProgramPatch, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    p = db.get(LoyaltyProgram, program_id)
    if not p or p.shop_id != ctx.shop_id:
        raise not_found("Loyalty program")
    changes = body.model_dump(exclude_unset=True)
    if "milestones" in changes:
        ms = changes["milestones"] or []
        visits = [m["visit"] for m in ms]
        if not ms or len(set(visits)) != len(visits):
            raise AppError(400, "INVALID_MILESTONES", "Add at least one milestone, each with a different visit number")
        for m in ms:
            if m["reward"].get("type") not in REWARD_TYPES:
                raise AppError(400, "INVALID_REWARD", "Each milestone needs a reward type")
        changes["milestones"] = sorted(ms, key=lambda m: m["visit"])
    before = svc.serialize_program(db, p)
    for k, v in changes.items():
        setattr(p, k, v)
    audit(db, ctx.shop_id, "LOYALTY_PROGRAM_UPDATED", "loyalty_program", p.id, {"before": before, "changes": changes}, ctx.user.id)
    db.commit()
    return svc.serialize_program(db, p)


@router.get("/accounts/{customer_id}")
def account(customer_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = db.get(Customer, customer_id)
    if not c or c.shop_id != ctx.shop_id:
        raise not_found("Customer")
    program = svc.get_program(db, ctx.shop_id)
    acc = svc.get_account(db, c, program) if program else None
    db.commit()
    return svc.progress(db, program, acc)


@router.get("/accounts/{customer_id}/events")
def events(customer_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    items = db.scalars(
        select(LoyaltyEvent).where(LoyaltyEvent.customer_id == customer_id, LoyaltyEvent.shop_id == ctx.shop_id).order_by(LoyaltyEvent.created_at.desc())
    ).all()
    return {"items": [svc.serialize_event(e) for e in items]}


@router.post("/adjustments")
def adjust(body: AdjustIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    c = db.get(Customer, body.customer_id)
    if not c or c.shop_id != ctx.shop_id or c.status != "ACTIVE":
        raise not_found("Customer")
    result = svc.manual_adjust(db, ctx.shop, c, body.delta, body.reason, ctx.user.id)
    audit(db, ctx.shop_id, "LOYALTY_ADJUSTED", "customer", c.id, {"delta": body.delta, "reason": body.reason}, ctx.user.id)
    db.commit()
    return result
