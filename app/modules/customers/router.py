from datetime import date

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner, require_owner_role
from app.core.errors import AppError, not_found
from app.core.timeutil import iso, utcnow
from app.models import (
    CampaignParticipant,
    Campaign,
    Coupon,
    Customer,
    CustomerFeedback,
    LoyaltyEvent,
    Referral,
    Reward,
    Transaction,
)
from app.modules.billing.service import receipt
from app.modules.campaigns.service import ensure_birthday_rewards
from app.modules.customers import service as svc
from app.modules.loyalty import service as loyalty
from app.modules.rewards.service import expire_rewards, serialize_reward
from app.shared.audit import audit
from app.shared.notify import whatsapp_link
from app.shared.settings import shop_settings

router = APIRouter(prefix="/customers", tags=["customers"])


class CustomerIn(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    phone: str
    date_of_birth: date | None = None
    preferred_product_id: str | None = None
    whatsapp_opt_in: bool = False
    referral_code: str | None = None
    notes: str | None = None


class CustomerPatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=150)
    phone: str | None = None
    date_of_birth: date | None = None
    preferred_product_id: str | None = None
    whatsapp_opt_in: bool | None = None
    notes: str | None = None


class LookupPhoneIn(BaseModel):
    phone: str


class LookupQrIn(BaseModel):
    token: str


def _get(db: Session, ctx: OwnerContext, customer_id: str) -> Customer:
    c = db.get(Customer, customer_id)
    if not c or c.shop_id != ctx.shop_id or c.status == "DELETED":
        raise not_found("Customer")
    return c


def summary(db: Session, ctx: OwnerContext, c: Customer) -> dict:
    """Compact profile used by POS: identity, loyalty progress and available rewards."""
    expire_rewards(db, ctx.shop_id)
    ensure_birthday_rewards(db, ctx.shop, c)
    db.commit()
    stats, segs = svc.customer_segments(db, ctx.shop, c)
    program = loyalty.get_program(db, ctx.shop_id)
    account = loyalty.get_account(db, c, program) if program else None
    rewards = db.scalars(select(Reward).where(Reward.customer_id == c.id, Reward.status == "AVAILABLE").order_by(Reward.earned_at)).all()
    qr = svc.active_qr(db, c.id)
    refs = svc.referral_counts(db, ctx.shop_id, [c.id]).get(c.id)
    db.commit()
    return {
        **svc.serialize_customer(c, stats, segs, referrals=refs),
        "loyalty": loyalty.progress(db, program, account),
        "available_rewards": [serialize_reward(r) for r in rewards],
        "qr_token": qr.token if qr else None,
    }


@router.get("")
def list_customers(
    q: str | None = None,
    segment: str | None = None,
    sort: str = "recent",
    limit: int = Query(50, le=500),
    offset: int = 0,
    ctx: OwnerContext = Depends(get_owner),
    db: Session = Depends(get_db),
):
    query = select(Customer).where(Customer.shop_id == ctx.shop_id, Customer.status == "ACTIVE")
    if q:
        term = f"%{q.strip().lower()}%"
        query = query.where(or_(func.lower(Customer.name).like(term), Customer.phone.like(term), func.lower(Customer.customer_code).like(term)))
    customers = db.scalars(query).all()
    settings = shop_settings(ctx.shop)
    all_stats = svc.customer_stats(db, ctx.shop_id)
    champ = svc.champion_threshold(all_stats)
    refs = svc.referral_counts(db, ctx.shop_id)
    rows = []
    counts: dict[str, int] = {}
    for c in customers:
        st = all_stats.get(c.id, svc.EMPTY_STATS)
        segs = svc.segments_for(st, settings, champ)
        for s in segs:
            counts[s] = counts.get(s, 0) + 1
        if segment and segment != "ALL" and segment not in segs:
            continue
        rows.append(svc.serialize_customer(c, st, segs, referrals=refs.get(c.id)))
    keyfn = {
        "recent": lambda r: r["created_at"] or "",
        "last_visit": lambda r: r["stats"]["last_visit_at"] or "",
        "visits": lambda r: r["stats"]["transactions"],
        "spend": lambda r: r["stats"]["total_spend_paise"],
        "referrals": lambda r: (r["referral_counts"]["total"], r["referral_counts"]["completed"]),
        "name": lambda r: r["name"].lower(),
    }.get(sort)
    if keyfn:
        rows.sort(key=keyfn, reverse=sort != "name")
    return {"items": rows[offset: offset + limit], "total": len(rows), "segment_counts": counts, "segment_labels": svc.SEGMENT_LABELS}


