from datetime import datetime, timedelta

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner, require_owner_role
from app.core.errors import AppError, not_found
from app.core.timeutil import IST, iso, local_today, parse_client_datetime, utcnow
from app.models import Campaign, CampaignEvent, CampaignParticipant, CampaignVersion, Coupon, Customer, Product
from app.modules.campaigns import service as svc
from app.modules.customers.service import EMPTY_STATS, customer_stats
from app.modules.rewards.service import REWARD_TYPES
from app.shared.audit import audit
from app.shared.notify import customer_message
from app.shared.settings import shop_settings

router = APIRouter(tags=["campaigns"])


class CampaignIn(BaseModel):
    name: str = Field(min_length=3, max_length=150)
    description: str | None = None
    campaign_type: str
    template_key: str | None = None
    start_at: str
    end_at: str
    audience_type: str = "ALL"
    rules: dict = {}
    reward: dict = {}
    limits: dict = {}
    message_template: str | None = None
    channels: list[str] = []
    budget_limit_paise: int | None = None


class CampaignPatch(BaseModel):
    name: str | None = Field(default=None, min_length=3, max_length=150)
    description: str | None = None
    start_at: str | None = None
    end_at: str | None = None
    audience_type: str | None = None
    rules: dict | None = None
    reward: dict | None = None
    limits: dict | None = None
    message_template: str | None = None
    channels: list[str] | None = None
    budget_limit_paise: int | None = None


class EntryIn(BaseModel):
    customer_id: str
    text: str = Field(min_length=2, max_length=500)


class DrawIn(BaseModel):
    winners: int = Field(default=1, ge=1, le=20)


# --------------------------------------------------------------------------- templates


