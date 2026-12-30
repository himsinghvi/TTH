import random
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.security import random_code
from app.core.timeutil import iso, local_day_bounds_utc, local_now, local_today, utcnow
from app.models import (
    Campaign,
    CampaignEvent,
    CampaignParticipant,
    Coupon,
    Customer,
    Product,
    Referral,
    Reward,
    RewardRedemption,
    Shop,
    Transaction,
    TransactionDiscount,
)
from app.modules.rewards.service import describe_reward_config, issue_reward
from app.shared.notify import customer_message, owner_alert
from app.shared.settings import shop_settings

CAMPAIGN_TYPES = {
    "VISIT_BASED": "Visit-based loyalty",
    "DISCOUNT": "Discount",
    "COMBO": "Product combo",
    "REFERRAL": "Referral",
    "BIRTHDAY": "Birthday",
    "LUCKY_DRAW": "Lucky draw",
    "WIN_BACK": "Win-back",
    "ENGAGEMENT": "Engagement",
}
AUDIENCES = ("ALL", "NEW", "EXISTING", "INACTIVE", "VIP")
STATUSES = ("DRAFT", "SCHEDULED", "ACTIVE", "PAUSED", "COMPLETED")

# --------------------------------------------------------------------------- rule evaluation

OPERATORS = {
    "EQUALS": lambda a, b: a == b,
    "NOT_EQUALS": lambda a, b: a != b,
    "GREATER_THAN": lambda a, b: a is not None and a > b,
    "GREATER_THAN_OR_EQUAL": lambda a, b: a is not None and a >= b,
    "LESS_THAN": lambda a, b: a is not None and a < b,
    "LESS_THAN_OR_EQUAL": lambda a, b: a is not None and a <= b,
    "IN": lambda a, b: a in (b or []),
    "BETWEEN": lambda a, b: a is not None and b[0] <= a <= b[1],
    "EXISTS": lambda a, b: (a is not None) == bool(b if b is not None else True),
}
CONDITION_FIELDS = {
    "bill_subtotal_paise", "lifetime_visits", "total_spend_paise", "days_since_last_visit",
    "hour_of_day", "day_of_week", "is_new_customer",
}


def evaluate_conditions(conditions: list | None, ctx: dict) -> bool:
    """Whitelist-only evaluator; unknown fields or operators never match."""
    for cond in conditions or []:
        field, op = cond.get("field"), cond.get("op")
        if field not in CONDITION_FIELDS or op not in OPERATORS:
            return False
        try:
            if not OPERATORS[op](ctx.get(field), cond.get("value")):
                return False
        except (TypeError, IndexError):
            return False
    return True


def _in_time_window(rules: dict) -> bool:
    now = local_now()
    days = rules.get("days_of_week")
    if days and now.weekday() not in days:
        return False
    window = rules.get("time_window")
    if not window or not window.get("start") or not window.get("end"):
        return True
    hm = now.strftime("%H:%M")
    start, end = window["start"], window["end"]
    return start <= hm < end if start <= end else (hm >= start or hm < end)


# --------------------------------------------------------------------------- lifecycle


def refresh_statuses(db: Session, shop_id: str) -> None:
    now = utcnow()
    for c in db.scalars(select(Campaign).where(Campaign.shop_id == shop_id, Campaign.status.in_(["SCHEDULED", "ACTIVE", "PAUSED"]))):
        if c.end_at < now:
            c.status = "COMPLETED"
        elif c.status == "SCHEDULED" and c.start_at <= now:
            c.status = "ACTIVE"
            c.activated_at = c.activated_at or now


def active_campaigns(db: Session, shop_id: str, types: list[str] | None = None) -> list[Campaign]:
    now = utcnow()
    q = select(Campaign).where(
        Campaign.shop_id == shop_id, Campaign.status == "ACTIVE", Campaign.start_at <= now, Campaign.end_at >= now
    )
    if types:
        q = q.where(Campaign.campaign_type.in_(types))
    return list(db.scalars(q.order_by(Campaign.start_at)))


