import uuid
from datetime import date, datetime

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.core.timeutil import utcnow


def new_id() -> str:
    return str(uuid.uuid4())


def _id():
    return mapped_column(String(36), primary_key=True, default=new_id)


def _shop_fk():
    return mapped_column(String(36), ForeignKey("shops.id"), index=True)


# --------------------------------------------------------------------------- business / auth


class Shop(Base):
    __tablename__ = "shops"
    id: Mapped[str] = _id()
    name: Mapped[str] = mapped_column(String(150))
    slug: Mapped[str] = mapped_column(String(100), unique=True)
    phone: Mapped[str | None] = mapped_column(String(20))
    address: Mapped[str | None] = mapped_column(Text)
    timezone: Mapped[str] = mapped_column(String(50), default="Asia/Kolkata")
    currency: Mapped[str] = mapped_column(String(3), default="INR")
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    settings: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    name: Mapped[str] = mapped_column(String(150))
    email: Mapped[str] = mapped_column(String(255), unique=True)
    phone: Mapped[str | None] = mapped_column(String(20))
    password_hash: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(String(30), default="OWNER")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


# --------------------------------------------------------------------------- customers


class Customer(Base):
    __tablename__ = "customers"
    __table_args__ = (
        UniqueConstraint("shop_id", "phone", name="uq_customer_shop_phone"),
        UniqueConstraint("shop_id", "customer_code", name="uq_customer_shop_code"),
        UniqueConstraint("shop_id", "referral_code", name="uq_customer_shop_referral"),
    )
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    customer_code: Mapped[str] = mapped_column(String(30))
    name: Mapped[str] = mapped_column(String(150))
    phone: Mapped[str] = mapped_column(String(20), index=True)
    date_of_birth: Mapped[date | None] = mapped_column(Date)
    preferred_product_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("products.id"))
    whatsapp_opt_in: Mapped[bool] = mapped_column(Boolean, default=False)
    consent_at: Mapped[datetime | None] = mapped_column(DateTime)
    consent_source: Mapped[str | None] = mapped_column(String(30))
    source: Mapped[str] = mapped_column(String(30), default="COUNTER")
    referral_code: Mapped[str] = mapped_column(String(20))
    notes: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    deletion_requested_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)

    preferred_product: Mapped["Product | None"] = relationship()


class CustomerQRCode(Base):
    """Opaque random token printed on the loyalty card. Holds no personal data."""

    __tablename__ = "customer_qr_codes"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    customer_id: Mapped[str] = mapped_column(String(36), ForeignKey("customers.id"), index=True)
    token: Mapped[str] = mapped_column(String(64), unique=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    issued_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime)


class OtpCode(Base):
    __tablename__ = "otp_codes"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    phone: Mapped[str] = mapped_column(String(20), index=True)
    code_hash: Mapped[str] = mapped_column(String(64))
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    expires_at: Mapped[datetime] = mapped_column(DateTime)
    used_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


# --------------------------------------------------------------------------- products


class ProductCategory(Base):
    __tablename__ = "product_categories"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    name: Mapped[str] = mapped_column(String(80))
    display_order: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        UniqueConstraint("shop_id", "sku", name="uq_product_shop_sku"),
        Index("idx_products_shop_active", "shop_id", "is_active"),
    )
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    category_id: Mapped[str] = mapped_column(String(36), ForeignKey("product_categories.id"))
    sku: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str | None] = mapped_column(Text)
    selling_price_paise: Mapped[int] = mapped_column(Integer)
    cost_price_paise: Mapped[int | None] = mapped_column(Integer)
    emoji: Mapped[str | None] = mapped_column(String(8))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    display_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)

    category: Mapped[ProductCategory] = relationship()


# --------------------------------------------------------------------------- billing


