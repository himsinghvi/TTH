import re

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import OwnerContext, get_owner, require_owner_role
from app.core.errors import AppError, not_found
from app.models import Product, ProductCategory
from app.shared.audit import audit

router = APIRouter(tags=["products"])


class ProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category_id: str
    selling_price_paise: int = Field(ge=0, le=10_000_000)
    sku: str | None = None
    description: str | None = None
    cost_price_paise: int | None = Field(default=None, ge=0)
    emoji: str | None = None
    display_order: int | None = None


class ProductPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    category_id: str | None = None
    selling_price_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    description: str | None = None
    cost_price_paise: int | None = Field(default=None, ge=0)
    emoji: str | None = None
    display_order: int | None = None


class StatusIn(BaseModel):
    is_active: bool


class CategoryIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


def serialize_product(p: Product) -> dict:
    return {
        "id": p.id, "sku": p.sku, "name": p.name, "description": p.description,
        "category_id": p.category_id, "category_name": p.category.name if p.category else None,
        "selling_price_paise": p.selling_price_paise, "cost_price_paise": p.cost_price_paise,
        "emoji": p.emoji, "is_active": p.is_active, "display_order": p.display_order,
    }


def _get(db: Session, ctx: OwnerContext, pid: str) -> Product:
    p = db.get(Product, pid)
    if not p or p.shop_id != ctx.shop_id:
        raise not_found("Product")
    return p


@router.get("/product-categories")
def categories(ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    cats = db.scalars(select(ProductCategory).where(ProductCategory.shop_id == ctx.shop_id).order_by(ProductCategory.display_order)).all()
    return {"items": [{"id": c.id, "name": c.name, "display_order": c.display_order, "is_active": c.is_active} for c in cats]}


@router.post("/product-categories")
def create_category(body: CategoryIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    order = (db.scalar(select(func.max(ProductCategory.display_order)).where(ProductCategory.shop_id == ctx.shop_id)) or 0) + 1
    c = ProductCategory(shop_id=ctx.shop_id, name=body.name.strip(), display_order=order)
    db.add(c)
    db.commit()
    return {"id": c.id, "name": c.name, "display_order": c.display_order, "is_active": True}


@router.get("/products")
def list_products(include_inactive: bool = False, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    q = select(Product).where(Product.shop_id == ctx.shop_id)
    if not include_inactive:
        q = q.where(Product.is_active.is_(True))
    items = db.scalars(q.order_by(Product.display_order, Product.name)).all()
    return {"items": [serialize_product(p) for p in items]}


@router.post("/products")
def create_product(body: ProductIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    cat = db.get(ProductCategory, body.category_id)
    if not cat or cat.shop_id != ctx.shop_id:
        raise AppError(400, "INVALID_CATEGORY", "Choose a category")
    sku = (body.sku or "").strip().upper() or f"{re.sub(r'[^A-Z]', '', body.name.upper())[:3] or 'ITM'}-{body.selling_price_paise // 100:02d}"
    base, n = sku, 2
    while db.scalar(select(Product.id).where(Product.shop_id == ctx.shop_id, Product.sku == sku)):
        sku = f"{base}-{n}"
        n += 1
    order = body.display_order
    if order is None:
        order = (db.scalar(select(func.max(Product.display_order)).where(Product.shop_id == ctx.shop_id)) or 0) + 1
    p = Product(
        shop_id=ctx.shop_id, category_id=cat.id, sku=sku, name=body.name.strip(), description=body.description,
        selling_price_paise=body.selling_price_paise, cost_price_paise=body.cost_price_paise, emoji=body.emoji, display_order=order,
    )
    db.add(p)
    audit(db, ctx.shop_id, "PRODUCT_CREATED", "product", p.id, {"name": p.name, "price": p.selling_price_paise}, ctx.user.id)
    db.commit()
    db.refresh(p)
    return serialize_product(p)


@router.get("/products/{product_id}")
def get_product(product_id: str, ctx: OwnerContext = Depends(get_owner), db: Session = Depends(get_db)):
    return serialize_product(_get(db, ctx, product_id))


@router.patch("/products/{product_id}")
def update_product(product_id: str, body: ProductPatch, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    p = _get(db, ctx, product_id)
    changes = body.model_dump(exclude_unset=True)
    before = {k: getattr(p, k) for k in changes}
    if "category_id" in changes:
        cat = db.get(ProductCategory, changes["category_id"])
        if not cat or cat.shop_id != ctx.shop_id:
            raise AppError(400, "INVALID_CATEGORY", "Choose a category")
    for k, v in changes.items():
        setattr(p, k, v)
    audit(db, ctx.shop_id, "PRODUCT_UPDATED", "product", p.id, {"before": before, "after": changes}, ctx.user.id)
    db.commit()
    db.refresh(p)
    return serialize_product(p)


@router.patch("/products/{product_id}/status")
def set_status(product_id: str, body: StatusIn, ctx: OwnerContext = Depends(require_owner_role), db: Session = Depends(get_db)):
    p = _get(db, ctx, product_id)
    p.is_active = body.is_active
    audit(db, ctx.shop_id, "PRODUCT_STATUS", "product", p.id, {"is_active": body.is_active}, ctx.user.id)
    db.commit()
    db.refresh(p)
    return serialize_product(p)