def customer_context(db: Session, customer: Customer | None, exclude_txn_id: str | None = None, subtotal: int = 0) -> dict:
    now = local_now()
    ctx = {
        "bill_subtotal_paise": subtotal, "hour_of_day": now.hour, "day_of_week": now.weekday(),
        "lifetime_visits": 0, "total_spend_paise": 0, "days_since_last_visit": None, "is_new_customer": True,
        "last_visit_at": None,
    }
    if not customer:
        return ctx
    q = select(func.count(Transaction.id), func.coalesce(func.sum(Transaction.total_paise), 0), func.max(Transaction.completed_at)).where(
        Transaction.customer_id == customer.id, Transaction.transaction_status == "COMPLETED"
    )
    if exclude_txn_id:
        q = q.where(Transaction.id != exclude_txn_id)
    cnt, spend, last = db.execute(q).one()
    ctx.update(
        lifetime_visits=cnt, total_spend_paise=int(spend), last_visit_at=last, is_new_customer=cnt == 0,
        days_since_last_visit=(local_today() - (last + timedelta(hours=5, minutes=30)).date()).days if last else None,
    )
    return ctx


def audience_matches(db: Session, shop: Shop, c: Campaign, customer: Customer | None, ctx: dict) -> bool:
    aud = c.audience_type or "ALL"
    if aud == "ALL":
        return True
    if not customer:
        return False
    if aud == "NEW":
        return ctx["is_new_customer"] or customer.created_at >= c.start_at
    if aud == "EXISTING":
        return not ctx["is_new_customer"] and customer.created_at < c.start_at
    if aud == "INACTIVE":
        days = int((c.rules or {}).get("inactive_days") or shop_settings(shop)["segments"]["at_risk_days"])
        return ctx["days_since_last_visit"] is not None and ctx["days_since_last_visit"] >= days
    if aud == "VIP":
        return ctx["total_spend_paise"] >= shop_settings(shop)["segments"]["vip_min_spend_paise"]
    return False


def _benefit_count(db: Session, c: Campaign, customer_id: str | None, event_type: str, since: datetime | None = None) -> int:
    q = select(func.count(CampaignEvent.id)).where(
        CampaignEvent.campaign_id == c.id, CampaignEvent.event_type == event_type, CampaignEvent.is_void.is_(False)
    )
    if customer_id:
        q = q.where(CampaignEvent.customer_id == customer_id)
    if since:
        q = q.where(CampaignEvent.occurred_at >= since)
    return int(db.scalar(q) or 0)


def within_limits(db: Session, c: Campaign, customer_id: str | None, event_type: str) -> bool:
    limits = c.limits or {}
    if limits.get("total") and _benefit_count(db, c, None, event_type) >= int(limits["total"]):
        return False
    if customer_id and limits.get("per_customer") and _benefit_count(db, c, customer_id, event_type) >= int(limits["per_customer"]):
        return False
    return True


def join(db: Session, c: Campaign, customer: Customer) -> CampaignParticipant:
    p = db.scalar(select(CampaignParticipant).where(CampaignParticipant.campaign_id == c.id, CampaignParticipant.customer_id == customer.id))
    if not p:
        p = CampaignParticipant(shop_id=c.shop_id, campaign_id=c.id, customer_id=customer.id)
        db.add(p)
        db.flush()
    return p


def _eligible(db: Session, shop: Shop, c: Campaign, customer: Customer | None, ctx: dict) -> bool:
    rules = c.rules or {}
    if not _in_time_window(rules):
        return False
    if not audience_matches(db, shop, c, customer, ctx):
        return False
    return evaluate_conditions(rules.get("conditions"), ctx)


# --------------------------------------------------------------------------- cart discounts


