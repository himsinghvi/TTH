from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.timeutil import iso, local_day_bounds_utc, local_today
from app.models import Customer, LoyaltyAccount, LoyaltyEvent, LoyaltyProgram, Reward, Shop, Transaction
from app.modules.rewards.service import describe_reward_config, issue_reward
from app.shared.notify import customer_message, owner_alert


def get_program(db: Session, shop_id: str) -> LoyaltyProgram | None:
    return db.scalar(
        select(LoyaltyProgram).where(LoyaltyProgram.shop_id == shop_id, LoyaltyProgram.is_active.is_(True)).order_by(LoyaltyProgram.created_at)
    )


def get_account(db: Session, customer: Customer, program: LoyaltyProgram, create: bool = True) -> LoyaltyAccount | None:
    acc = db.scalar(
        select(LoyaltyAccount).where(LoyaltyAccount.customer_id == customer.id, LoyaltyAccount.program_id == program.id)
    )
    if not acc and create:
        acc = LoyaltyAccount(shop_id=customer.shop_id, customer_id=customer.id, program_id=program.id)
        db.add(acc)
        db.flush()
    return acc


def _milestones(program: LoyaltyProgram) -> list[dict]:
    return sorted(program.milestones or [], key=lambda m: int(m["visit"]))


def cycle_length(program: LoyaltyProgram) -> int:
    ms = _milestones(program)
    return int(ms[-1]["visit"]) if ms else 0


def position_in_cycle(program: LoyaltyProgram, visit_number: int) -> tuple[int, int]:
    """Returns (cycle_number, position) for a lifetime visit number (1-based)."""
    length = cycle_length(program)
    if visit_number <= 0 or not length:
        return 1, max(visit_number, 0)
    if not program.repeat_cycle_enabled:
        return 1, visit_number
    return (visit_number - 1) // length + 1, (visit_number - 1) % length + 1


def milestone_for(program: LoyaltyProgram, visit_number: int) -> dict | None:
    cycle, pos = position_in_cycle(program, visit_number)
    if not program.repeat_cycle_enabled and visit_number > cycle_length(program):
        return None
    for m in _milestones(program):
        if int(m["visit"]) == pos:
            return m
    return None


def progress(db: Session, program: LoyaltyProgram | None, account: LoyaltyAccount | None) -> dict | None:
    if not program:
        return None
    lifetime = account.lifetime_qualifying_visits if account else 0
    length = cycle_length(program)
    cycle, pos = position_in_cycle(program, lifetime) if lifetime else (1, 0)
    if lifetime and pos == length and program.repeat_cycle_enabled:
        # Cycle just completed; the card shows the next fresh cycle.
        cycle, pos = cycle + 1, 0
    ms = _milestones(program)
    upcoming = next((m for m in ms if int(m["visit"]) > pos), None)
    milestones = [
        {
            "visit": int(m["visit"]),
            "reward_name": describe_reward_config(db, program.shop_id, m.get("reward")),
            "achieved": pos >= int(m["visit"]),
        }
        for m in ms
    ]
    finished = not program.repeat_cycle_enabled and lifetime >= length
    return {
        "program_id": program.id,
        "program_name": program.name,
        "lifetime_visits": lifetime,
        "cycle_number": cycle,
        "cycle_position": min(pos, length) if length else pos,
        "cycle_length": length,
        "milestones": milestones,
        "next_milestone": None if finished or not upcoming else int(upcoming["visit"]),
        "next_reward_name": None if finished or not upcoming else describe_reward_config(db, program.shop_id, upcoming.get("reward")),
        "visits_to_next": None if finished or not upcoming else int(upcoming["visit"]) - pos,
        "minimum_bill_paise": program.minimum_bill_paise,
    }


