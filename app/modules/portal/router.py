"""Customer-facing API: OTP / card-link login, stamp card, rewards, visits, offers, profile."""

from datetime import date, timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db
from app.core.deps import CustomerContext, get_portal_customer
from app.core.errors import AppError
from app.core.security import create_token, decode_token, random_otp, sha256
from app.core.timeutil import iso, utcnow
from app.models import (
    Campaign,
    CampaignEvent,
    Coupon,
    CustomerFeedback,
    CustomerQRCode,
    Notification,
    OtpCode,
    Product,
    ProductCategory,
    Referral,
    Reward,
    Shop,
    Transaction,
)
from app.modules.campaigns import service as campaigns
from app.modules.customers import service as csvc
from app.modules.loyalty import service as loyalty
from app.modules.rewards.service import expire_rewards, serialize_reward
from app.shared.audit import audit
from app.shared.notify import owner_alert

router = APIRouter(prefix="/portal", tags=["customer portal"])
settings = get_settings()


class PhoneIn(BaseModel):
    phone: str


class VerifyIn(BaseModel):
    phone: str
    code: str = Field(min_length=4, max_length=8)


class CardIn(BaseModel):
    token: str


class RegisterIn(BaseModel):
    registration_token: str
    name: str = Field(min_length=2, max_length=150)
    date_of_birth: date | None = None
    preferred_product_id: str | None = None
    whatsapp_opt_in: bool = False
    referral_code: str | None = None


class ProfilePatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=150)
    date_of_birth: date | None = None
    preferred_product_id: str | None = None
    whatsapp_opt_in: bool | None = None


class EntryIn(BaseModel):
    text: str = Field(min_length=2, max_length=500)


class FeedbackIn(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=1000)


def _shop(db: Session) -> Shop:
    shop = db.scalar(select(Shop).where(Shop.status == "ACTIVE").order_by(Shop.created_at))
    if not shop:
        raise AppError(503, "NO_SHOP", "Shop is not configured yet")
    return shop


def _customer_token(c) -> str:
    return create_token(c.id, c.shop_id, "customer", settings.CUSTOMER_TOKEN_EXPIRE_MINUTES)


# --------------------------------------------------------------------------- public


@router.get("/shop")
def shop_info(db: Session = Depends(get_db)):
    shop = _shop(db)
    from app.shared.settings import shop_settings

    s = shop_settings(shop)
    return {"name": shop.name, "tagline": s["tagline"], "phone": shop.phone, "address": shop.address, "public_url": s["public_url"]}


@router.get("/menu")
def menu(db: Session = Depends(get_db)):
    shop = _shop(db)
    cats = {c.id: c.name for c in db.scalars(select(ProductCategory).where(ProductCategory.shop_id == shop.id))}
    items = db.scalars(select(Product).where(Product.shop_id == shop.id, Product.is_active.is_(True)).order_by(Product.display_order)).all()
    return {"items": [{"id": p.id, "name": p.name, "category": cats.get(p.category_id), "price_paise": p.selling_price_paise, "emoji": p.emoji} for p in items]}


@router.get("/offers/public")
def public_offers(db: Session = Depends(get_db)):
    shop = _shop(db)
    campaigns.refresh_statuses(db, shop.id)
    db.commit()
    return {"items": [_offer(db, c) for c in campaigns.active_campaigns(db, shop.id) if c.audience_type == "ALL"]}


@router.post("/auth/request-otp")
def request_otp(body: PhoneIn, db: Session = Depends(get_db)):
    shop = _shop(db)
    phone = csvc.normalize_phone(body.phone)
    recent = db.scalar(select(func.count(OtpCode.id)).where(OtpCode.phone == phone, OtpCode.created_at >= utcnow() - timedelta(minutes=15)))
    if recent and recent >= 5:
        raise AppError(429, "TOO_MANY_REQUESTS", "Too many attempts. Please try again in a few minutes.")
    code = random_otp()
    db.add(OtpCode(shop_id=shop.id, phone=phone, code_hash=sha256(f"{phone}:{code}"),
                   expires_at=utcnow() + timedelta(minutes=settings.OTP_EXPIRE_MINUTES)))
    db.commit()
    exists = csvc.find_by_phone(db, shop.id, phone) is not None
    out = {"sent": True, "is_registered": exists, "expires_in_minutes": settings.OTP_EXPIRE_MINUTES}
    if settings.DEMO_OTP:
        out["demo_code"] = code
    return out


