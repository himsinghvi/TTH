from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import extract, func, select, update
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner
from app.core.errors import not_found
from app.core.timeutil import iso, local_today, utcnow
from app.models import Customer, Notification, Reward
from app.modules.campaigns.service import active_campaigns, ensure_birthday_rewards
from app.modules.customers.service import EMPTY_STATS, customer_stats
from app.shared.notify import customer_message

router = APIRouter(prefix="/notifications", tags=["notifications"])


def serialize(n: Notification) -> dict:
    return {
        "id": n.id, "audience": n.audience, "channel": n.channel, "event_type": n.event_type, "title": n.title,
        "message": n.message, "link": n.link, "status": n.status, "customer_id": n.customer_id,
        "customer_name": n.customer.name if n.customer else None,
        "customer_phone": n.customer.phone if n.customer else None,
        "created_at": iso(n.created_at), "sent_at": iso(n.sent_at), "read_at": iso(n.read_at),
    }


@router.get("")
def owner_notifications(limit: int = Query(50, le=200), ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    items = db.scalars(
        select(Notification).where(Notification.shop_id == ctx.shop_id, Notification.audience == "OWNER")
        .order_by(Notification.created_at.desc()).limit(limit)
    ).all()
    unread = db.scalar(select(func.count(Notification.id)).where(
        Notification.shop_id == ctx.shop_id, Notification.audience == "OWNER", Notification.read_at.is_(None))) or 0
    queued = db.scalar(select(func.count(Notification.id)).where(
        Notification.shop_id == ctx.shop_id, Notification.channel == "WHATSAPP", Notification.status == "QUEUED")) or 0
    return {"items": [serialize(n) for n in items], "unread": unread, "whatsapp_queued": queued}


@router.patch("/{notification_id}/read")
def mark_read(notification_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    n = db.get(Notification, notification_id)
    if not n or n.shop_id != ctx.shop_id:
        raise not_found("Notification")
    n.read_at = n.read_at or utcnow()
    db.commit()
    return serialize(n)


@router.post("/read-all")
def read_all(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    db.execute(update(Notification).where(Notification.shop_id == ctx.shop_id, Notification.audience == "OWNER",
                                          Notification.read_at.is_(None)).values(read_at=utcnow()))
    db.commit()
    return {"success": True}


@router.get("/logs")
def logs(status: str | None = None, limit: int = Query(100, le=500), ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    q = select(Notification).where(Notification.shop_id == ctx.shop_id, Notification.channel == "WHATSAPP")
    if status and status != "ALL":
        q = q.where(Notification.status == status)
    items = db.scalars(q.order_by(Notification.created_at.desc()).limit(limit)).all()
    counts = dict(db.execute(select(Notification.status, func.count(Notification.id)).where(
        Notification.shop_id == ctx.shop_id, Notification.channel == "WHATSAPP").group_by(Notification.status)).all())
    return {"items": [serialize(n) for n in items], "counts": counts}


@router.post("/{notification_id}/sent")
def mark_sent(notification_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    n = db.get(Notification, notification_id)
    if not n or n.shop_id != ctx.shop_id:
        raise not_found("Notification")
    n.status, n.sent_at = "SENT", utcnow()
    db.commit()
    return serialize(n)


@router.post("/{notification_id}/skip")
def mark_skipped(notification_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    n = db.get(Notification, notification_id)
    if not n or n.shop_id != ctx.shop_id:
        raise not_found("Notification")
    n.status = "SKIPPED"
    db.commit()
    return serialize(n)


@router.post("/prepare-daily")
def prepare_daily(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    """Queues today's birthday wishes, win-back nudges and reward-expiry reminders."""
    today = local_today()
    result = {"birthdays": 0, "win_back": 0, "expiring": 0}
    customers = db.scalars(select(Customer).where(Customer.shop_id == ctx.shop_id, Customer.status == "ACTIVE")).all()
    for c in customers:
        if c.date_of_birth and (c.date_of_birth.month, c.date_of_birth.day) == (today.month, today.day):
            if not ensure_birthday_rewards(db, ctx.shop, c):
                customer_message(db, ctx.shop, c, "BIRTHDAY", dedupe_key=f"birthday:{c.id}:{today.year}")
            result["birthdays"] += 1

    winback = next(iter(active_campaigns(db, ctx.shop_id, ["WIN_BACK"])), None)
    days = int((winback.rules or {}).get("inactive_days") or 15) if winback else 15
    stats = customer_stats(db, ctx.shop_id)
    for c in customers:
        last = stats.get(c.id, EMPTY_STATS).get("last_visit_at")
        if last and (utcnow() - last).days >= days:
            if customer_message(db, ctx.shop, c, "WIN_BACK", dedupe_key=f"winback:{c.id}:{last.date().isoformat()}"):
                result["win_back"] += 1

    soon = utcnow() + timedelta(days=3)
    for r in db.scalars(select(Reward).where(Reward.shop_id == ctx.shop_id, Reward.status == "AVAILABLE",
                                            Reward.expires_at.is_not(None), Reward.expires_at <= soon)):
        if customer_message(db, ctx.shop, r.customer, "REWARD_EXPIRING", {"reward": r.name}, dedupe_key=f"expiring:{r.id}"):
            result["expiring"] += 1
    db.commit()
    return result
