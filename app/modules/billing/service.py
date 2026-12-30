from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.timeutil import iso, local_today, utcnow
from app.models import (
    Customer,
    Product,
    ProductCategory,
    Reward,
    RewardRedemption,
    Shop,
    Transaction,
    TransactionDiscount,
    TransactionItem,
    TransactionPayment,
)
from app.modules.campaigns import service as campaigns
from app.modules.loyalty import service as loyalty
from app.modules.rewards.service import expire_rewards, reward_discount, serialize_reward
from app.shared.audit import audit
from app.shared.notify import owner_alert

PAYMENT_METHODS = ("CASH", "UPI", "CARD", "OTHER")


def _load_lines(db: Session, shop: Shop, items: list[dict]) -> list[dict]:
    if not items:
        raise AppError(400, "EMPTY_CART", "Add at least one item")
    merged: dict[str, int] = {}
    for it in items:
        qty = int(it.get("quantity") or 0)
        if qty <= 0 or qty > 500:
            raise AppError(400, "INVALID_QUANTITY", "Quantity must be between 1 and 500")
        merged[it["product_id"]] = merged.get(it["product_id"], 0) + qty
    products = {p.id: p for p in db.scalars(select(Product).where(Product.id.in_(merged), Product.shop_id == shop.id))}
    cats = {c.id: c.name for c in db.scalars(select(ProductCategory).where(ProductCategory.shop_id == shop.id))}
    lines = []
    for pid, qty in merged.items():
        p = products.get(pid)
        if not p:
            raise AppError(400, "UNKNOWN_PRODUCT", "A product in the cart no longer exists")
        if not p.is_active:
            raise AppError(400, "INACTIVE_PRODUCT", f"{p.name} is not available right now")
        lines.append({
            "product_id": p.id, "name": p.name, "sku": p.sku, "category": cats.get(p.category_id),
            "unit_price_paise": p.selling_price_paise, "quantity": qty,
            "line_total_paise": p.selling_price_paise * qty,
        })
    return lines


def _load_customer(db: Session, shop: Shop, customer_id: str | None) -> Customer | None:
    if not customer_id:
        return None
    c = db.get(Customer, customer_id)
    if not c or c.shop_id != shop.id or c.status != "ACTIVE":
        raise AppError(404, "NOT_FOUND", "Customer not found")
    return c


def compute_bill(db: Session, shop: Shop, customer: Customer | None, items: list[dict], reward_ids: list[str], lock: bool = False) -> dict:
    lines = _load_lines(db, shop, items)
    subtotal = sum(ln["line_total_paise"] for ln in lines)

    campaign_discounts = campaigns.evaluate_cart(db, shop, customer, lines, subtotal)
    discounts = [{"source": "CAMPAIGN", **d} for d in campaign_discounts]
    running = subtotal - sum(d["amount_paise"] for d in campaign_discounts)
    if running < 0:
        # Campaign discounts may never push the bill below zero.
        excess = -running
        for d in reversed(discounts):
            cut = min(excess, d["amount_paise"])
            d["amount_paise"] -= cut
            excess -= cut
        discounts = [d for d in discounts if d["amount_paise"] > 0]
        running = 0

    rewards: list[Reward] = []
    if reward_ids:
        if not customer:
            raise AppError(400, "CUSTOMER_REQUIRED", "Select the customer to redeem a reward")
        if len(set(reward_ids)) != len(reward_ids):
            raise AppError(400, "DUPLICATE_REWARD", "A reward can be applied only once")
        q = select(Reward).where(Reward.id.in_(reward_ids))
        if lock:
            q = q.with_for_update()
        found = {r.id: r for r in db.scalars(q)}
        consumed: dict[str, int] = {}
        for rid in reward_ids:
            r = found.get(rid)
            if not r or r.customer_id != customer.id or r.shop_id != shop.id:
                raise AppError(400, "INVALID_REWARD", "Reward does not belong to this customer")
            if r.status != "AVAILABLE":
                raise AppError(409, "REWARD_NOT_AVAILABLE", f"'{r.name}' is already {r.status.lower()}")
            if r.expires_at and r.expires_at < utcnow():
                raise AppError(409, "REWARD_EXPIRED", f"'{r.name}' has expired")
            amount = min(reward_discount(r, lines, consumed), running)
            running -= amount
            discounts.append({"source": "REWARD", "reward_id": r.id, "label": r.name, "amount_paise": amount})
            rewards.append(r)

    discount_total = sum(d["amount_paise"] for d in discounts)
    total = max(subtotal - discount_total, 0)

    loyalty_preview = None
    if customer:
        program = loyalty.get_program(db, shop.id)
        account = loyalty.get_account(db, customer, program, create=False) if program else None
        prog = loyalty.progress(db, program, account)
        if prog:
            qualifies = total >= program.minimum_bill_paise
            if qualifies and program.max_visits_per_day and account and loyalty.visits_today(db, account) >= program.max_visits_per_day:
                qualifies = False
                prog["note"] = "Daily stamp limit reached"
            elif not qualifies:
                prog["note"] = f"Bill under ₹{program.minimum_bill_paise / 100:g} earns no stamp"
            prog["will_earn_stamp"] = qualifies
            if qualifies:
                nxt = loyalty.milestone_for(program, prog["lifetime_visits"] + 1)
                prog["will_unlock"] = loyalty.describe_reward_config(db, shop.id, nxt.get("reward")) if nxt else None
            loyalty_preview = prog

    return {
        "lines": lines,
        "subtotal_paise": subtotal,
        "discounts": discounts,
        "discount_paise": discount_total,
        "total_paise": total,
        "loyalty": loyalty_preview,
        "_rewards": rewards,
        "_campaign_discounts": [d for d in discounts if d["source"] == "CAMPAIGN"],
    }