def evaluate_cart(db: Session, shop: Shop, customer: Customer | None, lines: list[dict], subtotal: int) -> list[dict]:
    ctx = customer_context(db, customer, subtotal=subtotal)
    applied: list[dict] = []
    for c in active_campaigns(db, shop.id, ["DISCOUNT", "COMBO"]):
        rules = c.rules or {}
        if subtotal < int(rules.get("minimum_bill_paise") or 0):
            continue
        if not _eligible(db, shop, c, customer, ctx):
            continue
        if not within_limits(db, c, customer.id if customer else None, "DISCOUNT_APPLIED"):
            continue
        amount, label = 0, c.name
        if c.campaign_type == "DISCOUNT":
            value = int(rules.get("value") or 0)
            if rules.get("target") == "PRODUCT":
                ids = set(rules.get("product_ids") or [])
                for ln in lines:
                    if ln["product_id"] in ids:
                        if rules.get("discount_type") == "PERCENT":
                            amount += ln["unit_price_paise"] * ln["quantity"] * value // 100
                        else:
                            amount += min(value, ln["unit_price_paise"]) * ln["quantity"]
            else:
                amount = subtotal * value // 100 if rules.get("discount_type") == "PERCENT" else value
            if rules.get("max_discount_paise"):
                amount = min(amount, int(rules["max_discount_paise"]))
        else:
            ids = list(dict.fromkeys(rules.get("product_ids") or []))
            by_id = {ln["product_id"]: ln for ln in lines}
            if ids and all(i in by_id for i in ids):
                combos = min(by_id[i]["quantity"] for i in ids)
                regular = sum(by_id[i]["unit_price_paise"] for i in ids)
                per = regular - int(rules.get("combo_price_paise") or regular)
                if per > 0 and combos > 0:
                    amount = per * combos
                    label = f"{c.name}" + (f" ×{combos}" if combos > 1 else "")
        if amount > 0:
            applied.append({"campaign_id": c.id, "campaign_type": c.campaign_type, "label": label, "amount_paise": amount})
    return applied


# --------------------------------------------------------------------------- post-sale processing


def _issue_campaign_reward(db, shop, c, customer, cfg, source, txn_id, description) -> Reward | None:
    if not cfg or not cfg.get("type"):
        return None
    r = issue_reward(db, shop, customer, cfg, source, campaign_id=c.id, transaction_id=txn_id, description=description)
    if r:
        db.add(CampaignEvent(shop_id=shop.id, campaign_id=c.id, customer_id=customer.id, transaction_id=txn_id,
                             event_type="REWARD_ISSUED", event_data={"reward_id": r.id, "name": r.name}))
    return r


def post_transaction(db: Session, shop: Shop, txn: Transaction, customer: Customer | None, applied: list[dict], ctx_before: dict) -> list[Reward]:
    issued: list[Reward] = []
    for d in applied:
        db.add(CampaignEvent(shop_id=shop.id, campaign_id=d["campaign_id"], customer_id=customer.id if customer else None,
                             transaction_id=txn.id, event_type="DISCOUNT_APPLIED", amount_paise=d["amount_paise"],
                             event_data={"label": d["label"]}))
        if customer:
            join(db, db.get(Campaign, d["campaign_id"]), customer)
    if not customer:
        return issued

    ctx = dict(ctx_before, bill_subtotal_paise=txn.subtotal_paise)
    for c in active_campaigns(db, shop.id, ["VISIT_BASED", "LUCKY_DRAW", "WIN_BACK"]):
        rules = c.rules or {}
        if txn.total_paise < int(rules.get("minimum_bill_paise") or 0):
            continue
        if not _eligible(db, shop, c, customer, ctx):
            continue

        if c.campaign_type == "VISIT_BASED":
            if rules.get("max_visits_per_day"):
                start, _ = local_day_bounds_utc(local_today())
                if _benefit_count(db, c, customer.id, "VISIT", since=start) >= int(rules["max_visits_per_day"]):
                    continue
            p = join(db, c, customer)
            p.visits += 1
            db.add(CampaignEvent(shop_id=shop.id, campaign_id=c.id, customer_id=customer.id, transaction_id=txn.id,
                                 event_type="VISIT", event_data={"visit": p.visits}))
            for m in rules.get("milestones") or []:
                if int(m.get("visit", 0)) == p.visits and within_limits(db, c, customer.id, "REWARD_ISSUED"):
                    r = _issue_campaign_reward(db, shop, c, customer, m.get("reward"), "CAMPAIGN", txn.id,
                                               f"{c.name}: visit {p.visits}")
                    if r:
                        issued.append(r)
                        customer_message(db, shop, customer, "REWARD_READY", {"reward": r.name}, dedupe_key=f"reward:{r.id}")

        elif c.campaign_type == "LUCKY_DRAW":
            per_day = int(rules.get("max_entries_per_day") or 1)
            start, _ = local_day_bounds_utc(local_today())
            if _benefit_count(db, c, customer.id, "ENTRY", since=start) >= per_day:
                continue
            if not within_limits(db, c, customer.id, "ENTRY"):
                continue
            join(db, c, customer)
            code = f"LC-{random_code(6)}"
            db.add(Coupon(shop_id=shop.id, campaign_id=c.id, customer_id=customer.id, transaction_id=txn.id, code=code))
            db.add(CampaignEvent(shop_id=shop.id, campaign_id=c.id, customer_id=customer.id, transaction_id=txn.id,
                                 event_type="ENTRY", event_data={"coupon": code}))

        elif c.campaign_type == "WIN_BACK":
            days = int(rules.get("inactive_days") or 15)
            if ctx_before["days_since_last_visit"] is None or ctx_before["days_since_last_visit"] < days:
                continue
            if not within_limits(db, c, customer.id, "REWARD_ISSUED"):
                continue
            join(db, c, customer)
            r = _issue_campaign_reward(db, shop, c, customer, c.reward, "WIN_BACK", txn.id, f"Welcome back after {ctx_before['days_since_last_visit']} days")
            if r:
                issued.append(r)
                customer_message(db, shop, customer, "REWARD_READY", {"reward": r.name}, dedupe_key=f"reward:{r.id}")

    issued += _complete_referral(db, shop, txn, customer)
    return issued