@router.post("/auth/verify-otp")
def verify_otp(body: VerifyIn, db: Session = Depends(get_db)):
    shop = _shop(db)
    phone = csvc.normalize_phone(body.phone)
    otp = db.scalar(select(OtpCode).where(OtpCode.phone == phone, OtpCode.used_at.is_(None)).order_by(OtpCode.created_at.desc()))
    if not otp or otp.expires_at < utcnow():
        raise AppError(400, "OTP_EXPIRED", "Code expired. Please request a new one.")
    if otp.attempts >= 5:
        raise AppError(429, "TOO_MANY_ATTEMPTS", "Too many wrong attempts. Request a new code.")
    if otp.code_hash != sha256(f"{phone}:{body.code.strip()}"):
        otp.attempts += 1
        db.commit()
        raise AppError(400, "OTP_INVALID", "That code is not correct")
    otp.used_at = utcnow()
    db.commit()
    c = csvc.find_by_phone(db, shop.id, phone)
    if c:
        audit(db, shop.id, "PORTAL_LOGIN", "customer", c.id, {"method": "OTP"}, c.id, "CUSTOMER")
        db.commit()
        return {"registered": True, "access_token": _customer_token(c)}
    return {"registered": False, "registration_token": create_token(phone, shop.id, "registration", 30)}


@router.post("/auth/register")
def register(body: RegisterIn, db: Session = Depends(get_db)):
    payload = decode_token(body.registration_token)
    if not payload or payload.get("kind") != "registration":
        raise AppError(400, "REGISTRATION_EXPIRED", "Please verify your number again")
    shop = db.get(Shop, payload["shop_id"])
    c, _ = csvc.create_customer(
        db, shop, name=body.name, phone=payload["sub"], date_of_birth=body.date_of_birth,
        preferred_product_id=body.preferred_product_id, whatsapp_opt_in=body.whatsapp_opt_in,
        consent_source="PORTAL", referral_code=body.referral_code, source="SELF", actor_id=None, actor_type="CUSTOMER",
    )
    owner_alert(db, shop.id, "NEW_CUSTOMER", "New customer joined online", f"{c.name} ({c.customer_code}) registered from the customer app.",
                customer_id=c.id, link=f"/admin/customers/{c.id}")
    db.commit()
    return {"access_token": _customer_token(c)}


@router.post("/auth/card")
def card_login(body: CardIn, db: Session = Depends(get_db)):
    token = body.token.strip().rstrip("/").split("/")[-1]
    qr = db.scalar(select(CustomerQRCode).where(CustomerQRCode.token == token))
    if not qr or not qr.is_active:
        raise AppError(400, "INVALID_CARD", "This card link is not valid any more. Log in with your mobile number.")
    from app.models import Customer

    c = db.get(Customer, qr.customer_id)
    if not c or c.status != "ACTIVE":
        raise AppError(400, "INVALID_CARD", "This card is not active")
    return {"access_token": _customer_token(c)}


# --------------------------------------------------------------------------- authenticated


def _offer(db: Session, c: Campaign) -> dict:
    return {
        "id": c.id, "name": c.name, "description": c.description, "summary": campaigns.describe_campaign(db, c),
        "campaign_type": c.campaign_type, "end_at": iso(c.end_at), "prompt": (c.rules or {}).get("prompt"),
        "time_window": (c.rules or {}).get("time_window"),
    }


