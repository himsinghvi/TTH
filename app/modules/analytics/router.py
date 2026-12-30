import csv
import io
from collections import defaultdict
from datetime import date, timedelta

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner
from app.core.errors import AppError
from app.core.timeutil import iso, local_date_of, local_day_bounds_utc, local_today, to_local, utcnow
from app.models import (
    Campaign,
    Customer,
    LoyaltyAccount,
    LoyaltyEvent,
    Reward,
    RewardRedemption,
    Transaction,
)
from app.modules.billing.service import receipt
from app.modules.campaigns.service import active_campaigns, campaign_metrics, refresh_statuses, serialize_campaign
from app.modules.customers import service as csvc
from app.modules.loyalty import service as loyalty
from app.modules.rewards.service import expire_rewards
from app.shared.settings import shop_settings

router = APIRouter(prefix="/analytics", tags=["analytics"])


def _txns(db: Session, shop_id: str, d1: date, d2: date) -> list[Transaction]:
    start, _ = local_day_bounds_utc(d1)
    _, end = local_day_bounds_utc(d2)
    return list(db.scalars(
        select(Transaction).options(selectinload(Transaction.items), selectinload(Transaction.customer))
        .where(Transaction.shop_id == shop_id, Transaction.transaction_status == "COMPLETED",
               Transaction.completed_at >= start, Transaction.completed_at < end)
        .order_by(Transaction.completed_at)
    ))


def _range(date_from: date | None, date_to: date | None, default_days: int = 30) -> tuple[date, date]:
    d2 = date_to or local_today()
    d1 = date_from or d2 - timedelta(days=default_days - 1)
    if d1 > d2:
        raise AppError(400, "INVALID_RANGE", "Start date must be before end date")
    if (d2 - d1).days > 366:
        raise AppError(400, "INVALID_RANGE", "Choose a range of one year or less")
    return d1, d2


def _first_visit_map(db: Session, shop_id: str) -> dict[str, object]:
    return dict(db.execute(
        select(Transaction.customer_id, func.min(Transaction.completed_at)).where(
            Transaction.shop_id == shop_id, Transaction.transaction_status == "COMPLETED", Transaction.customer_id.is_not(None)
        ).group_by(Transaction.customer_id)
    ).all())