def _complete_referral(db: Session, shop: Shop, txn: Transaction, customer: Customer) -> list[Reward]:
    ref = db.scalar(select(Referral).where(Referral.referred_id == customer.id, Referral.status == "PENDING"))
    if not ref:
        return []
    c = db.get(Campaign, ref.campaign_id) if ref.campaign_id else None
    if not c or c.status != "ACTIVE" or not (c.start_at <= utcnow() <= c.end_at):
        c = next(iter(active_campaigns(db, shop.id, ["REFERRAL"])), None)
    if not c:
        return []
    if txn.total_paise < int((c.rules or {}).get("minimum_bill_paise") or 0):
        return []
    referrer = db.get(Customer, ref.referrer_id)
    if not referrer or referrer.status != "ACTIVE" or not within_limits(db, c, referrer.id, "REWARD_ISSUED"):
        ref.status = "VOID"
        return []
    ref.status, ref.completed_at, ref.completed_transaction_id, ref.campaign_id = "COMPLETED", utcnow(), txn.id, c.id
    join(db, c, customer)
    join(db, c, referrer)
    out = []
    reward_cfg = c.reward or {}
    r1 = _issue_campaign_reward(db, shop, c, customer, reward_cfg.get("referred"), "REFERRAL", txn.id, f"Referred by {referrer.name}")
    r2 = _issue_campaign_reward(db, shop, c, referrer, reward_cfg.get("referrer"), "REFERRAL", txn.id, f"For referring {customer.name}")
    if r1:
        out.append(r1)
    if r2:
        customer_message(db, shop, referrer, "REFERRAL_DONE", {"reward": r2.name}, dedupe_key=f"refdone:{ref.id}")
    owner_alert(db, shop.id, "REFERRAL", "Referral completed", f"{customer.name}'s first visit completed {referrer.name}'s referral.",
                customer_id=referrer.id, link=f"/admin/customers/{referrer.id}")
    return out


