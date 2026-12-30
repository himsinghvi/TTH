from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner, require_owner_role
from app.core.errors import not_found
from app.core.timeutil import local_day_bounds_utc, local_today
from app.models import Customer, Transaction
from app.modules.billing import service as svc
from app.modules.rewards.service import expire_rewards

router = APIRouter(prefix="/transactions", tags=["billing"])


class ItemIn(BaseModel):
    product_id: str
    quantity: int = Field(ge=1, le=500)


class PreviewIn(BaseModel):
    customer_id: str | None = None
    items: list[ItemIn]
    reward_ids: list[str] = []


class SaleIn(PreviewIn):
    payment_method: str
    payment_reference: str | None = None
    idempotency_key: str
    note: str | None = None
    is_offline: bool = False


class CancelIn(BaseModel):
    reason: str = Field(min_length=2, max_length=300)


@router.post("/preview")
def preview(body: PreviewIn, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    expire_rewards(db, ctx.shop_id)
    customer = svc._load_customer(db, ctx.shop, body.customer_id)
    bill = svc.compute_bill(db, ctx.shop, customer, [i.model_dump() for i in body.items], body.reward_ids)
    db.rollback()
    return svc.public_bill(bill)


@router.post("")
def complete(body: SaleIn, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    payload = body.model_dump()
    payload["items"] = [i.model_dump() for i in body.items]
    return svc.complete_sale(db, ctx.shop, ctx.user.id, payload)


@router.get("")
def list_transactions(
    day: date | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    status: str | None = None,
    q: str | None = None,
    limit: int = Query(50, le=500),
    offset: int = 0,
    ctx: OwnerContext = Depends(get_owner),
    db: Session = Depends(get_db),
):
    query = select(Transaction).where(Transaction.shop_id == ctx.shop_id)
    if day:
        date_from = date_to = day
    if date_from:
        query = query.where(Transaction.completed_at >= local_day_bounds_utc(date_from)[0])
    if date_to:
        query = query.where(Transaction.completed_at < local_day_bounds_utc(date_to)[1])
    if status:
        query = query.where(Transaction.transaction_status == status)
    if q:
        term = f"%{q.strip().lower()}%"
        query = query.outerjoin(Customer, Customer.id == Transaction.customer_id).where(
            func.lower(Transaction.invoice_number).like(term) | func.lower(Customer.name).like(term) | Customer.phone.like(term)
        )
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    txns = db.scalars(query.order_by(Transaction.completed_at.desc()).offset(offset).limit(limit)).all()

    start, end = local_day_bounds_utc(local_today())
    today = db.execute(
        select(func.count(Transaction.id), func.coalesce(func.sum(Transaction.total_paise), 0)).where(
            Transaction.shop_id == ctx.shop_id, Transaction.transaction_status == "COMPLETED",
            Transaction.completed_at >= start, Transaction.completed_at < end,
        )
    ).one()
    return {
        "items": [svc.receipt(db, t) for t in txns],
        "total": total,
        "today": {"count": today[0], "revenue_paise": int(today[1])},
    }


@router.get("/{transaction_id}")
def get_transaction(transaction_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    t = db.get(Transaction, transaction_id)
    if not t or t.shop_id != ctx.shop_id:
        raise not_found("Bill")
    return svc.receipt(db, t)


@router.post("/{transaction_id}/cancel")
def cancel(transaction_id: str, body: CancelIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    t = db.get(Transaction, transaction_id)
    if not t or t.shop_id != ctx.shop_id:
        raise not_found("Bill")
    return svc.cancel_sale(db, ctx.shop, ctx.user.id, t, body.reason, refund=False)


@router.post("/{transaction_id}/refund")
def refund(transaction_id: str, body: CancelIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    t = db.get(Transaction, transaction_id)
    if not t or t.shop_id != ctx.shop_id:
        raise not_found("Bill")
    return svc.cancel_sale(db, ctx.shop, ctx.user.id, t, body.reason, refund=True)
