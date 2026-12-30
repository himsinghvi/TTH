import re
from datetime import date

from sqlalchemy import case, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.security import random_token
from app.core.timeutil import iso, local_today, to_local, utcnow
from app.models import (
    Customer,
    CustomerQRCode,
    LoyaltyAccount,
    Product,
    ProductCategory,
    Referral,
    Shop,
    Transaction,
    TransactionItem,
)
from app.shared.audit import audit
from app.shared.notify import customer_message, owner_alert
from app.shared.settings import shop_settings

SEGMENT_LABELS = {
    "NEWBIE": "Newbie",
    "REGULAR": "Regular",
    "CHAI_LOVER": "Chai Lover",
    "COFFEE_FAN": "Coffee Fan",
    "VIP": "VIP",
    "AT_RISK": "At Risk",
    "LOST": "Lost",
    "CHAMPION": "Champion",
}


def normalize_phone(raw: str) -> str:
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if not re.fullmatch(r"[6-9]\d{9}", digits):
        raise AppError(422, "INVALID_PHONE", "Enter a valid 10-digit Indian mobile number")
    return digits


def mask_phone(phone: str) -> str:
    return f"{phone[:2]}XXXXXX{phone[-2:]}" if len(phone) >= 4 else phone


def _next_customer_code(db: Session, shop_id: str) -> str:
    codes = db.scalars(select(Customer.customer_code).where(Customer.shop_id == shop_id)).all()
    nums = [int(c.split("-")[-1]) for c in codes if c.split("-")[-1].isdigit()]
    return f"TTH-{(max(nums) if nums else 100) + 1:06d}"


def find_referrer(db: Session, shop_id: str, code: str | None) -> Customer | None:
    """A referral code is the friend's mobile number (any format: +91, spaces, dashes). Older word codes still work."""
    code = (code or "").strip()
    if not code:
        return None
    digits = re.sub(r"\D", "", code)
    if len(digits) >= 10:
        try:
            friend = find_by_phone(db, shop_id, normalize_phone(digits))
        except AppError:
            friend = None
        if friend:
            return friend
    return db.scalar(select(Customer).where(Customer.shop_id == shop_id, Customer.status == "ACTIVE",
                                            func.upper(Customer.referral_code) == code.upper()))


def sync_referral_codes(db: Session) -> int:
    """Make every customer's referral code their mobile number (codes used to be random words)."""
    n = db.execute(update(Customer).where(Customer.referral_code != Customer.phone).values(referral_code=Customer.phone)).rowcount
    db.commit()
    return n or 0


def referral_counts(db: Session, shop_id: str, customer_ids: list[str] | None = None) -> dict[str, dict]:
    q = (
        select(Referral.referrer_id, func.count(Referral.id),
               func.sum(case((Referral.status == "COMPLETED", 1), else_=0)))
        .where(Referral.shop_id == shop_id)
        .group_by(Referral.referrer_id)
    )
    if customer_ids is not None:
        q = q.where(Referral.referrer_id.in_(customer_ids))
    return {cid: {"total": int(total), "completed": int(done or 0)} for cid, total, done in db.execute(q)}


NO_REFERRALS = {"total": 0, "completed": 0}


def active_qr(db: Session, customer_id: str) -> CustomerQRCode | None:
    return db.scalar(
        select(CustomerQRCode).where(CustomerQRCode.customer_id == customer_id, CustomerQRCode.is_active.is_(True))
    )


def issue_qr(db: Session, customer: Customer) -> CustomerQRCode:
    for old in db.scalars(select(CustomerQRCode).where(CustomerQRCode.customer_id == customer.id, CustomerQRCode.is_active.is_(True))):
        old.is_active = False
        old.revoked_at = utcnow()
    qr = CustomerQRCode(shop_id=customer.shop_id, customer_id=customer.id, token=random_token(18))
    db.add(qr)
    db.flush()
    return qr


def find_by_phone(db: Session, shop_id: str, phone: str) -> Customer | None:
    return db.scalar(select(Customer).where(Customer.shop_id == shop_id, Customer.phone == phone, Customer.status == "ACTIVE"))


def find_by_qr(db: Session, shop_id: str, token: str) -> Customer | None:
    """Accepts a card link, the raw QR token, the printed card number (TTH-000101) or a mobile number."""
    token = token.strip()
    if "/" in token:
        token = token.rstrip("/").split("/")[-1].split("?")[0]
    qr = db.scalar(select(CustomerQRCode).where(CustomerQRCode.token == token, CustomerQRCode.shop_id == shop_id))
    if not qr:
        c = db.scalar(select(Customer).where(Customer.shop_id == shop_id, func.upper(Customer.customer_code) == token.upper()))
        if not c:
            digits = "".join(ch for ch in token if ch.isdigit())
            if len(digits) >= 10:
                c = db.scalar(select(Customer).where(Customer.shop_id == shop_id, Customer.phone == digits[-10:]))
        return c if c and c.status == "ACTIVE" else None
    if not qr.is_active:
        raise AppError(410, "QR_REVOKED", "This QR card has been replaced. Ask the customer for their new card.")
    c = db.get(Customer, qr.customer_id)
    return c if c and c.status == "ACTIVE" else None


