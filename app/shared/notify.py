"""Owner in-app alerts and customer WhatsApp messages.

Customer messages are queued and sent by the owner through WhatsApp click-to-chat
links, so billing never blocks on an external provider. A Cloud API worker can
later consume the same QUEUED rows.
"""

from urllib.parse import quote

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Customer, Notification, Shop
from app.shared.settings import shop_settings


def whatsapp_link(phone: str, message: str) -> str:
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) == 10:
        digits = "91" + digits
    return f"https://wa.me/{digits}?text={quote(message)}"


def _exists(db: Session, dedupe_key: str | None) -> bool:
    if not dedupe_key:
        return False
    return db.scalar(select(Notification.id).where(Notification.dedupe_key == dedupe_key)) is not None


def owner_alert(
    db: Session, shop_id: str, event_type: str, title: str, message: str,
    customer_id: str | None = None, link: str | None = None, dedupe_key: str | None = None,
) -> None:
    if _exists(db, dedupe_key):
        return
    db.add(
        Notification(
            shop_id=shop_id, customer_id=customer_id, audience="OWNER", channel="IN_APP",
            event_type=event_type, title=title, message=message, link=link, dedupe_key=dedupe_key,
        )
    )


def customer_message(
    db: Session, shop: Shop, customer: Customer, event_type: str,
    values: dict | None = None, dedupe_key: str | None = None, template_override: str | None = None,
) -> Notification | None:
    """Queues a WhatsApp message (and an in-app message for the customer portal)."""
    if _exists(db, dedupe_key):
        return None
    templates = shop_settings(shop)["templates"]
    template = template_override or templates.get(event_type) or ""
    data = {"name": customer.name.split(" ")[0], "code": customer.customer_code, "referral_code": customer.referral_code, "reward": "reward"}
    data.update(values or {})
    try:
        text = template.format(**data)
    except (KeyError, IndexError, ValueError):
        text = template
    title = event_type.replace("_", " ").title()
    # In-app copy is always visible to the customer in their portal.
    db.add(
        Notification(
            shop_id=shop.id, customer_id=customer.id, audience="CUSTOMER", channel="IN_APP",
            event_type=event_type, title=title, message=text, status="SENT",
            dedupe_key=f"{dedupe_key}:app" if dedupe_key else None,
        )
    )
    n = Notification(
        shop_id=shop.id, customer_id=customer.id, audience="CUSTOMER", channel="WHATSAPP",
        event_type=event_type, title=title, message=text,
        link=whatsapp_link(customer.phone, text),
        status="QUEUED" if customer.whatsapp_opt_in else "SKIPPED",
        dedupe_key=dedupe_key,
    )
    db.add(n)
    return n