def visits_today(db: Session, account: LoyaltyAccount) -> int:
    start, end = local_day_bounds_utc(local_today())
    total = db.scalar(
        select(func.coalesce(func.sum(LoyaltyEvent.visit_delta), 0)).where(
            LoyaltyEvent.loyalty_account_id == account.id,
            LoyaltyEvent.event_type.in_(["VISIT_EARNED", "VISIT_REVERSED"]),
            LoyaltyEvent.created_at >= start,
            LoyaltyEvent.created_at < end,
        )
    )
    return int(total or 0)


def _add_one_visit(
    db: Session, shop: Shop, customer: Customer, program: LoyaltyProgram, account: LoyaltyAccount,
    event_type: str, transaction_id: str | None, actor_id: str | None, description: str,
    idempotency_key: str | None = None,
) -> tuple[LoyaltyEvent, Reward | None]:
    account.lifetime_qualifying_visits += 1
    n = account.lifetime_qualifying_visits
    cycle, pos = position_in_cycle(program, n)
    account.cycle_number = cycle
    account.current_cycle_visits = pos
    m = milestone_for(program, n)
    ev = LoyaltyEvent(
        shop_id=shop.id, loyalty_account_id=account.id, customer_id=customer.id, transaction_id=transaction_id,
        event_type=event_type, visit_delta=1, visit_number=n, cycle_number=cycle,
        milestone=int(m["visit"]) if m else None, idempotency_key=idempotency_key,
        description=description, created_by=actor_id,
    )
    db.add(ev)
    db.flush()
    reward = None
    if m:
        cfg = dict(m.get("reward") or {})
        cfg.setdefault("validity_days", program.reward_validity_days)
        reward = issue_reward(
            db, shop, customer, cfg, "LOYALTY", loyalty_event_id=ev.id, transaction_id=transaction_id,
            description=f"Earned on visit {n}" + (f" (card {cycle})" if cycle > 1 else ""),
        )
        if reward:
            owner_alert(
                db, shop.id, "MILESTONE", f"{customer.name} reached visit {n}",
                f"{reward.name} unlocked for {customer.name} ({customer.customer_code}).",
                customer_id=customer.id, link=f"/admin/customers/{customer.id}",
            )
            customer_message(db, shop, customer, "REWARD_READY", {"reward": reward.name}, dedupe_key=f"reward:{reward.id}")
    else:
        nxt = milestone_for(program, n + 1)
        if nxt:
            customer_message(
                db, shop, customer, "ONE_MORE_VISIT",
                {"reward": describe_reward_config(db, shop.id, nxt.get("reward"))},
                dedupe_key=f"onemore:{customer.id}:{n}",
            )
    return ev, reward


def record_visit(db: Session, shop: Shop, customer: Customer, txn: Transaction, actor_id: str | None) -> dict:
    program = get_program(db, shop.id)
    result = {"visit_added": False, "reason": None, "reward_earned": None, "progress": None}
    if not program:
        result["reason"] = "No active loyalty program"
        return result
    account = get_account(db, customer, program)
    if txn.total_paise < program.minimum_bill_paise:
        result["reason"] = f"Bill below ₹{program.minimum_bill_paise / 100:g} minimum, no stamp"
    elif program.max_visits_per_day and visits_today(db, account) >= program.max_visits_per_day:
        result["reason"] = "Daily stamp limit already reached"
    else:
        _, reward = _add_one_visit(
            db, shop, customer, program, account, "VISIT_EARNED", txn.id, actor_id,
            f"Visit from bill {txn.invoice_number}", idempotency_key=f"visit:{txn.id}",
        )
        result["visit_added"] = True
        if reward:
            result["reward_earned"] = {"id": reward.id, "name": reward.name}
    result["progress"] = progress(db, program, account)
    return result