@router.get("/me")
def me(ctx: CustomerContext = Depends(get_portal_customer), db: Session = Depends(get_db)):
    c, shop = ctx.customer, ctx.shop
    expire_rewards(db, shop.id)
    campaigns.refresh_statuses(db, shop.id)
    campaigns.ensure_birthday_rewards(db, shop, c)
    program = loyalty.get_program(db, shop.id)
    account = loyalty.get_account(db, c, program) if program else None
    db.commit()
    stats, segs = csvc.customer_segments(db, shop, c)
    qr = csvc.active_qr(db, c.id)
    rewards = db.scalars(select(Reward).where(Reward.customer_id == c.id, Reward.status == "AVAILABLE").order_by(Reward.expires_at)).all()
    messages = db.scalars(select(Notification).where(Notification.customer_id == c.id, Notification.audience == "CUSTOMER",
                                                     Notification.channel == "IN_APP").order_by(Notification.created_at.desc()).limit(10)).all()
    refs = csvc.referral_counts(db, shop.id, [c.id]).get(c.id, csvc.NO_REFERRALS)
    return {
        "customer": csvc.serialize_customer(c, stats, segs),
        "shop": {"name": shop.name, "phone": shop.phone, "address": shop.address},
        "loyalty": loyalty.progress(db, program, account),
        "qr_token": qr.token if qr else None,
        "available_rewards": [serialize_reward(r) for r in rewards],
        "messages": [{"id": m.id, "title": m.title, "message": m.message, "created_at": iso(m.created_at)} for m in messages],
        "successful_referrals": refs["completed"],
        "referral_counts": refs,
    }


@router.get("/me/rewards")
def my_rewards(ctx: CustomerContext = Depends(get_portal_customer), db: Session = Depends(get_db)):
    expire_rewards(db, ctx.shop.id)
    db.commit()
    rewards = db.scalars(select(Reward).where(Reward.customer_id == ctx.customer.id).order_by(Reward.earned_at.desc())).all()
    return {"items": [serialize_reward(r) for r in rewards]}


@router.get("/me/visits")
def my_visits(ctx: CustomerContext = Depends(get_portal_customer), db: Session = Depends(get_db)):
    txns = db.scalars(select(Transaction).where(Transaction.customer_id == ctx.customer.id).order_by(Transaction.completed_at.desc()).limit(100)).all()
    return {"items": [
        {"id": t.id, "invoice_number": t.invoice_number, "completed_at": iso(t.completed_at), "total_paise": t.total_paise,
         "discount_paise": t.discount_paise, "status": t.transaction_status,
         "items": [{"name": i.product_name_snapshot, "quantity": i.quantity} for i in t.items]}
        for t in txns
    ]}


@router.get("/me/offers")
def my_offers(ctx: CustomerContext = Depends(get_portal_customer), db: Session = Depends(get_db)):
    c, shop = ctx.customer, ctx.shop
    campaigns.refresh_statuses(db, shop.id)
    db.commit()
    cctx = campaigns.customer_context(db, c)
    offers = [_offer(db, camp) for camp in campaigns.active_campaigns(db, shop.id)
              if campaigns.audience_matches(db, shop, camp, c, cctx)]
    coupons = db.scalars(select(Coupon).where(Coupon.customer_id == c.id).order_by(Coupon.created_at.desc())).all()
    camp_names = {x.id: x.name for x in db.scalars(select(Campaign).where(Campaign.id.in_({cp.campaign_id for cp in coupons})))}
    entries = db.scalars(select(CampaignEvent).where(CampaignEvent.customer_id == c.id, CampaignEvent.event_type == "ENTRY").order_by(CampaignEvent.occurred_at.desc())).all()
    referrals = db.scalars(select(Referral).where(Referral.referrer_id == c.id).order_by(Referral.created_at.desc())).all()
    return {
        "offers": offers,
        "draw_entries": [{"code": cp.code, "status": cp.status, "campaign_name": camp_names.get(cp.campaign_id), "created_at": iso(cp.created_at)} for cp in coupons],
        "my_entries": [{"campaign_id": e.campaign_id, "text": e.event_data.get("text"), "winner": bool(e.event_data.get("winner")), "created_at": iso(e.occurred_at)} for e in entries],
        "referral_code": c.referral_code,
        "referral_counts": csvc.referral_counts(db, shop.id, [c.id]).get(c.id, csvc.NO_REFERRALS),
        "referrals": [{"name": r.referred.name.split(" ")[0], "status": r.status, "created_at": iso(r.created_at)} for r in referrals],
    }