class Transaction(Base):
    __tablename__ = "transactions"
    __table_args__ = (
        UniqueConstraint("shop_id", "idempotency_key", name="uq_txn_idempotency"),
        UniqueConstraint("shop_id", "invoice_number", name="uq_txn_invoice"),
        Index("idx_transactions_shop_date", "shop_id", "completed_at"),
        Index("idx_transactions_customer", "shop_id", "customer_id", "completed_at"),
    )
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    customer_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("customers.id"))
    invoice_number: Mapped[str] = mapped_column(String(40))
    subtotal_paise: Mapped[int] = mapped_column(Integer)
    discount_paise: Mapped[int] = mapped_column(Integer, default=0)
    tax_paise: Mapped[int] = mapped_column(Integer, default=0)
    total_paise: Mapped[int] = mapped_column(Integer)
    payment_method: Mapped[str] = mapped_column(String(20))
    payment_status: Mapped[str] = mapped_column(String(20), default="PAID")
    transaction_status: Mapped[str] = mapped_column(String(20), default="COMPLETED")
    idempotency_key: Mapped[str] = mapped_column(String(80))
    is_offline: Mapped[bool] = mapped_column(Boolean, default=False)
    note: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"))
    completed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime)
    cancel_reason: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    customer: Mapped[Customer | None] = relationship()
    items: Mapped[list["TransactionItem"]] = relationship(back_populates="transaction", cascade="all, delete-orphan")
    discounts: Mapped[list["TransactionDiscount"]] = relationship(cascade="all, delete-orphan")
    payments: Mapped[list["TransactionPayment"]] = relationship(cascade="all, delete-orphan")


class TransactionItem(Base):
    __tablename__ = "transaction_items"
    id: Mapped[str] = _id()
    transaction_id: Mapped[str] = mapped_column(String(36), ForeignKey("transactions.id"), index=True)
    product_id: Mapped[str] = mapped_column(String(36), ForeignKey("products.id"), index=True)
    product_name_snapshot: Mapped[str] = mapped_column(String(120))
    category_snapshot: Mapped[str | None] = mapped_column(String(80))
    unit_price_paise: Mapped[int] = mapped_column(Integer)
    quantity: Mapped[int] = mapped_column(Integer)
    discount_paise: Mapped[int] = mapped_column(Integer, default=0)
    line_total_paise: Mapped[int] = mapped_column(Integer)

    transaction: Mapped[Transaction] = relationship(back_populates="items")


class TransactionDiscount(Base):
    __tablename__ = "transaction_discounts"
    id: Mapped[str] = _id()
    transaction_id: Mapped[str] = mapped_column(String(36), ForeignKey("transactions.id"), index=True)
    source: Mapped[str] = mapped_column(String(20))  # CAMPAIGN | REWARD
    campaign_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("campaigns.id"))
    reward_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("rewards.id"))
    label: Mapped[str] = mapped_column(String(200))
    amount_paise: Mapped[int] = mapped_column(Integer)


class TransactionPayment(Base):
    __tablename__ = "transaction_payments"
    id: Mapped[str] = _id()
    transaction_id: Mapped[str] = mapped_column(String(36), ForeignKey("transactions.id"), index=True)
    payment_method: Mapped[str] = mapped_column(String(20))
    amount_paise: Mapped[int] = mapped_column(Integer)
    reference_number: Mapped[str | None] = mapped_column(String(80))
    payment_status: Mapped[str] = mapped_column(String(20), default="PAID")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


# --------------------------------------------------------------------------- loyalty


class LoyaltyProgram(Base):
    __tablename__ = "loyalty_programs"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    name: Mapped[str] = mapped_column(String(150))
    description: Mapped[str | None] = mapped_column(Text)
    program_type: Mapped[str] = mapped_column(String(30), default="VISIT_BASED")
    minimum_bill_paise: Mapped[int] = mapped_column(Integer, default=1200)
    max_visits_per_day: Mapped[int] = mapped_column(Integer, default=0)  # unused: Chai Card stamps have no daily limit
    repeat_cycle_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    reward_validity_days: Mapped[int | None] = mapped_column(Integer, default=60)
    # [{"visit": 5, "reward": {"name":..., "type":..., "product_id":..., "max_value_paise":...}}]
    milestones: Mapped[list] = mapped_column(JSON, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    start_at: Mapped[datetime | None] = mapped_column(DateTime)
    end_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class LoyaltyAccount(Base):
    __tablename__ = "loyalty_accounts"
    __table_args__ = (UniqueConstraint("shop_id", "customer_id", "program_id", name="uq_loyalty_account"),)
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    customer_id: Mapped[str] = mapped_column(String(36), ForeignKey("customers.id"), index=True)
    program_id: Mapped[str] = mapped_column(String(36), ForeignKey("loyalty_programs.id"))
    lifetime_qualifying_visits: Mapped[int] = mapped_column(Integer, default=0)
    current_cycle_visits: Mapped[int] = mapped_column(Integer, default=0)
    cycle_number: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class LoyaltyEvent(Base):
    """Append-only ledger. Corrections are new VISIT_REVERSED / MANUAL_ADJUSTMENT rows."""

    __tablename__ = "loyalty_events"
    __table_args__ = (Index("idx_loyalty_events_account", "loyalty_account_id", "created_at"),)
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    loyalty_account_id: Mapped[str] = mapped_column(String(36), ForeignKey("loyalty_accounts.id"))
    customer_id: Mapped[str] = mapped_column(String(36), ForeignKey("customers.id"), index=True)
    transaction_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("transactions.id"))
    event_type: Mapped[str] = mapped_column(String(30))
    visit_delta: Mapped[int] = mapped_column(Integer)
    visit_number: Mapped[int] = mapped_column(Integer)
    cycle_number: Mapped[int] = mapped_column(Integer, default=1)
    milestone: Mapped[int | None] = mapped_column(Integer)
    idempotency_key: Mapped[str | None] = mapped_column(String(120), unique=True)
    description: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[str | None] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