def public_bill(bill: dict) -> dict:
    return {k: v for k, v in bill.items() if not k.startswith("_")}


def _invoice_number(db: Session, shop: Shop) -> str:
    year = local_today().year
    prefix = f"TTH-{year}-"
    last = db.scalar(
        select(func.max(Transaction.invoice_number)).where(Transaction.shop_id == shop.id, Transaction.invoice_number.like(f"{prefix}%"))
    )
    seq = int(last.split("-")[-1]) + 1 if last else 1
    return f"{prefix}{seq:06d}"


def complete_sale(db: Session, shop: Shop, user_id: str, payload: dict) -> dict:
    key = (payload.get("idempotency_key") or "").strip()
    if len(key) < 8:
        raise AppError(400, "IDEMPOTENCY_REQUIRED", "Missing idempotency key")
    existing = db.scalar(select(Transaction).where(Transaction.shop_id == shop.id, Transaction.idempotency_key == key))
    if existing:
        return {**receipt(db, existing), "duplicate": True, "loyalty": None, "new_rewards": []}

    method = (payload.get("payment_method") or "").upper()
    if method not in PAYMENT_METHODS:
        raise AppError(400, "INVALID_PAYMENT", "Choose a payment method")

    expire_rewards(db, shop.id)
    customer = _load_customer(db, shop, payload.get("customer_id"))
    reward_ids = payload.get("reward_ids") or []
    if payload.get("is_offline") and reward_ids:
        raise AppError(400, "OFFLINE_REWARD", "Rewards cannot be redeemed on offline bills")
    ctx_before = campaigns.customer_context(db, customer)
    bill = compute_bill(db, shop, customer, payload.get("items") or [], reward_ids, lock=True)

    try:
        txn = Transaction(
            shop_id=shop.id,
            customer_id=customer.id if customer else None,
            invoice_number=_invoice_number(db, shop),
            subtotal_paise=bill["subtotal_paise"],
            discount_paise=bill["discount_paise"],
            total_paise=bill["total_paise"],
            payment_method=method,
            payment_status="PAID",
            transaction_status="COMPLETED",
            idempotency_key=key,
            is_offline=bool(payload.get("is_offline")),
            note=payload.get("note"),
            created_by=user_id,
        )
        db.add(txn)
        db.flush()

        # Spread discounts onto lines for product-wise reporting (largest lines first).
        remaining = bill["discount_paise"]
        for ln in sorted(bill["lines"], key=lambda x: -x["line_total_paise"]):
            d = min(remaining, ln["line_total_paise"])
            remaining -= d
            db.add(TransactionItem(
                transaction_id=txn.id, product_id=ln["product_id"], product_name_snapshot=ln["name"],
                category_snapshot=ln["category"], unit_price_paise=ln["unit_price_paise"], quantity=ln["quantity"],
                discount_paise=d, line_total_paise=ln["line_total_paise"] - d,
            ))
        for d in bill["discounts"]:
            db.add(TransactionDiscount(
                transaction_id=txn.id, source=d["source"], campaign_id=d.get("campaign_id"),
                reward_id=d.get("reward_id"), label=d["label"], amount_paise=d["amount_paise"],
            ))
        db.add(TransactionPayment(transaction_id=txn.id, payment_method=method, amount_paise=txn.total_paise,
                                  reference_number=payload.get("payment_reference")))

        now = utcnow()
        for r, d in zip(bill["_rewards"], [d for d in bill["discounts"] if d["source"] == "REWARD"]):
            r.status = "REDEEMED"
            r.redeemed_at = now
            db.add(RewardRedemption(shop_id=shop.id, reward_id=r.id, transaction_id=txn.id,
                                    discount_paise=d["amount_paise"], redeemed_by=user_id))
        db.flush()

        loyalty_result = None
        new_rewards: list[Reward] = []
        if customer:
            loyalty_result = loyalty.record_visit(db, shop, customer, txn, user_id)
            new_rewards = campaigns.post_transaction(db, shop, txn, customer, bill["_campaign_discounts"], ctx_before)
            if loyalty_result.get("reward_earned"):
                lr = db.get(Reward, loyalty_result["reward_earned"]["id"])
                if lr:
                    new_rewards.insert(0, lr)
        else:
            campaigns.post_transaction(db, shop, txn, None, bill["_campaign_discounts"], ctx_before)

        audit(db, shop.id, "SALE_COMPLETED", "transaction", txn.id,
              {"invoice": txn.invoice_number, "total_paise": txn.total_paise, "rewards": reward_ids}, user_id)
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.scalar(select(Transaction).where(Transaction.shop_id == shop.id, Transaction.idempotency_key == key))
        if existing:
            return {**receipt(db, existing), "duplicate": True, "loyalty": None, "new_rewards": []}
        raise AppError(409, "CONFLICT", "This bill could not be saved because a reward was already used. Please retry.")
    except Exception:
        db.rollback()
        raise

    db.refresh(txn)
    return {
        **receipt(db, txn),
        "duplicate": False,
        "loyalty": loyalty_result,
        "new_rewards": [serialize_reward(r) for r in new_rewards],
    }