def ensure_birthday_rewards(db: Session, shop: Shop, customer: Customer) -> Reward | None:
    if not customer.date_of_birth:
        return None
    today = local_today()
    dob = customer.date_of_birth
    try:
        bday = date(today.year, dob.month, dob.day)
    except ValueError:
        bday = date(today.year, 2, 28)
    for c in active_campaigns(db, shop.id, ["BIRTHDAY"]):
        window = int((c.rules or {}).get("window_days") or 0)
        if not (bday <= today <= bday + timedelta(days=window)):
            continue
        already = db.scalar(
            select(func.count(CampaignEvent.id)).where(
                CampaignEvent.campaign_id == c.id, CampaignEvent.customer_id == customer.id,
                CampaignEvent.event_type == "REWARD_ISSUED", CampaignEvent.occurred_at >= datetime(today.year, 1, 1),
            )
        )
        if already:
            continue
        join(db, c, customer)
        r = _issue_campaign_reward(db, shop, c, customer, c.reward, "BIRTHDAY", None, f"Happy birthday from {shop.name}!")
        if r:
            customer_message(db, shop, customer, "BIRTHDAY", {"reward": r.name}, dedupe_key=f"birthday:{customer.id}:{today.year}")
            owner_alert(db, shop.id, "BIRTHDAY", f"It's {customer.name}'s birthday", f"{r.name} added to their wallet.",
                        customer_id=customer.id, link=f"/admin/customers/{customer.id}", dedupe_key=f"bday-alert:{customer.id}:{today.year}")
            return r
    return None


def reverse_for_transaction(db: Session, txn: Transaction, reason: str) -> None:
    for ev in db.scalars(select(CampaignEvent).where(CampaignEvent.transaction_id == txn.id, CampaignEvent.is_void.is_(False))):
        ev.is_void = True
        if ev.event_type == "VISIT" and ev.customer_id:
            p = db.scalar(select(CampaignParticipant).where(CampaignParticipant.campaign_id == ev.campaign_id,
                                                            CampaignParticipant.customer_id == ev.customer_id))
            if p and p.visits > 0:
                p.visits -= 1
    for cp in db.scalars(select(Coupon).where(Coupon.transaction_id == txn.id, Coupon.status == "ENTERED")):
        cp.status = "VOID"
    for r in db.scalars(select(Reward).where(Reward.source_transaction_id == txn.id, Reward.status == "AVAILABLE")):
        r.status = "REVOKED"
        r.revoked_reason = reason
    for ref in db.scalars(select(Referral).where(Referral.completed_transaction_id == txn.id)):
        ref.status, ref.completed_at, ref.completed_transaction_id = "PENDING", None, None


# --------------------------------------------------------------------------- draws & engagement


def run_draw(db: Session, shop: Shop, c: Campaign, winners: int, actor_id: str) -> list[dict]:
    if c.campaign_type != "LUCKY_DRAW":
        raise AppError(400, "NOT_A_DRAW", "Only lucky draw campaigns can run a draw")
    entries = list(db.scalars(select(Coupon).where(Coupon.campaign_id == c.id, Coupon.status == "ENTERED")))
    already_won = set(db.scalars(select(Coupon.customer_id).where(Coupon.campaign_id == c.id, Coupon.status == "WON")))
    pool = [e for e in entries if e.customer_id not in already_won]
    if not pool:
        raise AppError(400, "NO_ENTRIES", "There are no eligible entries for this draw")
    rng = random.SystemRandom()
    results = []
    for _ in range(max(1, winners)):
        if not pool:
            break
        win = rng.choice(pool)
        win.status = "WON"
        pool = [e for e in pool if e.customer_id != win.customer_id]
        cust = db.get(Customer, win.customer_id)
        r = _issue_campaign_reward(db, shop, c, cust, c.reward, "DRAW", None, f"Lucky draw winner ({win.code})")
        db.add(CampaignEvent(shop_id=shop.id, campaign_id=c.id, customer_id=cust.id, event_type="WINNER",
                             event_data={"coupon": win.code, "reward": r.name if r else (c.reward or {}).get("name")}))
        customer_message(db, shop, cust, "REWARD_READY", {"reward": r.name if r else (c.reward or {}).get("name", "prize")},
                         dedupe_key=f"draw:{win.id}")
        results.append({"customer_id": cust.id, "customer_name": cust.name, "customer_code": cust.customer_code,
                        "coupon": win.code, "reward": r.name if r else (c.reward or {}).get("name")})
    return results


