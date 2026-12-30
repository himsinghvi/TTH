from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.timeutil import iso, utcnow
from app.models import Customer, Product, Reward, Shop

REWARD_TYPES = ("FREE_PRODUCT", "MAX_VALUE_ITEM", "FLAT_DISCOUNT")


def resolve_product(db: Session, shop_id: str, cfg: dict) -> Product | None:
    if cfg.get("product_id"):
        p = db.get(Product, cfg["product_id"])
        return p if p and p.shop_id == shop_id else None
    if cfg.get("sku"):
        return db.scalar(select(Product).where(Product.shop_id == shop_id, Product.sku == cfg["sku"]))
    return None


def describe_reward_config(db: Session, shop_id: str, cfg: dict | None) -> str:
    if not cfg or not cfg.get("type"):
        return (cfg or {}).get("name") or "Reward"
    if cfg.get("name"):
        return cfg["name"]
    t = cfg["type"]
    if t == "FREE_PRODUCT":
        p = resolve_product(db, shop_id, cfg)
        return f"Free {p.name}" if p else "Free item"
    if t == "MAX_VALUE_ITEM":
        return f"Any drink up to ₹{(cfg.get('max_value_paise') or 0) // 100}"
    return f"₹{(cfg.get('value_paise') or 0) // 100} off"


def issue_reward(
    db: Session,
    shop: Shop,
    customer: Customer,
    cfg: dict,
    source: str,
    campaign_id: str | None = None,
    loyalty_event_id: str | None = None,
    transaction_id: str | None = None,
    description: str | None = None,
) -> Reward | None:
    rtype = cfg.get("type")
    if rtype not in REWARD_TYPES:
        return None
    product = resolve_product(db, shop.id, cfg) if rtype == "FREE_PRODUCT" else None
    if rtype == "FREE_PRODUCT" and not product:
        return None
    validity = cfg.get("validity_days")
    reward = Reward(
        shop_id=shop.id,
        customer_id=customer.id,
        name=describe_reward_config(db, shop.id, cfg),
        description=description,
        reward_type=rtype,
        product_id=product.id if product else None,
        category_names=cfg.get("category_names"),
        value_paise=product.selling_price_paise if product else int(cfg.get("value_paise") or 0),
        max_value_paise=cfg.get("max_value_paise"),
        source=source,
        campaign_id=campaign_id,
        loyalty_event_id=loyalty_event_id,
        source_transaction_id=transaction_id,
        status="AVAILABLE",
        expires_at=utcnow() + timedelta(days=int(validity)) if validity else None,
    )
    db.add(reward)
    db.flush()
    return reward


def expire_rewards(db: Session, shop_id: str) -> None:
    db.execute(
        update(Reward)
        .where(Reward.shop_id == shop_id, Reward.status == "AVAILABLE", Reward.expires_at.is_not(None), Reward.expires_at < utcnow())
        .values(status="EXPIRED")
    )


def serialize_reward(r: Reward) -> dict:
    return {
        "id": r.id,
        "customer_id": r.customer_id,
        "customer_name": r.customer.name if r.customer else None,
        "customer_code": r.customer.customer_code if r.customer else None,
        "name": r.name,
        "description": r.description,
        "reward_type": r.reward_type,
        "product_id": r.product_id,
        "product_name": r.product.name if r.product else None,
        "category_names": r.category_names,
        "value_paise": r.value_paise,
        "max_value_paise": r.max_value_paise,
        "source": r.source,
        "campaign_id": r.campaign_id,
        "status": r.status,
        "earned_at": iso(r.earned_at),
        "expires_at": iso(r.expires_at),
        "redeemed_at": iso(r.redeemed_at),
        "revoked_reason": r.revoked_reason,
    }


def reward_discount(reward: Reward, lines: list[dict], consumed: dict[str, int]) -> int:
    """Discount a reward gives on the cart. `consumed` tracks units already made free."""

    def available(line: dict) -> int:
        return line["quantity"] - consumed.get(line["product_id"], 0)

    if reward.reward_type == "FREE_PRODUCT":
        for line in lines:
            if line["product_id"] == reward.product_id and available(line) > 0:
                consumed[line["product_id"]] = consumed.get(line["product_id"], 0) + 1
                return line["unit_price_paise"]
        name = reward.product.name if reward.product else "the item"
        raise AppError(400, "REWARD_ITEM_MISSING", f"Add {name} to the bill to redeem '{reward.name}'")

    if reward.reward_type == "MAX_VALUE_ITEM":
        cats = [c.lower() for c in (reward.category_names or [])]
        eligible = [ln for ln in lines if available(ln) > 0 and (not cats or (ln.get("category") or "").lower() in cats)]
        if not eligible:
            label = "/".join(reward.category_names or []) or "an item"
            raise AppError(400, "REWARD_ITEM_MISSING", f"Add {label} to the bill to redeem '{reward.name}'")
        best = max(eligible, key=lambda ln: ln["unit_price_paise"])
        consumed[best["product_id"]] = consumed.get(best["product_id"], 0) + 1
        return min(best["unit_price_paise"], reward.max_value_paise or best["unit_price_paise"])

    return reward.value_paise