def create_customer(
    db: Session, shop: Shop, *, name: str, phone: str, date_of_birth: date | None = None,
    preferred_product_id: str | None = None, whatsapp_opt_in: bool = False, consent_source: str = "COUNTER",
    referral_code: str | None = None, source: str = "COUNTER", notes: str | None = None,
    actor_id: str | None = None, actor_type: str = "USER",
) -> tuple[Customer, bool]:
    """Returns (customer, created). An existing phone returns the existing customer."""
    phone = normalize_phone(phone)
    name = " ".join((name or "").split())
    if len(name) < 2:
        raise AppError(422, "INVALID_NAME", "Enter the customer's name")
    existing = db.scalar(select(Customer).where(Customer.shop_id == shop.id, Customer.phone == phone))
    if existing:
        if existing.status != "ACTIVE":
            raise AppError(409, "CUSTOMER_DELETED", "This number belonged to a deleted customer record")
        return existing, False

    referrer = None
    if referral_code and referral_code.strip():
        referrer = find_referrer(db, shop.id, referral_code)
        if not referrer:
            raise AppError(422, "INVALID_REFERRAL", "No TTH customer has that mobile number. Check your friend's number, or leave it empty.")

    now = utcnow()
    c = Customer(
        shop_id=shop.id,
        customer_code=_next_customer_code(db, shop.id),
        name=name.title() if name.islower() else name,
        phone=phone,
        date_of_birth=date_of_birth,
        preferred_product_id=preferred_product_id or None,
        whatsapp_opt_in=whatsapp_opt_in,
        consent_at=now if whatsapp_opt_in else None,
        consent_source=consent_source if whatsapp_opt_in else None,
        source="REFERRAL" if referrer else source,
        referral_code=phone,
        notes=notes,
    )
    db.add(c)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(Customer).where(Customer.shop_id == shop.id, Customer.phone == phone))
        if existing:
            return existing, False
        raise
    issue_qr(db, c)

    from app.modules.loyalty.service import get_account, get_program

    program = get_program(db, shop.id)
    if program:
        get_account(db, c, program)

    if referrer:
        from app.modules.campaigns.service import active_campaigns

        camp = next(iter(active_campaigns(db, shop.id, ["REFERRAL"])), None)
        db.add(Referral(shop_id=shop.id, referrer_id=referrer.id, referred_id=c.id, campaign_id=camp.id if camp else None))
        owner_alert(db, shop.id, "REFERRAL", "New referral", f"{referrer.name} referred {c.name}.", customer_id=c.id,
                    link=f"/admin/customers/{c.id}")

    customer_message(db, shop, c, "WELCOME", dedupe_key=f"welcome:{c.id}")
    audit(db, shop.id, "CUSTOMER_CREATED", "customer", c.id, {"source": c.source}, actor_id, actor_type)
    return c, True


# --------------------------------------------------------------------------- stats & segments


def customer_stats(db: Session, shop_id: str, customer_ids: list[str] | None = None) -> dict[str, dict]:
    tq = (
        select(
            Transaction.customer_id,
            func.count(Transaction.id),
            func.coalesce(func.sum(Transaction.total_paise), 0),
            func.max(Transaction.completed_at),
        )
        .where(Transaction.shop_id == shop_id, Transaction.transaction_status == "COMPLETED", Transaction.customer_id.is_not(None))
        .group_by(Transaction.customer_id)
    )
    if customer_ids is not None:
        tq = tq.where(Transaction.customer_id.in_(customer_ids))
    out: dict[str, dict] = {}
    for cid, cnt, spend, last in db.execute(tq):
        out[cid] = {"transactions": cnt, "total_spend_paise": int(spend), "last_visit_at": last, "tea_qty": 0, "coffee_qty": 0, "items_qty": 0}

    iq = (
        select(
            Transaction.customer_id,
            func.sum(TransactionItem.quantity),
            func.sum(case((func.lower(TransactionItem.category_snapshot) == "tea", TransactionItem.quantity), else_=0)),
            func.sum(case((func.lower(TransactionItem.category_snapshot) == "coffee", TransactionItem.quantity), else_=0)),
        )
        .join(Transaction, Transaction.id == TransactionItem.transaction_id)
        .where(Transaction.shop_id == shop_id, Transaction.transaction_status == "COMPLETED", Transaction.customer_id.is_not(None))
        .group_by(Transaction.customer_id)
    )
    if customer_ids is not None:
        iq = iq.where(Transaction.customer_id.in_(customer_ids))
    for cid, qty, tea, coffee in db.execute(iq):
        if cid in out:
            out[cid].update(items_qty=int(qty or 0), tea_qty=int(tea or 0), coffee_qty=int(coffee or 0))

    aq = select(LoyaltyAccount.customer_id, LoyaltyAccount.lifetime_qualifying_visits).where(LoyaltyAccount.shop_id == shop_id)
    if customer_ids is not None:
        aq = aq.where(LoyaltyAccount.customer_id.in_(customer_ids))
    for cid, visits in db.execute(aq):
        out.setdefault(cid, {"transactions": 0, "total_spend_paise": 0, "last_visit_at": None, "tea_qty": 0, "coffee_qty": 0, "items_qty": 0})
        out[cid]["loyalty_visits"] = visits
    return out