def add_entry(db: Session, shop: Shop, c: Campaign, customer: Customer, text: str, source: str) -> CampaignEvent:
    if c.campaign_type != "ENGAGEMENT":
        raise AppError(400, "NOT_ENGAGEMENT", "Entries are only for engagement campaigns")
    if c.status != "ACTIVE":
        raise AppError(400, "CAMPAIGN_INACTIVE", "This campaign is not active")
    text = (text or "").strip()
    if len(text) < 2:
        raise AppError(422, "EMPTY_ENTRY", "Please write an entry")
    per = int((c.limits or {}).get("per_customer") or 0)
    if per and _benefit_count(db, c, customer.id, "ENTRY") >= per:
        raise AppError(400, "ENTRY_LIMIT", "Entry limit reached for this campaign")
    join(db, c, customer)
    ev = CampaignEvent(shop_id=shop.id, campaign_id=c.id, customer_id=customer.id, event_type="ENTRY",
                       event_data={"text": text[:500], "source": source})
    db.add(ev)
    db.flush()
    return ev


def pick_engagement_winner(db: Session, shop: Shop, c: Campaign, entry_id: str) -> dict:
    ev = db.get(CampaignEvent, entry_id)
    if not ev or ev.campaign_id != c.id or ev.event_type != "ENTRY":
        raise AppError(404, "NOT_FOUND", "Entry not found")
    if ev.event_data.get("winner"):
        raise AppError(400, "ALREADY_WINNER", "This entry has already won")
    per_day = int((c.rules or {}).get("winners_per_day") or 0)
    if per_day:
        start, _ = local_day_bounds_utc(local_today())
        if _benefit_count(db, c, None, "WINNER", since=start) >= per_day:
            raise AppError(400, "WINNER_LIMIT", "Today's winner has already been picked")
    ev.event_data = {**ev.event_data, "winner": True}
    cust = db.get(Customer, ev.customer_id)
    r = _issue_campaign_reward(db, shop, c, cust, c.reward, "ENGAGEMENT", None, f"{c.name} winner")
    db.add(CampaignEvent(shop_id=shop.id, campaign_id=c.id, customer_id=cust.id, event_type="WINNER", event_data={"entry_id": ev.id}))
    customer_message(db, shop, cust, "REWARD_READY", {"reward": r.name if r else "prize"}, dedupe_key=f"engage:{ev.id}")
    return {"customer_name": cust.name, "reward": r.name if r else None}


# --------------------------------------------------------------------------- reporting helpers


def campaign_metrics(db: Session, c: Campaign) -> dict:
    participants = db.scalar(select(func.count(CampaignParticipant.id)).where(CampaignParticipant.campaign_id == c.id)) or 0
    issued = db.scalar(select(func.count(Reward.id)).where(Reward.campaign_id == c.id, Reward.status != "REVOKED")) or 0
    redeemed = db.scalar(select(func.count(Reward.id)).where(Reward.campaign_id == c.id, Reward.status == "REDEEMED")) or 0
    reward_cost = db.scalar(
        select(func.coalesce(func.sum(RewardRedemption.discount_paise), 0))
        .join(Reward, Reward.id == RewardRedemption.reward_id)
        .where(Reward.campaign_id == c.id)
    ) or 0
    discount_given = db.scalar(
        select(func.coalesce(func.sum(TransactionDiscount.amount_paise), 0))
        .join(Transaction, Transaction.id == TransactionDiscount.transaction_id)
        .where(TransactionDiscount.campaign_id == c.id, Transaction.transaction_status == "COMPLETED")
    ) or 0
    txn_ids = select(CampaignEvent.transaction_id).where(
        CampaignEvent.campaign_id == c.id, CampaignEvent.is_void.is_(False), CampaignEvent.transaction_id.is_not(None)
    )
    attributed = db.scalar(
        select(func.coalesce(func.sum(Transaction.total_paise), 0)).where(Transaction.id.in_(txn_ids), Transaction.transaction_status == "COMPLETED")
    ) or 0
    entries = db.scalar(select(func.count(CampaignEvent.id)).where(CampaignEvent.campaign_id == c.id, CampaignEvent.event_type == "ENTRY", CampaignEvent.is_void.is_(False))) or 0
    new_customers = db.scalar(
        select(func.count(CampaignParticipant.id)).join(Customer, Customer.id == CampaignParticipant.customer_id).where(
            CampaignParticipant.campaign_id == c.id, Customer.created_at >= c.start_at, Customer.created_at <= c.end_at
        )
    ) or 0
    cost = int(reward_cost) + int(discount_given)
    return {
        "participants": participants,
        "rewards_issued": issued,
        "rewards_redeemed": redeemed,
        "redemption_rate": round(redeemed * 100 / issued, 1) if issued else 0,
        "discount_given_paise": int(discount_given),
        "reward_cost_paise": int(reward_cost),
        "total_cost_paise": cost,
        "attributed_revenue_paise": int(attributed),
        "entries": entries,
        "new_customers": new_customers,
        "roi_percent": round((int(attributed) - cost) * 100 / cost, 1) if cost else None,
    }