def _templates(db: Session, shop_id: str) -> list[dict]:
    sku = {p.sku: p.id for p in db.scalars(select(Product).where(Product.shop_id == shop_id))}
    today = local_today()

    def window(days: int, start=None):
        s = datetime.combine(start or today, datetime.min.time())
        e = s + timedelta(days=days) - timedelta(minutes=1)
        return s.isoformat(), e.isoformat()

    anniv_start = datetime(2027, 1, 2).date() if today < datetime(2027, 1, 2).date() else today
    free = lambda code: {"type": "FREE_PRODUCT", "product_id": sku.get(code)}  # noqa: E731
    templates = [
        {
            "key": "anniversary_week", "title": "Anniversary Week", "icon": "🎉",
            "blurb": "Visit milestones during the anniversary week: 5, 10, 15 visits.",
            "campaign_type": "VISIT_BASED", "name": "TTH Anniversary Loyalty Week",
            "description": "Celebrate TTH's anniversary. Every visit counts towards special rewards.",
            "dates": window(7, anniv_start), "audience_type": "ALL",
            "rules": {"minimum_bill_paise": 1200, "max_visits_per_day": 1, "milestones": [
                {"visit": 5, "reward": {**free("TEA-12"), "validity_days": 30}},
                {"visit": 10, "reward": {**free("BM-40"), "validity_days": 30}},
                {"visit": 15, "reward": {"type": "MAX_VALUE_ITEM", "max_value_paise": 3000, "category_names": ["Tea", "Coffee"], "name": "Any drink up to ₹30", "validity_days": 30}},
            ]},
            "reward": {}, "limits": {},
            "message_template": "TTH is celebrating its anniversary, {name}! Every visit this week brings you closer to free treats.",
        },
        {
            "key": "combo", "title": "Anniversary Combo", "icon": "☕",
            "blurb": "Coffee + Bun Maska at a special combo price.",
            "campaign_type": "COMBO", "name": "Coffee + Bun Maska Combo",
            "description": "Perfect pair at a special price.", "dates": window(30), "audience_type": "ALL",
            "rules": {"product_ids": [sku.get("COF-25"), sku.get("BM-40")], "combo_price_paise": 5500},
            "reward": {}, "limits": {},
            "message_template": "Hi {name}, enjoy Coffee + Bun Maska for just ₹55 at The Tea House!",
        },
        {
            "key": "bring_friend", "title": "Bring a Friend", "icon": "🤝",
            "blurb": "Referral: both friends get a free biscuit on the friend's first visit.",
            "campaign_type": "REFERRAL", "name": "Bring a Friend",
            "description": "Share your referral code. When your friend makes their first purchase, you both get a treat.",
            "dates": window(90), "audience_type": "ALL",
            "rules": {"minimum_bill_paise": 1200},
            "reward": {"referrer": {**free("BIS-05"), "validity_days": 30}, "referred": {**free("BIS-05"), "validity_days": 30}},
            "limits": {"per_customer": 10},
            "message_template": "Bring a friend to The Tea House, {name}! You both get a free biscuit. Your code: {referral_code}",
        },
        {
            "key": "birthday", "title": "Birthday Special", "icon": "🎂",
            "blurb": "A free biscuit in the customer's wallet on their birthday.",
            "campaign_type": "BIRTHDAY", "name": "Birthday Special", "description": "A little birthday treat from TTH.",
            "dates": window(365), "audience_type": "ALL", "rules": {"window_days": 0},
            "reward": {**free("BIS-10"), "validity_days": 7}, "limits": {},
            "message_template": "Happy Birthday {name}! A free biscuit is waiting for you at The Tea House.",
        },
        {
            "key": "lucky_chai", "title": "Lucky Chai", "icon": "🍀",
            "blurb": "Every bill above ₹30 earns a lucky-draw entry.",
            "campaign_type": "LUCKY_DRAW", "name": "Lucky Chai Draw",
            "description": "Every purchase above ₹30 gets a lucky coupon. Winner announced at the end of the campaign.",
            "dates": window(7, anniv_start), "audience_type": "ALL",
            "rules": {"minimum_bill_paise": 3000, "max_entries_per_day": 1},
            "reward": {**free("BM-40"), "name": "Free Bun Maska + Chai Hamper", "validity_days": 30}, "limits": {},
            "message_template": "Spend ₹30 or more at TTH this week, {name}, and you're in the Lucky Chai draw!",
        },
        {
            "key": "happy_hours", "title": "Happy Hours", "icon": "⏰",
            "blurb": "Time-based offer: ₹2 off every tea between 4 and 6 pm.",
            "campaign_type": "DISCOUNT", "name": "Chai Happy Hours", "description": "₹2 off every tea from 4–6 pm.",
            "dates": window(30), "audience_type": "ALL",
            "rules": {"target": "PRODUCT", "product_ids": [sku.get("TEA-12")], "discount_type": "FLAT", "value": 200,
                      "time_window": {"start": "16:00", "end": "18:00"}},
            "reward": {}, "limits": {},
            "message_template": "Chai Happy Hours at TTH, {name}! ₹2 off every tea from 4–6 pm.",
        },
        {
            "key": "tea_discount", "title": "₹2 off Tea", "icon": "🏷️",
            "blurb": "A simple all-day product discount.", "campaign_type": "DISCOUNT", "name": "₹2 off Tea",
            "description": "₹2 off every tea.", "dates": window(7), "audience_type": "ALL",
            "rules": {"target": "PRODUCT", "product_ids": [sku.get("TEA-12")], "discount_type": "FLAT", "value": 200},
            "reward": {}, "limits": {}, "message_template": "Enjoy ₹2 off every tea at TTH this week, {name}!",
        },
        {
            "key": "win_back", "title": "Win Back Customer", "icon": "💌",
            "blurb": "Customers returning after 15+ days get a free tea for next time.",
            "campaign_type": "WIN_BACK", "name": "We Miss You",
            "description": "A welcome-back treat for customers who haven't visited in a while.",
            "dates": window(60), "audience_type": "ALL", "rules": {"inactive_days": 15},
            "reward": {**free("TEA-12"), "validity_days": 14}, "limits": {"per_customer": 1},
            "message_template": "We miss your chai visits, {name}! Come back this week and your next tea is on us.",
        },
        {
            "key": "customer_of_day", "title": "Customer of the Day", "icon": "🌟",
            "blurb": "Engagement: complete the sentence, best entry each day wins.",
            "campaign_type": "ENGAGEMENT", "name": "Chai ke bina meri subah...",
            "description": "Complete the sentence on our story wall. One winner every day!",
            "dates": window(7, anniv_start), "audience_type": "ALL",
            "rules": {"prompt": "Complete the sentence: \"Chai ke bina meri subah...\"", "winners_per_day": 1},
            "reward": {**free("BM-40"), "validity_days": 14}, "limits": {"per_customer": 3},
            "message_template": "Complete the sentence \"Chai ke bina meri subah...\" at TTH, {name}. Best entry wins a free Bun Maska!",
        },
    ]
    return templates