def cancel_sale(db: Session, shop: Shop, user_id: str, txn: Transaction, reason: str, refund: bool) -> dict:
    if txn.transaction_status != "COMPLETED":
        raise AppError(400, "NOT_CANCELLABLE", f"This bill is already {txn.transaction_status.lower()}")
    reason = (reason or "").strip() or "No reason given"
    txn.transaction_status = "REFUNDED" if refund else "CANCELLED"
    txn.payment_status = "REFUNDED" if refund else txn.payment_status
    txn.cancelled_at = utcnow()
    txn.cancel_reason = reason
    reversed_visits = loyalty.reverse_for_transaction(db, shop, txn, user_id, reason)
    campaigns.reverse_for_transaction(db, txn, f"Bill {txn.invoice_number} cancelled")
    restored = []
    for red in db.scalars(select(RewardRedemption).where(RewardRedemption.transaction_id == txn.id)):
        r = db.get(Reward, red.reward_id)
        if r and r.status == "REDEEMED":
            r.status = "AVAILABLE"
            r.redeemed_at = None
            restored.append(r.name)
        db.delete(red)
    if refund:
        db.add(TransactionPayment(transaction_id=txn.id, payment_method=txn.payment_method,
                                  amount_paise=-txn.total_paise, payment_status="REFUNDED"))
    audit(db, shop.id, "SALE_REFUNDED" if refund else "SALE_CANCELLED", "transaction", txn.id,
          {"invoice": txn.invoice_number, "reason": reason, "visits_reversed": reversed_visits, "rewards_restored": restored}, user_id)
    owner_alert(db, shop.id, "SALE_CANCELLED", f"Bill {txn.invoice_number} {txn.transaction_status.lower()}",
                f"₹{txn.total_paise / 100:g} · {reason}", link=f"/admin/sales/{txn.id}")
    db.commit()
    return {**receipt(db, txn), "visits_reversed": reversed_visits, "rewards_restored": restored}


def receipt(db: Session, txn: Transaction) -> dict:
    return {
        "id": txn.id,
        "invoice_number": txn.invoice_number,
        "customer": {
            "id": txn.customer.id, "name": txn.customer.name, "customer_code": txn.customer.customer_code,
            "phone": txn.customer.phone,
        } if txn.customer else None,
        "items": [
            {
                "product_id": i.product_id, "name": i.product_name_snapshot, "category": i.category_snapshot,
                "unit_price_paise": i.unit_price_paise, "quantity": i.quantity,
                "gross_paise": i.unit_price_paise * i.quantity, "discount_paise": i.discount_paise,
                "line_total_paise": i.line_total_paise,
            }
            for i in txn.items
        ],
        "discounts": [{"source": d.source, "label": d.label, "amount_paise": d.amount_paise} for d in txn.discounts],
        "subtotal_paise": txn.subtotal_paise,
        "discount_paise": txn.discount_paise,
        "total_paise": txn.total_paise,
        "payment_method": txn.payment_method,
        "payment_status": txn.payment_status,
        "transaction_status": txn.transaction_status,
        "is_offline": txn.is_offline,
        "note": txn.note,
        "completed_at": iso(txn.completed_at),
        "cancelled_at": iso(txn.cancelled_at),
        "cancel_reason": txn.cancel_reason,
    }