@router.post("/me/offers/{campaign_id}/entry")
def submit_entry(campaign_id: str, body: EntryIn, ctx: CustomerContext = Depends(get_portal_customer), db: Session = Depends(get_db)):
    camp = db.get(Campaign, campaign_id)
    if not camp or camp.shop_id != ctx.shop.id:
        raise AppError(404, "NOT_FOUND", "Offer not found")
    campaigns.add_entry(db, ctx.shop, camp, ctx.customer, body.text, "PORTAL")
    db.commit()
    return {"success": True}


@router.patch("/me")
def update_me(body: ProfilePatch, ctx: CustomerContext = Depends(get_portal_customer), db: Session = Depends(get_db)):
    c = ctx.customer
    changes = body.model_dump(exclude_unset=True)
    if changes.get("name"):
        c.name = " ".join(changes["name"].split())
    if "date_of_birth" in changes:
        c.date_of_birth = changes["date_of_birth"]
    if "preferred_product_id" in changes:
        pid = changes["preferred_product_id"]
        if pid:
            p = db.get(Product, pid)
            if not p or p.shop_id != c.shop_id:
                raise AppError(400, "INVALID_PRODUCT", "Choose a drink from the menu")
        c.preferred_product_id = pid or None
    if "whatsapp_opt_in" in changes and changes["whatsapp_opt_in"] != c.whatsapp_opt_in:
        c.whatsapp_opt_in = bool(changes["whatsapp_opt_in"])
        c.consent_at = utcnow()
        c.consent_source = "PORTAL" if c.whatsapp_opt_in else "OPT_OUT_PORTAL"
    audit(db, c.shop_id, "PORTAL_PROFILE_UPDATED", "customer", c.id, {"fields": list(changes)}, c.id, "CUSTOMER")
    db.commit()
    stats, segs = csvc.customer_segments(db, ctx.shop, c)
    return csvc.serialize_customer(c, stats, segs)


@router.post("/me/delete-request")
def delete_request(ctx: CustomerContext = Depends(get_portal_customer), db: Session = Depends(get_db)):
    c = ctx.customer
    if not c.deletion_requested_at:
        c.deletion_requested_at = utcnow()
        owner_alert(db, c.shop_id, "DELETION_REQUEST", "Data deletion requested",
                    f"{c.name} ({c.customer_code}) asked to delete their data.", customer_id=c.id, link=f"/admin/customers/{c.id}")
        audit(db, c.shop_id, "DELETION_REQUESTED", "customer", c.id, actor_id=c.id, actor_type="CUSTOMER")
        db.commit()
    return {"success": True, "requested_at": iso(c.deletion_requested_at)}


@router.post("/me/feedback")
def give_feedback(body: FeedbackIn, ctx: CustomerContext = Depends(get_portal_customer), db: Session = Depends(get_db)):
    db.add(CustomerFeedback(shop_id=ctx.shop.id, customer_id=ctx.customer.id, rating=body.rating, comment=body.comment))
    if body.rating <= 2:
        owner_alert(db, ctx.shop.id, "FEEDBACK", f"{body.rating}★ feedback from {ctx.customer.name}", body.comment or "No comment",
                    customer_id=ctx.customer.id, link=f"/admin/customers/{ctx.customer.id}")
    db.commit()
    return {"success": True}