@router.get("/campaign-templates")
def templates(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    return {"items": _templates(db, ctx.shop_id), "types": svc.CAMPAIGN_TYPES, "audiences": list(svc.AUDIENCES)}


# --------------------------------------------------------------------------- validation


def _validate_reward(cfg: dict | None, label: str, required: bool = True) -> None:
    if not cfg or not cfg.get("type"):
        if required:
            raise AppError(400, "INVALID_REWARD", f"Choose the {label}")
        return
    if cfg["type"] not in REWARD_TYPES:
        raise AppError(400, "INVALID_REWARD", f"Unknown reward type for {label}")
    if cfg["type"] == "FREE_PRODUCT" and not cfg.get("product_id"):
        raise AppError(400, "INVALID_REWARD", f"Choose the free item for {label}")
    if cfg["type"] == "MAX_VALUE_ITEM" and not cfg.get("max_value_paise"):
        raise AppError(400, "INVALID_REWARD", f"Set the maximum value for {label}")
    if cfg["type"] == "FLAT_DISCOUNT" and not cfg.get("value_paise"):
        raise AppError(400, "INVALID_REWARD", f"Set the voucher amount for {label}")


def _validate(c: dict) -> None:
    t = c["campaign_type"]
    if t not in svc.CAMPAIGN_TYPES:
        raise AppError(400, "INVALID_TYPE", "Choose a campaign type")
    if c.get("audience_type", "ALL") not in svc.AUDIENCES:
        raise AppError(400, "INVALID_AUDIENCE", "Choose an audience")
    if c["end_at"] <= c["start_at"]:
        raise AppError(400, "INVALID_DATES", "End date must be after the start date")
    r, rw = c.get("rules") or {}, c.get("reward") or {}
    if t == "VISIT_BASED":
        ms = r.get("milestones") or []
        if not ms:
            raise AppError(400, "INVALID_RULES", "Add at least one visit milestone")
        visits = [int(m.get("visit") or 0) for m in ms]
        if min(visits) < 1 or len(set(visits)) != len(visits):
            raise AppError(400, "INVALID_RULES", "Each milestone needs a different visit number")
        for m in ms:
            _validate_reward(m.get("reward"), f"reward for visit {m.get('visit')}")
    elif t == "DISCOUNT":
        if int(r.get("value") or 0) <= 0:
            raise AppError(400, "INVALID_RULES", "Set the discount amount")
        if r.get("discount_type") == "PERCENT" and int(r["value"]) > 100:
            raise AppError(400, "INVALID_RULES", "Percentage discount cannot exceed 100%")
        if r.get("target") == "PRODUCT" and not r.get("product_ids"):
            raise AppError(400, "INVALID_RULES", "Choose the products for this discount")
    elif t == "COMBO":
        if len(set(r.get("product_ids") or [])) < 2:
            raise AppError(400, "INVALID_RULES", "Pick at least two products for the combo")
        if int(r.get("combo_price_paise") or 0) <= 0:
            raise AppError(400, "INVALID_RULES", "Set the combo price")
    elif t == "REFERRAL":
        _validate_reward(rw.get("referrer"), "reward for the referrer")
        _validate_reward(rw.get("referred"), "reward for the new friend")
    elif t in ("BIRTHDAY", "WIN_BACK"):
        _validate_reward(rw, "reward")
    elif t == "LUCKY_DRAW":
        if not rw.get("name") and not rw.get("type"):
            raise AppError(400, "INVALID_REWARD", "Describe the lucky draw prize")
        _validate_reward(rw, "prize", required=False)
    elif t == "ENGAGEMENT":
        if not r.get("prompt"):
            raise AppError(400, "INVALID_RULES", "Write the question or challenge for customers")
        _validate_reward(rw, "winner's reward", required=False)


def _get(db: Session, ctx: OwnerContext, cid: str) -> Campaign:
    c = db.get(Campaign, cid)
    if not c or c.shop_id != ctx.shop_id:
        raise not_found("Campaign")
    return c


def _snapshot(db: Session, c: Campaign, user_id: str) -> None:
    db.add(CampaignVersion(campaign_id=c.id, version_number=c.version, rule_config_json=c.rules or {},
                           reward_config_json={"reward": c.reward or {}, "limits": c.limits or {}, "audience": c.audience_type},
                           created_by=user_id))


# --------------------------------------------------------------------------- CRUD & lifecycle


@router.get("/campaigns")
def list_campaigns(status: str | None = None, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    svc.refresh_statuses(db, ctx.shop_id)
    db.commit()
    q = select(Campaign).where(Campaign.shop_id == ctx.shop_id)
    if status and status != "ALL":
        q = q.where(Campaign.status == status)
    items = db.scalars(q.order_by(Campaign.start_at.desc())).all()
    counts = dict(db.execute(select(Campaign.status, func.count(Campaign.id)).where(Campaign.shop_id == ctx.shop_id).group_by(Campaign.status)).all())
    return {"items": [svc.serialize_campaign(db, c, with_metrics=True) for c in items], "counts": counts}


@router.post("/campaigns")
def create_campaign(body: CampaignIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    data = body.model_dump()
    data["start_at"] = parse_client_datetime(body.start_at)
    data["end_at"] = parse_client_datetime(body.end_at)
    _validate(data)
    c = Campaign(shop_id=ctx.shop_id, status="DRAFT", **data)
    db.add(c)
    db.flush()
    _snapshot(db, c, ctx.user.id)
    audit(db, ctx.shop_id, "CAMPAIGN_CREATED", "campaign", c.id, {"name": c.name, "type": c.campaign_type}, ctx.user.id)
    db.commit()
    return svc.serialize_campaign(db, c, with_metrics=True)


@router.get("/campaigns/{campaign_id}")
def get_campaign(campaign_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    svc.refresh_statuses(db, ctx.shop_id)
    db.commit()
    c = _get(db, ctx, campaign_id)
    versions = db.scalars(select(CampaignVersion).where(CampaignVersion.campaign_id == c.id).order_by(CampaignVersion.version_number.desc())).all()
    return {**svc.serialize_campaign(db, c, with_metrics=True),
            "versions": [{"version": v.version_number, "created_at": iso(v.created_at)} for v in versions]}


@router.patch("/campaigns/{campaign_id}")
def update_campaign(campaign_id: str, body: CampaignPatch, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    if c.status in ("ACTIVE", "COMPLETED"):
        raise AppError(400, "NOT_EDITABLE", "Pause the campaign before editing it" if c.status == "ACTIVE" else "Completed campaigns cannot be edited")
    changes = body.model_dump(exclude_unset=True)
    if "start_at" in changes:
        changes["start_at"] = parse_client_datetime(changes["start_at"])
    if "end_at" in changes:
        changes["end_at"] = parse_client_datetime(changes["end_at"])
    merged = {
        "campaign_type": c.campaign_type, "start_at": c.start_at, "end_at": c.end_at, "audience_type": c.audience_type,
        "rules": c.rules, "reward": c.reward, **changes,
    }
    _validate(merged)
    for k, v in changes.items():
        setattr(c, k, v)
    if any(k in changes for k in ("rules", "reward", "limits", "audience_type")):
        c.version += 1
        _snapshot(db, c, ctx.user.id)
    audit(db, ctx.shop_id, "CAMPAIGN_UPDATED", "campaign", c.id, {"fields": list(changes)}, ctx.user.id)
    db.commit()
    return svc.serialize_campaign(db, c, with_metrics=True)


@router.delete("/campaigns/{campaign_id}")
def delete_campaign(campaign_id: str, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    if c.status != "DRAFT" or c.activated_at:
        raise AppError(400, "NOT_DELETABLE", "Only drafts can be deleted. Complete the campaign instead to keep its history.")
    for v in db.scalars(select(CampaignVersion).where(CampaignVersion.campaign_id == c.id)):
        db.delete(v)
    db.delete(c)
    audit(db, ctx.shop_id, "CAMPAIGN_DELETED", "campaign", campaign_id, {"name": c.name}, ctx.user.id)
    db.commit()
    return {"success": True}


@router.post("/campaigns/{campaign_id}/activate")
def activate(campaign_id: str, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    now = utcnow()
    if c.status == "COMPLETED":
        raise AppError(400, "COMPLETED", "This campaign has already completed")
    if c.end_at < now:
        raise AppError(400, "EXPIRED", "The end date has passed. Change the dates first.")
    c.status = "ACTIVE" if c.start_at <= now else "SCHEDULED"
    if c.status == "ACTIVE":
        c.activated_at = c.activated_at or now
    audit(db, ctx.shop_id, "CAMPAIGN_ACTIVATED", "campaign", c.id, {"status": c.status}, ctx.user.id)
    db.commit()
    return svc.serialize_campaign(db, c, with_metrics=True)


@router.post("/campaigns/{campaign_id}/pause")
def pause(campaign_id: str, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    if c.status not in ("ACTIVE", "SCHEDULED"):
        raise AppError(400, "NOT_ACTIVE", "Only active or scheduled campaigns can be paused")
    c.status = "PAUSED"
    audit(db, ctx.shop_id, "CAMPAIGN_PAUSED", "campaign", c.id, actor_id=ctx.user.id)
    db.commit()
    return svc.serialize_campaign(db, c, with_metrics=True)


@router.post("/campaigns/{campaign_id}/complete")
def complete(campaign_id: str, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    if c.status == "DRAFT":
        raise AppError(400, "IS_DRAFT", "Drafts can be deleted instead")
    c.status = "COMPLETED"
    if c.end_at > utcnow():
        c.end_at = utcnow()
    audit(db, ctx.shop_id, "CAMPAIGN_COMPLETED", "campaign", c.id, actor_id=ctx.user.id)
    db.commit()
    return svc.serialize_campaign(db, c, with_metrics=True)


@router.get("/campaigns/{campaign_id}/analytics")
def analytics(campaign_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    return svc.campaign_metrics(db, _get(db, ctx, campaign_id))


@router.get("/campaigns/{campaign_id}/participants")
def participants(campaign_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    rows = db.scalars(select(CampaignParticipant).where(CampaignParticipant.campaign_id == c.id).order_by(CampaignParticipant.visits.desc(), CampaignParticipant.joined_at)).all()
    return {"items": [
        {"customer_id": p.customer_id, "name": p.customer.name, "customer_code": p.customer.customer_code,
         "visits": p.visits, "joined_at": iso(p.joined_at)}
        for p in rows
    ]}


@router.get("/campaigns/{campaign_id}/entries")
def entries(campaign_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    if c.campaign_type == "LUCKY_DRAW":
        coupons = db.scalars(select(Coupon).where(Coupon.campaign_id == c.id).order_by(Coupon.created_at.desc())).all()
        return {"kind": "DRAW", "items": [
            {"id": cp.id, "code": cp.code, "status": cp.status, "customer_id": cp.customer_id, "name": cp.customer.name,
             "customer_code": cp.customer.customer_code, "created_at": iso(cp.created_at)} for cp in coupons
        ]}
    evs = db.scalars(select(CampaignEvent).where(CampaignEvent.campaign_id == c.id, CampaignEvent.event_type == "ENTRY").order_by(CampaignEvent.occurred_at.desc())).all()
    return {"kind": "ENTRY", "items": [
        {"id": e.id, "text": e.event_data.get("text"), "winner": bool(e.event_data.get("winner")), "source": e.event_data.get("source"),
         "customer_id": e.customer_id, "name": e.customer.name if e.customer else None, "created_at": iso(e.occurred_at)} for e in evs
    ]}


@router.post("/campaigns/{campaign_id}/entries")
def add_entry(campaign_id: str, body: EntryIn, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    cust = db.get(Customer, body.customer_id)
    if not cust or cust.shop_id != ctx.shop_id:
        raise not_found("Customer")
    ev = svc.add_entry(db, ctx.shop, c, cust, body.text, "COUNTER")
    db.commit()
    return {"id": ev.id}


@router.post("/campaigns/{campaign_id}/entries/{entry_id}/winner")
def pick_winner(campaign_id: str, entry_id: str, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    result = svc.pick_engagement_winner(db, ctx.shop, c, entry_id)
    audit(db, ctx.shop_id, "ENGAGEMENT_WINNER", "campaign", c.id, result, ctx.user.id)
    db.commit()
    return result


@router.post("/campaigns/{campaign_id}/draw")
def draw(campaign_id: str, body: DrawIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    c = _get(db, ctx, campaign_id)
    winners = svc.run_draw(db, ctx.shop, c, body.winners, ctx.user.id)
    audit(db, ctx.shop_id, "DRAW_RUN", "campaign", c.id, {"winners": winners}, ctx.user.id)
    db.commit()
    return {"winners": winners}


@router.post("/campaigns/{campaign_id}/broadcast")
def broadcast(campaign_id: str, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    """Queues the campaign message for every opted-in customer in the audience."""
    c = _get(db, ctx, campaign_id)
    if not c.message_template:
        raise AppError(400, "NO_MESSAGE", "Add a message to this campaign first")
    settings = shop_settings(ctx.shop)
    stats = customer_stats(db, ctx.shop_id)
    inactive_days = int((c.rules or {}).get("inactive_days") or settings["segments"]["at_risk_days"])
    queued = 0
    for cust in db.scalars(select(Customer).where(Customer.shop_id == ctx.shop_id, Customer.status == "ACTIVE", Customer.whatsapp_opt_in.is_(True))):
        st = stats.get(cust.id, EMPTY_STATS)
        last = st.get("last_visit_at")
        days = (utcnow() - last).days if last else None
        ok = {
            "ALL": True,
            "NEW": st["transactions"] <= 1,
            "EXISTING": st["transactions"] > 1,
            "INACTIVE": days is not None and days >= inactive_days,
            "VIP": st["total_spend_paise"] >= settings["segments"]["vip_min_spend_paise"],
        }.get(c.audience_type or "ALL", False)
        if c.campaign_type == "WIN_BACK":
            ok = ok and days is not None and days >= int((c.rules or {}).get("inactive_days") or 15)
        if ok and customer_message(db, ctx.shop, cust, "CAMPAIGN", {"reward": svc.describe_campaign(db, c)},
                                   dedupe_key=f"bc:{c.id}:{cust.id}:{local_today().isoformat()}", template_override=c.message_template):
            queued += 1
    audit(db, ctx.shop_id, "CAMPAIGN_BROADCAST", "campaign", c.id, {"queued": queued}, ctx.user.id)
    db.commit()
    return {"queued": queued}