def _remove_one_visit(
    db: Session, shop: Shop, customer: Customer, program: LoyaltyProgram, account: LoyaltyAccount,
    event_type: str, transaction_id: str | None, actor_id: str | None, description: str,
    reverses_event: LoyaltyEvent | None = None,
) -> LoyaltyEvent:
    if account.lifetime_qualifying_visits <= 0:
        raise AppError(400, "NO_VISITS", "Customer has no visits to remove")
    removed_number = account.lifetime_qualifying_visits
    account.lifetime_qualifying_visits -= 1
    n = account.lifetime_qualifying_visits
    cycle, pos = position_in_cycle(program, n) if n else (1, 0)
    account.cycle_number = cycle
    account.current_cycle_visits = pos
    ev = LoyaltyEvent(
        shop_id=shop.id, loyalty_account_id=account.id, customer_id=customer.id, transaction_id=transaction_id,
        event_type=event_type, visit_delta=-1, visit_number=n, cycle_number=cycle,
        description=description, created_by=actor_id,
    )
    db.add(ev)
    # Revoke an unredeemed reward that the removed visit had unlocked.
    source_event = reverses_event or db.scalar(
        select(LoyaltyEvent).where(
            LoyaltyEvent.loyalty_account_id == account.id, LoyaltyEvent.visit_delta == 1,
            LoyaltyEvent.visit_number == removed_number,
        ).order_by(LoyaltyEvent.created_at.desc())
    )
    if source_event and source_event.milestone:
        for r in db.scalars(select(Reward).where(Reward.loyalty_event_id == source_event.id, Reward.status == "AVAILABLE")):
            r.status = "REVOKED"
            r.revoked_reason = description
    return ev


def reverse_for_transaction(db: Session, shop: Shop, txn: Transaction, actor_id: str | None, reason: str) -> int:
    events = db.scalars(
        select(LoyaltyEvent).where(LoyaltyEvent.transaction_id == txn.id, LoyaltyEvent.event_type == "VISIT_EARNED")
    ).all()
    reversed_count = 0
    for ev in events:
        account = db.get(LoyaltyAccount, ev.loyalty_account_id)
        program = db.get(LoyaltyProgram, account.program_id)
        customer = db.get(Customer, ev.customer_id)
        _remove_one_visit(db, shop, customer, program, account, "VISIT_REVERSED", txn.id, actor_id,
                          f"Bill {txn.invoice_number} cancelled: {reason}", reverses_event=ev)
        reversed_count += 1
    return reversed_count


def manual_adjust(db: Session, shop: Shop, customer: Customer, delta: int, reason: str, actor_id: str) -> dict:
    program = get_program(db, shop.id)
    if not program:
        raise AppError(400, "NO_PROGRAM", "No active loyalty program")
    if delta == 0 or abs(delta) > 50:
        raise AppError(400, "INVALID_DELTA", "Adjustment must be between -50 and 50 visits")
    account = get_account(db, customer, program)
    rewards = []
    for _ in range(abs(delta)):
        if delta > 0:
            _, r = _add_one_visit(db, shop, customer, program, account, "MANUAL_ADJUSTMENT", None, actor_id, reason)
            if r:
                rewards.append(r.name)
        else:
            _remove_one_visit(db, shop, customer, program, account, "MANUAL_ADJUSTMENT", None, actor_id, reason)
    return {"rewards_earned": rewards, "progress": progress(db, program, account)}


def serialize_event(ev: LoyaltyEvent) -> dict:
    return {
        "id": ev.id,
        "event_type": ev.event_type,
        "visit_delta": ev.visit_delta,
        "visit_number": ev.visit_number,
        "cycle_number": ev.cycle_number,
        "milestone": ev.milestone,
        "transaction_id": ev.transaction_id,
        "description": ev.description,
        "created_at": iso(ev.created_at),
    }


def serialize_program(db: Session, p: LoyaltyProgram) -> dict:
    return {
        "id": p.id,
        "name": p.name,
        "description": p.description,
        "program_type": p.program_type,
        "minimum_bill_paise": p.minimum_bill_paise,
        "max_visits_per_day": p.max_visits_per_day,
        "repeat_cycle_enabled": p.repeat_cycle_enabled,
        "reward_validity_days": p.reward_validity_days,
        "milestones": [
            {**m, "reward_name": describe_reward_config(db, p.shop_id, m.get("reward"))} for m in _milestones(p)
        ],
        "is_active": p.is_active,
    }