# --------------------------------------------------------------------------- rewards


class Reward(Base):
    __tablename__ = "rewards"
    __table_args__ = (Index("idx_rewards_customer_status", "shop_id", "customer_id", "status"),)
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    customer_id: Mapped[str] = mapped_column(String(36), ForeignKey("customers.id"))
    name: Mapped[str] = mapped_column(String(150))
    description: Mapped[str | None] = mapped_column(Text)
    reward_type: Mapped[str] = mapped_column(String(30))  # FREE_PRODUCT | MAX_VALUE_ITEM | FLAT_DISCOUNT
    product_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("products.id"))
    category_names: Mapped[list | None] = mapped_column(JSON)
    value_paise: Mapped[int] = mapped_column(Integer, default=0)
    max_value_paise: Mapped[int | None] = mapped_column(Integer)
    source: Mapped[str] = mapped_column(String(30))  # LOYALTY | CAMPAIGN | REFERRAL | BIRTHDAY | WIN_BACK | DRAW | ENGAGEMENT
    campaign_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("campaigns.id"))
    loyalty_event_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("loyalty_events.id"))
    source_transaction_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("transactions.id"))
    status: Mapped[str] = mapped_column(String(20), default="AVAILABLE")
    earned_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime)
    redeemed_at: Mapped[datetime | None] = mapped_column(DateTime)
    revoked_reason: Mapped[str | None] = mapped_column(Text)

    customer: Mapped[Customer] = relationship()
    product: Mapped[Product | None] = relationship()


class RewardRedemption(Base):
    __tablename__ = "reward_redemptions"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    reward_id: Mapped[str] = mapped_column(String(36), ForeignKey("rewards.id"), unique=True)
    transaction_id: Mapped[str] = mapped_column(String(36), ForeignKey("transactions.id"))
    discount_paise: Mapped[int] = mapped_column(Integer)
    redeemed_by: Mapped[str | None] = mapped_column(String(36))
    redeemed_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


# --------------------------------------------------------------------------- campaigns


class Campaign(Base):
    __tablename__ = "campaigns"
    __table_args__ = (Index("idx_campaigns_status_dates", "shop_id", "status", "start_at", "end_at"),)
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    name: Mapped[str] = mapped_column(String(150))
    description: Mapped[str | None] = mapped_column(Text)
    campaign_type: Mapped[str] = mapped_column(String(30))
    template_key: Mapped[str | None] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), default="DRAFT")
    start_at: Mapped[datetime] = mapped_column(DateTime)
    end_at: Mapped[datetime] = mapped_column(DateTime)
    audience_type: Mapped[str] = mapped_column(String(20), default="ALL")
    rules: Mapped[dict] = mapped_column(JSON, default=dict)
    reward: Mapped[dict] = mapped_column(JSON, default=dict)
    limits: Mapped[dict] = mapped_column(JSON, default=dict)
    message_template: Mapped[str | None] = mapped_column(Text)
    channels: Mapped[list] = mapped_column(JSON, default=list)
    budget_limit_paise: Mapped[int | None] = mapped_column(Integer)
    version: Mapped[int] = mapped_column(Integer, default=1)
    activated_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, onupdate=utcnow)