@router.get("/overview")
def overview(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    shop_id = ctx.shop_id
    expire_rewards(db, shop_id)
    refresh_statuses(db, shop_id)
    db.commit()
    today = local_today()
    t_today = _txns(db, shop_id, today, today)
    t_yday = _txns(db, shop_id, today - timedelta(days=1), today - timedelta(days=1))
    t_week = _txns(db, shop_id, today - timedelta(days=6), today)
    start_today, _ = local_day_bounds_utc(today)
    first_visit = _first_visit_map(db, shop_id)

    rev = sum(t.total_paise for t in t_today)
    custs_today = {t.customer_id for t in t_today if t.customer_id}
    returning = {c for c in custs_today if first_visit.get(c) and first_visit[c] < start_today}
    new_customers = db.scalar(select(func.count(Customer.id)).where(Customer.shop_id == shop_id, Customer.created_at >= start_today, Customer.status == "ACTIVE")) or 0
    visits_today = db.scalar(select(func.coalesce(func.sum(LoyaltyEvent.visit_delta), 0)).where(
        LoyaltyEvent.shop_id == shop_id, LoyaltyEvent.event_type.in_(["VISIT_EARNED", "VISIT_REVERSED"]),
        LoyaltyEvent.created_at >= start_today)) or 0

    hourly = defaultdict(int)
    for t in t_today:
        hourly[to_local(t.completed_at).hour] += t.total_paise
    hours = range(min([6] + list(hourly)), max([22] + list(hourly)) + 1)
    week = defaultdict(lambda: {"revenue_paise": 0, "transactions": 0})
    for t in t_week:
        d = local_date_of(t.completed_at).isoformat()
        week[d]["revenue_paise"] += t.total_paise
        week[d]["transactions"] += 1

    # engagement
    settings = shop_settings(ctx.shop)
    stats = csvc.customer_stats(db, shop_id)
    customers = {c.id: c for c in db.scalars(select(Customer).where(Customer.shop_id == shop_id, Customer.status == "ACTIVE"))}
    inactive = {7: 0, 15: 0, 30: 0}
    active_loyalty = 0
    for cid, st in stats.items():
        if cid not in customers:
            continue
        d = csvc.days_since(st.get("last_visit_at"))
        if d is None:
            continue
        if d < 30 and st.get("loyalty_visits"):
            active_loyalty += 1
        for k in inactive:
            if d >= k:
                inactive[k] += 1

    program = loyalty.get_program(db, shop_id)
    close = []
    if program:
        for acc in db.scalars(select(LoyaltyAccount).where(LoyaltyAccount.shop_id == shop_id, LoyaltyAccount.program_id == program.id, LoyaltyAccount.lifetime_qualifying_visits > 0)):
            c = customers.get(acc.customer_id)
            if not c:
                continue
            p = loyalty.progress(db, program, acc)
            if p and p["visits_to_next"] == 1:
                close.append({"id": c.id, "name": c.name, "customer_code": c.customer_code, "visits": p["lifetime_visits"], "next_reward": p["next_reward_name"]})

    pending = db.scalars(select(Reward).where(Reward.shop_id == shop_id, Reward.status == "AVAILABLE").order_by(Reward.earned_at.desc())).all()
    issued_30 = db.scalar(select(func.count(Reward.id)).where(Reward.shop_id == shop_id, Reward.earned_at >= utcnow() - timedelta(days=30), Reward.status != "REVOKED")) or 0
    redeemed_30 = db.scalar(select(func.count(Reward.id)).where(Reward.shop_id == shop_id, Reward.redeemed_at >= utcnow() - timedelta(days=30), Reward.status == "REDEEMED")) or 0

    birthdays = [
        {"id": c.id, "name": c.name, "customer_code": c.customer_code}
        for c in customers.values() if c.date_of_birth and (c.date_of_birth.month, c.date_of_birth.day) == (today.month, today.day)
    ]
    top = sorted(((cid, st) for cid, st in stats.items() if cid in customers and st.get("transactions")), key=lambda x: -x[1]["transactions"])[:10]
    camps = active_campaigns(db, shop_id)
    recent = db.scalars(select(Transaction).where(Transaction.shop_id == shop_id).order_by(Transaction.completed_at.desc()).limit(8)).all()

    alerts = []
    if pending:
        alerts.append({"level": "info", "text": f"{len(pending)} rewards are waiting to be redeemed", "link": "/admin/rewards"})
    if close:
        alerts.append({"level": "success", "text": f"{len(close)} customers are one visit away from a reward", "link": "/admin/customers?segment=ALL"})
    if birthdays:
        alerts.append({"level": "success", "text": f"{len(birthdays)} customer birthday{'s' if len(birthdays) > 1 else ''} today 🎂", "link": "/admin/notifications"})
    for c in camps:
        if (to_local(c.end_at).date() - today).days <= 1:
            alerts.append({"level": "warning", "text": f"'{c.name}' ends {'today' if to_local(c.end_at).date() == today else 'tomorrow'}", "link": f"/admin/campaigns/{c.id}"})
    soon = [r for r in pending if r.expires_at and r.expires_at <= utcnow() + timedelta(days=3)]
    if soon:
        alerts.append({"level": "warning", "text": f"{len(soon)} rewards expire within 3 days", "link": "/admin/rewards"})
    if inactive[15]:
        alerts.append({"level": "info", "text": f"{inactive[15]} customers haven't visited in 15+ days", "link": "/admin/customers?segment=AT_RISK"})

    yrev = sum(t.total_paise for t in t_yday)
    return {
        "date": today.isoformat(),
        "business": {
            "revenue_paise": rev,
            "revenue_yesterday_paise": yrev,
            "transactions": len(t_today),
            "transactions_yesterday": len(t_yday),
            "average_bill_paise": rev // len(t_today) if t_today else 0,
            "new_customers": new_customers,
            "returning_customers": len(returning),
            "customers_today": len(custs_today),
            "walk_in_transactions": sum(1 for t in t_today if not t.customer_id),
            "visits": int(visits_today),
            "total_customers": len(customers),
        },
        "engagement": {
            "active_loyalty_customers": active_loyalty,
            "close_to_reward": close[:10],
            "close_to_reward_count": len(close),
            "rewards_awaiting": len(pending),
            "inactive_7": inactive[7], "inactive_15": inactive[15], "inactive_30": inactive[30],
        },
        "campaigns": {
            "active": [{"id": c.id, "name": c.name, "campaign_type": c.campaign_type, "end_at": iso(c.end_at),
                        "participants": campaign_metrics(db, c)["participants"]} for c in camps],
            "rewards_issued_30d": issued_30,
            "rewards_redeemed_30d": redeemed_30,
        },
        "hourly_revenue": [{"hour": h, "revenue_paise": hourly.get(h, 0)} for h in hours],
        "last_7_days": [{"date": (today - timedelta(days=i)).isoformat(), **week[(today - timedelta(days=i)).isoformat()]} for i in range(6, -1, -1)],
        "recent_transactions": [receipt(db, t) for t in recent],
        "pending_rewards": [{"id": r.id, "name": r.name, "customer_id": r.customer_id, "customer_name": r.customer.name, "expires_at": iso(r.expires_at)} for r in pending[:8]],
        "birthdays": birthdays,
        "top_customers": [
            {"id": cid, "name": customers[cid].name, "customer_code": customers[cid].customer_code,
             "visits": st["transactions"], "spend_paise": st["total_spend_paise"]} for cid, st in top
        ],
        "alerts": alerts,
    }


@router.get("/sales")
def sales(date_from: date | None = None, date_to: date | None = None, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    d1, d2 = _range(date_from, date_to)
    txns = _txns(db, ctx.shop_id, d1, d2)
    span = (d2 - d1).days + 1
    prev = _txns(db, ctx.shop_id, d1 - timedelta(days=span), d1 - timedelta(days=1))
    daily = {(d1 + timedelta(days=i)).isoformat(): {"revenue_paise": 0, "transactions": 0, "discount_paise": 0} for i in range(span)}
    by_product: dict[str, dict] = {}
    by_category: dict[str, int] = defaultdict(int)
    by_hour = defaultdict(lambda: {"revenue_paise": 0, "transactions": 0})
    by_payment = defaultdict(lambda: {"revenue_paise": 0, "transactions": 0})
    by_weekday = defaultdict(int)
    for t in txns:
        lt = to_local(t.completed_at)
        d = daily[lt.date().isoformat()]
        d["revenue_paise"] += t.total_paise
        d["transactions"] += 1
        d["discount_paise"] += t.discount_paise
        by_hour[lt.hour]["revenue_paise"] += t.total_paise
        by_hour[lt.hour]["transactions"] += 1
        by_payment[t.payment_method]["revenue_paise"] += t.total_paise
        by_payment[t.payment_method]["transactions"] += 1
        by_weekday[lt.strftime("%a")] += t.total_paise
        for i in t.items:
            p = by_product.setdefault(f"{i.product_name_snapshot}|{i.unit_price_paise}", {
                "name": i.product_name_snapshot, "unit_price_paise": i.unit_price_paise, "quantity": 0, "revenue_paise": 0})
            p["quantity"] += i.quantity
            p["revenue_paise"] += i.line_total_paise
            by_category[i.category_snapshot or "Other"] += i.line_total_paise
    total = sum(t.total_paise for t in txns)
    prev_total = sum(t.total_paise for t in prev)
    peak = max(by_hour.items(), key=lambda x: x[1]["revenue_paise"])[0] if by_hour else None
    return {
        "from": d1.isoformat(), "to": d2.isoformat(),
        "totals": {
            "revenue_paise": total,
            "transactions": len(txns),
            "average_bill_paise": total // len(txns) if txns else 0,
            "discount_paise": sum(t.discount_paise for t in txns),
            "gross_paise": sum(t.subtotal_paise for t in txns),
            "previous_revenue_paise": prev_total,
            "previous_transactions": len(prev),
            "change_percent": round((total - prev_total) * 100 / prev_total, 1) if prev_total else None,
            "peak_hour": peak,
        },
        "daily": [{"date": k, **v} for k, v in daily.items()],
        "by_product": sorted(by_product.values(), key=lambda x: -x["revenue_paise"]),
        "by_category": [{"name": k, "revenue_paise": v} for k, v in sorted(by_category.items(), key=lambda x: -x[1])],
        "by_hour": [{"hour": h, **by_hour[h]} for h in sorted(by_hour)],
        "by_payment": [{"method": k, **v} for k, v in by_payment.items()],
        "by_weekday": [{"day": d, "revenue_paise": by_weekday.get(d, 0)} for d in ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]],
    }


@router.get("/customers")
def customers_report(date_from: date | None = None, date_to: date | None = None, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    d1, d2 = _range(date_from, date_to)
    txns = _txns(db, ctx.shop_id, d1, d2)
    first_visit = _first_visit_map(db, ctx.shop_id)
    span = (d2 - d1).days + 1
    daily = {(d1 + timedelta(days=i)).isoformat(): {"new": set(), "returning": set()} for i in range(span)}
    for t in txns:
        if not t.customer_id:
            continue
        day = local_date_of(t.completed_at)
        fv = first_visit.get(t.customer_id)
        bucket = "new" if fv and local_date_of(fv) == day else "returning"
        daily[day.isoformat()][bucket].add(t.customer_id)

    settings = shop_settings(ctx.shop)
    stats = csvc.customer_stats(db, ctx.shop_id)
    active_ids = set(db.scalars(select(Customer.id).where(Customer.shop_id == ctx.shop_id, Customer.status == "ACTIVE")))
    champ = csvc.champion_threshold(stats)
    seg_counts: dict[str, int] = defaultdict(int)
    freq = {"1 visit": 0, "2–4 visits": 0, "5–9 visits": 0, "10+ visits": 0}
    with_visits = repeaters = 0
    for cid, st in stats.items():
        if cid not in active_ids:
            continue
        for s in csvc.segments_for(st, settings, champ):
            seg_counts[s] += 1
        n = st.get("transactions", 0)
        if n:
            with_visits += 1
            repeaters += n >= 2
            freq["1 visit" if n == 1 else "2–4 visits" if n < 5 else "5–9 visits" if n < 10 else "10+ visits"] += 1

    # Retention: of customers whose first visit is in range, how many came back within 7 / 30 days.
    visits_by_customer: dict[str, list] = defaultdict(list)
    for cid, ts in db.execute(select(Transaction.customer_id, Transaction.completed_at).where(
            Transaction.shop_id == ctx.shop_id, Transaction.transaction_status == "COMPLETED", Transaction.customer_id.is_not(None))):
        visits_by_customer[cid].append(ts)
    cohort = [cid for cid, fv in first_visit.items() if d1 <= local_date_of(fv) <= d2]
    r7 = sum(1 for cid in cohort if any(timedelta(0) < (v - first_visit[cid]) <= timedelta(days=7) and local_date_of(v) != local_date_of(first_visit[cid]) for v in visits_by_customer[cid]))
    r30 = sum(1 for cid in cohort if any(timedelta(0) < (v - first_visit[cid]) <= timedelta(days=30) and local_date_of(v) != local_date_of(first_visit[cid]) for v in visits_by_customer[cid]))

    customers = {c.id: c for c in db.scalars(select(Customer).where(Customer.id.in_(active_ids)))}
    dormant = sorted(
        ((cid, st) for cid, st in stats.items() if cid in customers and st.get("last_visit_at")
         and csvc.days_since(st["last_visit_at"]) >= settings["segments"]["at_risk_days"]),
        key=lambda x: x[1]["last_visit_at"],
    )
    spenders = [st["total_spend_paise"] for cid, st in stats.items() if cid in active_ids and st.get("transactions")]
    return {
        "from": d1.isoformat(), "to": d2.isoformat(),
        "totals": {
            "total_customers": len(active_ids),
            "new_in_range": len(cohort),
            "repeat_rate_percent": round(repeaters * 100 / with_visits, 1) if with_visits else 0,
            "retention_7d_percent": round(r7 * 100 / len(cohort), 1) if cohort else 0,
            "retention_30d_percent": round(r30 * 100 / len(cohort), 1) if cohort else 0,
            "average_spend_per_customer_paise": sum(spenders) // len(spenders) if spenders else 0,
            "opted_in_whatsapp": sum(1 for c in customers.values() if c.whatsapp_opt_in),
        },
        "daily": [{"date": k, "new": len(v["new"]), "returning": len(v["returning"])} for k, v in daily.items()],
        "segments": [{"key": k, "label": csvc.SEGMENT_LABELS.get(k, k), "count": seg_counts.get(k, 0)} for k in csvc.SEGMENT_LABELS],
        "frequency": [{"bucket": k, "customers": v} for k, v in freq.items()],
        "dormant": [
            {"id": cid, "name": customers[cid].name, "customer_code": customers[cid].customer_code, "phone": customers[cid].phone,
             "days": csvc.days_since(st["last_visit_at"]), "visits": st["transactions"]} for cid, st in dormant[:25]
        ],
    }


@router.get("/campaigns")
def campaigns_report(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    camps = db.scalars(select(Campaign).where(Campaign.shop_id == ctx.shop_id, Campaign.status != "DRAFT").order_by(Campaign.start_at.desc())).all()
    return {"items": [serialize_campaign(db, c, with_metrics=True) for c in camps]}


@router.get("/loyalty")
def loyalty_report(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    shop_id = ctx.shop_id
    program = loyalty.get_program(db, shop_id)
    approaching, reached = [], 0
    if program:
        for acc in db.scalars(select(LoyaltyAccount).where(LoyaltyAccount.shop_id == shop_id, LoyaltyAccount.program_id == program.id, LoyaltyAccount.lifetime_qualifying_visits > 0)):
            p = loyalty.progress(db, program, acc)
            c = db.get(Customer, acc.customer_id)
            if not c or c.status != "ACTIVE":
                continue
            if p["lifetime_visits"] >= (program.milestones[0]["visit"] if program.milestones else 5):
                reached += 1
            if p["visits_to_next"] is not None and p["visits_to_next"] <= 2:
                approaching.append({"id": c.id, "name": c.name, "customer_code": c.customer_code, "visits": p["lifetime_visits"],
                                    "visits_to_next": p["visits_to_next"], "next_reward": p["next_reward_name"]})
    counts = dict(db.execute(select(Reward.status, func.count(Reward.id)).where(Reward.shop_id == shop_id).group_by(Reward.status)).all())
    issued = sum(v for k, v in counts.items() if k != "REVOKED")
    redeemed = counts.get("REDEEMED", 0)
    most = db.execute(select(Reward.name, func.count(Reward.id)).where(Reward.shop_id == shop_id, Reward.status == "REDEEMED")
                      .group_by(Reward.name).order_by(func.count(Reward.id).desc()).limit(8)).all()
    cost = db.scalar(select(func.coalesce(func.sum(RewardRedemption.discount_paise), 0)).where(RewardRedemption.shop_id == shop_id)) or 0
    by_source = db.execute(select(Reward.source, func.count(Reward.id)).where(Reward.shop_id == shop_id, Reward.status != "REVOKED").group_by(Reward.source)).all()
    return {
        "program": loyalty.serialize_program(db, program) if program else None,
        "approaching": sorted(approaching, key=lambda x: x["visits_to_next"])[:30],
        "customers_reached_first_milestone": reached,
        "counts": counts,
        "rewards_issued": issued,
        "rewards_redeemed": redeemed,
        "redemption_rate_percent": round(redeemed * 100 / issued, 1) if issued else 0,
        "most_redeemed": [{"name": n, "count": c} for n, c in most],
        "loyalty_cost_paise": int(cost),
        "by_source": [{"source": s, "count": c} for s, c in by_source],
    }


@router.get("/export")
def export(kind: str = "transactions", date_from: date | None = None, date_to: date | None = None,
           ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    buf = io.StringIO()
    w = csv.writer(buf)
    if kind == "transactions":
        d1, d2 = _range(date_from, date_to)
        start, _ = local_day_bounds_utc(d1)
        _, end = local_day_bounds_utc(d2)
        w.writerow(["Invoice", "Date (IST)", "Customer", "Customer code", "Items", "Subtotal", "Discount", "Total", "Payment", "Status"])
        for t in db.scalars(select(Transaction).where(Transaction.shop_id == ctx.shop_id, Transaction.completed_at >= start,
                                                     Transaction.completed_at < end).order_by(Transaction.completed_at)):
            w.writerow([t.invoice_number, to_local(t.completed_at).strftime("%Y-%m-%d %H:%M"),
                        t.customer.name if t.customer else "Walk-in", t.customer.customer_code if t.customer else "",
                        "; ".join(f"{i.product_name_snapshot} x{i.quantity}" for i in t.items),
                        t.subtotal_paise / 100, t.discount_paise / 100, t.total_paise / 100, t.payment_method, t.transaction_status])
        name = f"tth-sales-{d1}-{d2}.csv"
    elif kind == "customers":
        stats = csvc.customer_stats(db, ctx.shop_id)
        w.writerow(["Code", "Name", "Phone", "Birthday", "WhatsApp opt-in", "Registered", "Visits", "Total spend", "Last visit"])
        for c in db.scalars(select(Customer).where(Customer.shop_id == ctx.shop_id, Customer.status == "ACTIVE").order_by(Customer.customer_code)):
            st = stats.get(c.id, csvc.EMPTY_STATS)
            w.writerow([c.customer_code, c.name, c.phone, c.date_of_birth or "", "Yes" if c.whatsapp_opt_in else "No",
                        to_local(c.created_at).strftime("%Y-%m-%d"), st["transactions"], st["total_spend_paise"] / 100,
                        to_local(st["last_visit_at"]).strftime("%Y-%m-%d") if st.get("last_visit_at") else ""])
        name = "tth-customers.csv"
    elif kind == "rewards":
        w.writerow(["Customer", "Code", "Reward", "Source", "Status", "Earned", "Expires", "Redeemed"])
        for r in db.scalars(select(Reward).where(Reward.shop_id == ctx.shop_id).order_by(Reward.earned_at)):
            fmt = lambda d: to_local(d).strftime("%Y-%m-%d") if d else ""  # noqa: E731
            w.writerow([r.customer.name, r.customer.customer_code, r.name, r.source, r.status, fmt(r.earned_at), fmt(r.expires_at), fmt(r.redeemed_at)])
        name = "tth-rewards.csv"
    else:
        raise AppError(400, "INVALID_EXPORT", "Unknown export type")
    buf.seek(0)
    return StreamingResponse(iter(["\ufeff" + buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{name}"'})