EMPTY_STATS = {"transactions": 0, "total_spend_paise": 0, "last_visit_at": None, "tea_qty": 0, "coffee_qty": 0, "items_qty": 0, "loyalty_visits": 0}


def days_since(dt) -> int | None:
    if not dt:
        return None
    return (local_today() - to_local(dt).date()).days


def segments_for(stats: dict, settings: dict, champion_min_visits: int | None = None) -> list[str]:
    cfg = settings["segments"]
    visits = stats.get("transactions", 0)
    segs: list[str] = []
    if visits <= 1:
        segs.append("NEWBIE")
    if visits >= cfg["regular_min_visits"]:
        segs.append("REGULAR")
    if stats.get("total_spend_paise", 0) >= cfg["vip_min_spend_paise"]:
        segs.append("VIP")
    if champion_min_visits and visits >= champion_min_visits and visits >= cfg["regular_min_visits"]:
        segs.append("CHAMPION")
    items = stats.get("items_qty", 0)
    if items >= 3:
        share = cfg["favourite_share_percent"] / 100
        if stats.get("tea_qty", 0) / items >= share:
            segs.append("CHAI_LOVER")
        elif stats.get("coffee_qty", 0) / items >= share:
            segs.append("COFFEE_FAN")
    d = days_since(stats.get("last_visit_at"))
    if d is not None:
        if d >= cfg["lost_days"]:
            segs.append("LOST")
        elif d >= cfg["at_risk_days"]:
            segs.append("AT_RISK")
    return segs


def champion_threshold(all_stats: dict[str, dict]) -> int | None:
    counts = sorted((s.get("transactions", 0) for s in all_stats.values() if s.get("transactions")), reverse=True)
    if len(counts) < 5:
        return None
    return counts[max(0, len(counts) // 10 - 1)]


def serialize_customer(c: Customer, stats: dict | None = None, segments: list[str] | None = None, mask: bool = False,
                       referrals: dict | None = None) -> dict:
    s = stats or EMPTY_STATS
    tx = s.get("transactions", 0)
    return {
        "id": c.id,
        "customer_code": c.customer_code,
        "name": c.name,
        "phone": mask_phone(c.phone) if mask else c.phone,
        "date_of_birth": c.date_of_birth.isoformat() if c.date_of_birth else None,
        "preferred_product_id": c.preferred_product_id,
        "preferred_product_name": c.preferred_product.name if c.preferred_product else None,
        "whatsapp_opt_in": c.whatsapp_opt_in,
        "consent_at": iso(c.consent_at),
        "consent_source": c.consent_source,
        "source": c.source,
        "referral_code": c.referral_code,
        "referral_counts": referrals or NO_REFERRALS,
        "notes": c.notes,
        "status": c.status,
        "deletion_requested_at": iso(c.deletion_requested_at),
        "created_at": iso(c.created_at),
        "stats": {
            "transactions": tx,
            "loyalty_visits": s.get("loyalty_visits", 0),
            "total_spend_paise": s.get("total_spend_paise", 0),
            "average_bill_paise": (s.get("total_spend_paise", 0) // tx) if tx else 0,
            "last_visit_at": iso(s.get("last_visit_at")),
            "days_since_last_visit": days_since(s.get("last_visit_at")),
        },
        "segments": segments or [],
    }


def favourite_products(db: Session, customer_id: str, limit: int = 3) -> list[dict]:
    rows = db.execute(
        select(TransactionItem.product_name_snapshot, func.sum(TransactionItem.quantity).label("q"))
        .join(Transaction, Transaction.id == TransactionItem.transaction_id)
        .where(Transaction.customer_id == customer_id, Transaction.transaction_status == "COMPLETED")
        .group_by(TransactionItem.product_name_snapshot)
        .order_by(func.sum(TransactionItem.quantity).desc())
        .limit(limit)
    ).all()
    return [{"name": n, "quantity": int(q)} for n, q in rows]


def product_category_name(db: Session, product: Product) -> str | None:
    cat = db.get(ProductCategory, product.category_id)
    return cat.name if cat else None


def customer_segments(db: Session, shop: Shop, customer: Customer) -> tuple[dict, list[str]]:
    settings = shop_settings(shop)
    stats = customer_stats(db, shop.id, [customer.id]).get(customer.id, EMPTY_STATS)
    return stats, segments_for(stats, settings)