def describe_campaign(db: Session, c: Campaign) -> str:
    r = c.rules or {}
    reward = describe_reward_config(db, c.shop_id, c.reward) if (c.reward or {}).get("type") or (c.reward or {}).get("name") else None
    names = lambda ids: " + ".join(p.name for p in db.scalars(select(Product).where(Product.id.in_(ids or []))))  # noqa: E731
    t = c.campaign_type
    if t == "VISIT_BASED":
        parts = [f"{m['visit']} visits: {describe_reward_config(db, c.shop_id, m.get('reward'))}" for m in r.get("milestones") or []]
        return " · ".join(parts) or "Visit milestones"
    if t == "DISCOUNT":
        v = int(r.get("value") or 0)
        amount = f"{v}% off" if r.get("discount_type") == "PERCENT" else f"₹{v / 100:g} off"
        target = names(r.get("product_ids")) if r.get("target") == "PRODUCT" else "the bill"
        window = r.get("time_window") or {}
        when = f" between {window['start']}–{window['end']}" if window.get("start") else ""
        return f"{amount} {('each ' + target) if r.get('target') == 'PRODUCT' else 'on ' + target}{when}"
    if t == "COMBO":
        return f"{names(r.get('product_ids'))} for ₹{int(r.get('combo_price_paise') or 0) / 100:g}"
    if t == "REFERRAL":
        rc = c.reward or {}
        return f"Bring a friend: you get {describe_reward_config(db, c.shop_id, rc.get('referrer'))}, your friend gets {describe_reward_config(db, c.shop_id, rc.get('referred'))}"
    if t == "BIRTHDAY":
        return f"{reward or 'A treat'} on your birthday"
    if t == "LUCKY_DRAW":
        return f"Every bill above ₹{int(r.get('minimum_bill_paise') or 0) / 100:g} = 1 lucky entry. Prize: {reward or 'Surprise'}"
    if t == "WIN_BACK":
        return f"Come back after {r.get('inactive_days') or 15}+ days and get {reward or 'a treat'}"
    if t == "ENGAGEMENT":
        return f"{r.get('prompt') or 'Share your story'} Winner gets {reward or 'a prize'}"
    return c.description or ""


def serialize_campaign(db: Session, c: Campaign, with_metrics: bool = False) -> dict:
    out = {
        "id": c.id,
        "name": c.name,
        "description": c.description,
        "summary": describe_campaign(db, c),
        "campaign_type": c.campaign_type,
        "campaign_type_label": CAMPAIGN_TYPES.get(c.campaign_type, c.campaign_type),
        "template_key": c.template_key,
        "status": c.status,
        "start_at": iso(c.start_at),
        "end_at": iso(c.end_at),
        "audience_type": c.audience_type,
        "rules": c.rules or {},
        "reward": c.reward or {},
        "reward_name": describe_reward_config(db, c.shop_id, c.reward) if (c.reward or {}).get("type") or (c.reward or {}).get("name") else None,
        "limits": c.limits or {},
        "message_template": c.message_template,
        "channels": c.channels or [],
        "budget_limit_paise": c.budget_limit_paise,
        "version": c.version,
        "created_at": iso(c.created_at),
        "activated_at": iso(c.activated_at),
    }
    if with_metrics:
        out["metrics"] = campaign_metrics(db, c)
    return out