class CampaignVersion(Base):
    __tablename__ = "campaign_versions"
    id: Mapped[str] = _id()
    campaign_id: Mapped[str] = mapped_column(String(36), ForeignKey("campaigns.id"), index=True)
    version_number: Mapped[int] = mapped_column(Integer)
    rule_config_json: Mapped[dict] = mapped_column(JSON)
    reward_config_json: Mapped[dict] = mapped_column(JSON)
    created_by: Mapped[str | None] = mapped_column(String(36))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CampaignParticipant(Base):
    __tablename__ = "campaign_participants"
    __table_args__ = (UniqueConstraint("campaign_id", "customer_id", name="uq_campaign_participant"),)
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    campaign_id: Mapped[str] = mapped_column(String(36), ForeignKey("campaigns.id"), index=True)
    customer_id: Mapped[str] = mapped_column(String(36), ForeignKey("customers.id"), index=True)
    visits: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(20), default="ACTIVE")
    joined_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    customer: Mapped[Customer] = relationship()


class CampaignEvent(Base):
    __tablename__ = "campaign_events"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    campaign_id: Mapped[str] = mapped_column(String(36), ForeignKey("campaigns.id"), index=True)
    customer_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("customers.id"), index=True)
    transaction_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("transactions.id"))
    # VISIT | DISCOUNT_APPLIED | REWARD_ISSUED | ENTRY | WINNER | VOIDED
    event_type: Mapped[str] = mapped_column(String(30))
    amount_paise: Mapped[int] = mapped_column(Integer, default=0)
    event_data: Mapped[dict] = mapped_column(JSON, default=dict)
    is_void: Mapped[bool] = mapped_column(Boolean, default=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    customer: Mapped[Customer | None] = relationship()


class Coupon(Base):
    """Lucky-draw entries and promotional codes."""

    __tablename__ = "coupons"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    campaign_id: Mapped[str] = mapped_column(String(36), ForeignKey("campaigns.id"), index=True)
    customer_id: Mapped[str] = mapped_column(String(36), ForeignKey("customers.id"), index=True)
    transaction_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("transactions.id"))
    code: Mapped[str] = mapped_column(String(20), unique=True)
    status: Mapped[str] = mapped_column(String(20), default="ENTERED")  # ENTERED | WON | VOID
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    customer: Mapped[Customer] = relationship()


class Referral(Base):
    __tablename__ = "referrals"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    referrer_id: Mapped[str] = mapped_column(String(36), ForeignKey("customers.id"), index=True)
    referred_id: Mapped[str] = mapped_column(String(36), ForeignKey("customers.id"), unique=True)
    campaign_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("campaigns.id"))
    status: Mapped[str] = mapped_column(String(20), default="PENDING")  # PENDING | COMPLETED | VOID
    completed_transaction_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("transactions.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime)

    referrer: Mapped[Customer] = relationship(foreign_keys=[referrer_id])
    referred: Mapped[Customer] = relationship(foreign_keys=[referred_id])


# --------------------------------------------------------------------------- engagement / ops


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (Index("idx_notifications_status", "shop_id", "status", "created_at"),)
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    customer_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("customers.id"), index=True)
    audience: Mapped[str] = mapped_column(String(20))  # OWNER | CUSTOMER
    channel: Mapped[str] = mapped_column(String(20))  # IN_APP | WHATSAPP
    event_type: Mapped[str] = mapped_column(String(40))
    title: Mapped[str] = mapped_column(String(200))
    message: Mapped[str] = mapped_column(Text)
    link: Mapped[str | None] = mapped_column(String(300))
    status: Mapped[str] = mapped_column(String(20), default="QUEUED")  # QUEUED | SENT | READ | SKIPPED | FAILED
    dedupe_key: Mapped[str | None] = mapped_column(String(160), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime)
    read_at: Mapped[datetime | None] = mapped_column(DateTime)

    customer: Mapped[Customer | None] = relationship()


class CustomerFeedback(Base):
    __tablename__ = "customer_feedback"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    customer_id: Mapped[str] = mapped_column(String(36), ForeignKey("customers.id"), index=True)
    rating: Mapped[int] = mapped_column(Integer)
    comment: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)

    customer: Mapped[Customer] = relationship()


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[str] = _id()
    shop_id: Mapped[str] = _shop_fk()
    actor_type: Mapped[str] = mapped_column(String(20))  # USER | CUSTOMER | SYSTEM
    actor_id: Mapped[str | None] = mapped_column(String(36))
    action: Mapped[str] = mapped_column(String(60))
    entity_type: Mapped[str] = mapped_column(String(40))
    entity_id: Mapped[str | None] = mapped_column(String(36))
    details: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