@router.post("")
def create_customer(body: CustomerIn, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c, created = svc.create_customer(
        db, ctx.shop, name=body.name, phone=body.phone, date_of_birth=body.date_of_birth,
        preferred_product_id=body.preferred_product_id, whatsapp_opt_in=body.whatsapp_opt_in,
        consent_source="COUNTER", referral_code=body.referral_code, notes=body.notes, actor_id=ctx.user.id,
    )
    db.commit()
    return {"created": created, "customer": summary(db, ctx, c)}


@router.post("/lookup-phone")
def lookup_phone(body: LookupPhoneIn, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    phone = svc.normalize_phone(body.phone)
    c = svc.find_by_phone(db, ctx.shop_id, phone)
    return {"found": bool(c), "customer": summary(db, ctx, c) if c else None}


@router.post("/lookup-qr")
def lookup_qr(body: LookupQrIn, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = svc.find_by_qr(db, ctx.shop_id, body.token)
    if not c:
        raise AppError(404, "QR_NOT_FOUND", "This QR code is not a TTH loyalty card")
    return {"found": True, "customer": summary(db, ctx, c)}


@router.get("/{customer_id}")
def get_customer(customer_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = _get(db, ctx, customer_id)
    base = summary(db, ctx, c)
    rewards = db.scalars(select(Reward).where(Reward.customer_id == c.id).order_by(Reward.earned_at.desc())).all()
    participations = db.execute(
        select(CampaignParticipant, Campaign).join(Campaign, Campaign.id == CampaignParticipant.campaign_id)
        .where(CampaignParticipant.customer_id == c.id).order_by(CampaignParticipant.joined_at.desc())
    ).all()
    referred_by = db.scalar(select(Referral).where(Referral.referred_id == c.id))
    referrals = db.scalars(select(Referral).where(Referral.referrer_id == c.id).order_by(Referral.created_at.desc())).all()
    coupons = db.scalars(select(Coupon).where(Coupon.customer_id == c.id).order_by(Coupon.created_at.desc())).all()
    feedback = db.scalars(select(CustomerFeedback).where(CustomerFeedback.customer_id == c.id).order_by(CustomerFeedback.created_at.desc()).limit(10)).all()
    return {
        **base,
        "favourite_products": svc.favourite_products(db, c.id),
        "rewards": [serialize_reward(r) for r in rewards],
        "campaigns": [
            {"campaign_id": camp.id, "name": camp.name, "campaign_type": camp.campaign_type, "status": camp.status,
             "visits": p.visits, "joined_at": iso(p.joined_at)}
            for p, camp in participations
        ],
        "referred_by": {"id": referred_by.referrer.id, "name": referred_by.referrer.name, "status": referred_by.status} if referred_by else None,
        "referrals": [
            {"id": r.referred.id, "name": r.referred.name, "status": r.status, "created_at": iso(r.created_at)} for r in referrals
        ],
        "draw_entries": [{"code": cp.code, "status": cp.status, "campaign_id": cp.campaign_id, "created_at": iso(cp.created_at)} for cp in coupons],
        "feedback": [{"rating": f.rating, "comment": f.comment, "created_at": iso(f.created_at)} for f in feedback],
        "whatsapp_link": whatsapp_link(c.phone, f"Hi {c.name.split(' ')[0]}, greetings from {ctx.shop.name}!"),
    }


@router.patch("/{customer_id}")
def update_customer(customer_id: str, body: CustomerPatch, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = _get(db, ctx, customer_id)
    changes = body.model_dump(exclude_unset=True)
    if "phone" in changes and changes["phone"]:
        phone = svc.normalize_phone(changes["phone"])
        dup = db.scalar(select(Customer).where(Customer.shop_id == ctx.shop_id, Customer.phone == phone, Customer.id != c.id))
        if dup:
            raise AppError(409, "DUPLICATE_PHONE", f"This number already belongs to {dup.name} ({dup.customer_code})")
        c.phone = phone
        c.referral_code = phone
    if changes.get("name"):
        c.name = " ".join(changes["name"].split())
    for f in ("date_of_birth", "preferred_product_id", "notes"):
        if f in changes:
            setattr(c, f, changes[f] or None)
    if "whatsapp_opt_in" in changes and changes["whatsapp_opt_in"] != c.whatsapp_opt_in:
        c.whatsapp_opt_in = bool(changes["whatsapp_opt_in"])
        c.consent_at = utcnow()
        c.consent_source = "COUNTER" if c.whatsapp_opt_in else "OPT_OUT_COUNTER"
    audit(db, ctx.shop_id, "CUSTOMER_UPDATED", "customer", c.id, {"fields": list(changes)}, ctx.user.id)
    db.commit()
    return summary(db, ctx, c)


@router.delete("/{customer_id}")
def delete_customer(customer_id: str, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    """Anonymises personal data on request; sales history is kept for accounting."""
    c = _get(db, ctx, customer_id)
    c.status = "DELETED"
    c.name = "Deleted customer"
    c.phone = f"del-{c.id[:12]}"
    c.referral_code = c.phone
    c.date_of_birth = None
    c.notes = None
    c.whatsapp_opt_in = False
    for qr in db.scalars(select(svc.CustomerQRCode).where(svc.CustomerQRCode.customer_id == c.id, svc.CustomerQRCode.is_active.is_(True))):
        qr.is_active = False
        qr.revoked_at = utcnow()
    for r in db.scalars(select(Reward).where(Reward.customer_id == c.id, Reward.status == "AVAILABLE")):
        r.status = "REVOKED"
        r.revoked_reason = "Customer data deleted"
    audit(db, ctx.shop_id, "CUSTOMER_DELETED", "customer", c.id, {"code": c.customer_code}, ctx.user.id)
    db.commit()
    return {"success": True}


@router.get("/{customer_id}/transactions")
def customer_transactions(customer_id: str, limit: int = Query(50, le=200), ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = _get(db, ctx, customer_id)
    txns = db.scalars(select(Transaction).where(Transaction.customer_id == c.id).order_by(Transaction.completed_at.desc()).limit(limit)).all()
    return {"items": [receipt(db, t) for t in txns]}


@router.get("/{customer_id}/loyalty")
def customer_loyalty(customer_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = _get(db, ctx, customer_id)
    program = loyalty.get_program(db, ctx.shop_id)
    account = loyalty.get_account(db, c, program) if program else None
    events = db.scalars(select(LoyaltyEvent).where(LoyaltyEvent.customer_id == c.id).order_by(LoyaltyEvent.created_at.desc()).limit(200)).all()
    db.commit()
    return {"progress": loyalty.progress(db, program, account), "events": [loyalty.serialize_event(e) for e in events]}


@router.get("/{customer_id}/rewards")
def customer_rewards(customer_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = _get(db, ctx, customer_id)
    expire_rewards(db, ctx.shop_id)
    db.commit()
    rewards = db.scalars(select(Reward).where(Reward.customer_id == c.id).order_by(Reward.earned_at.desc())).all()
    return {"items": [serialize_reward(r) for r in rewards]}


@router.post("/{customer_id}/qr/regenerate")
def regenerate_qr(customer_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = _get(db, ctx, customer_id)
    qr = svc.issue_qr(db, c)
    audit(db, ctx.shop_id, "QR_REGENERATED", "customer", c.id, actor_id=ctx.user.id)
    db.commit()
    return {"qr_token": qr.token}
