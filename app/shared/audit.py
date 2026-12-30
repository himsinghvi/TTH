from sqlalchemy.orm import Session

from app.models import AuditLog


def audit(
    db: Session,
    shop_id: str,
    action: str,
    entity_type: str,
    entity_id: str | None = None,
    details: dict | None = None,
    actor_id: str | None = None,
    actor_type: str = "USER",
) -> None:
    db.add(
        AuditLog(
            shop_id=shop_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            details=details or {},
        )
    )
