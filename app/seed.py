"""Seed the TTH shop.

    python -m app.seed            # shop, owner, catalogue, loyalty program, campaigns + demo data
    python -m app.seed --no-demo  # without demo customers and sales
    python -m app.seed --reset    # drop and recreate all tables first
"""

import argparse
import random
import uuid
from datetime import date, datetime, timedelta

from sqlalchemy import select, update

from app import models  # noqa: F401
from app.core.database import Base, SessionLocal, engine
from app.core.security import hash_password
from app.core.timeutil import IST, local_today, utcnow
from app.models import (
    Campaign,
    CampaignEvent,
    Coupon,
    Customer,
    LoyaltyEvent,
    LoyaltyProgram,
    Notification,
    Product,
    ProductCategory,
    Reward,
    RewardRedemption,
    Shop,
    Transaction,
    User,
)
from app.modules.billing.service import complete_sale
from app.modules.campaigns.service import add_entry
from app.modules.customers.service import create_customer

OWNER_EMAIL = "owner@tth.in"
OWNER_PASSWORD = "TeaHouse@123"

CATEGORIES = ["Tea", "Coffee", "Food", "Snacks"]
INITIAL_PRODUCTS = [
    {"name": "Tea", "sku": "TEA-12", "price": 1200, "cat": "Tea", "emoji": "🍵"},
    {"name": "Lemon Tea", "sku": "LMT-30", "price": 3000, "cat": "Tea", "emoji": "🍋"},
    {"name": "Coffee", "sku": "COF-25", "price": 2500, "cat": "Coffee", "emoji": "☕"},
    {"name": "Black Coffee", "sku": "BCF-20", "price": 2000, "cat": "Coffee", "emoji": "🖤"},
    {"name": "Bun Maska", "sku": "BM-40", "price": 4000, "cat": "Food", "emoji": "🥯"},
    {"name": "Biscuit", "sku": "BIS-05", "price": 500, "cat": "Snacks", "emoji": "🍪"},
    {"name": "Biscuit", "sku": "BIS-10", "price": 1000, "cat": "Snacks", "emoji": "🍘"},
    {"name": "Cookies", "sku": "CK-05", "price": 500, "cat": "Snacks", "emoji": "🥠"},
    {"name": "Cookies", "sku": "CK-10", "price": 1000, "cat": "Snacks", "emoji": "🍩"},
]

DEMO_NAMES = [
    "Rahul Sharma", "Priya Patel", "Amit Verma", "Sneha Iyer", "Vikram Singh", "Anjali Gupta", "Rohan Mehta",
    "Kavya Nair", "Arjun Reddy", "Pooja Joshi", "Sanjay Kulkarni", "Neha Kapoor", "Karan Malhotra", "Divya Menon",
    "Aditya Rao", "Meera Desai", "Suresh Yadav", "Ritu Agarwal", "Manish Tiwari", "Shreya Ghosh", "Nikhil Jain",
    "Isha Chauhan", "Deepak Mishra", "Lakshmi Pillai", "Varun Bhatia", "Tanvi Shah", "Harish Naidu", "Aisha Khan",
    "Gaurav Saxena", "Nandini Bose", "Abhishek Pandey", "Simran Kaur", "Rajesh Kumar", "Pallavi Sinha", "Mohit Arora",
    "Swati Dubey", "Yash Thakur", "Farhan Ali", "Bhavna Trivedi", "Kunal Chopra",
]


def utc_from_ist(d: date, hour: int, minute: int) -> datetime:
    from datetime import timezone

    return datetime(d.year, d.month, d.day, hour, minute, tzinfo=IST).astimezone(timezone.utc).replace(tzinfo=None)


def seed_base(db) -> Shop:
    shop = db.scalar(select(Shop).where(Shop.slug == "the-tea-house"))
    if shop:
        print("Shop already exists, skipping base seed.")
        return shop
    # Fixed IDs keep the owner's saved login valid if a throwaway database (e.g. SQLite in /tmp on Vercel) is recreated.
    shop = Shop(id=str(uuid.uuid5(uuid.NAMESPACE_URL, "tth:shop:the-tea-house")), name="The Tea House", slug="the-tea-house",
                phone="9800000000", address="Main Market Road", timezone="Asia/Kolkata", currency="INR", settings={})
    db.add(shop)
    db.flush()
    db.add(User(id=str(uuid.uuid5(uuid.NAMESPACE_URL, f"tth:user:{OWNER_EMAIL}")), shop_id=shop.id, name="TTH Owner", email=OWNER_EMAIL, password_hash=hash_password(OWNER_PASSWORD), role="OWNER"))
    cats = {}
    for i, name in enumerate(CATEGORIES):
        c = ProductCategory(shop_id=shop.id, name=name, display_order=i + 1)
        db.add(c)
        db.flush()
        cats[name] = c.id
    for i, p in enumerate(INITIAL_PRODUCTS):
        db.add(Product(shop_id=shop.id, category_id=cats[p["cat"]], sku=p["sku"], name=p["name"],
                       selling_price_paise=p["price"], emoji=p["emoji"], display_order=i + 1))
    db.flush()
    sku = {p.sku: p.id for p in db.scalars(select(Product).where(Product.shop_id == shop.id))}
    db.add(LoyaltyProgram(
        shop_id=shop.id, name="TTH Chai Card", description="Every qualifying visit earns a stamp. Rewards at 5, 10 and 15 visits, then the card repeats.",
        minimum_bill_paise=1200, max_visits_per_day=1, repeat_cycle_enabled=True, reward_validity_days=60,
        milestones=[
            {"visit": 5, "reward": {"type": "FREE_PRODUCT", "product_id": sku["TEA-12"], "name": "Free Tea"}},
            {"visit": 10, "reward": {"type": "FREE_PRODUCT", "product_id": sku["BM-40"], "name": "Free Bun Maska"}},
            {"visit": 15, "reward": {"type": "MAX_VALUE_ITEM", "max_value_paise": 3000, "category_names": ["Tea", "Coffee"], "name": "Any drink up to ₹30"}},
        ],
    ))
    db.commit()
    print(f"Created shop, owner ({OWNER_EMAIL} / {OWNER_PASSWORD}), catalogue and loyalty program.")
    return shop


def _campaign(db, shop, **kw) -> Campaign:
    c = Campaign(shop_id=shop.id, **kw)
    db.add(c)
    db.flush()
    return c


def seed_campaigns(db, shop: Shop, phase: str) -> None:
    sku = {p.sku: p.id for p in db.scalars(select(Product).where(Product.shop_id == shop.id))}
    now = utcnow()
    today = local_today()
    free = lambda code, days=30: {"type": "FREE_PRODUCT", "product_id": sku[code], "validity_days": days}  # noqa: E731
    if phase == "history":
        _campaign(db, shop, name="Coffee + Bun Maska Combo", description="Perfect pair at a special price.", campaign_type="COMBO",
                  template_key="combo", status="ACTIVE", start_at=now - timedelta(days=50), end_at=utc_from_ist(date(2027, 1, 31), 23, 59),
                  rules={"product_ids": [sku["COF-25"], sku["BM-40"]], "combo_price_paise": 5500}, activated_at=now - timedelta(days=50),
                  message_template="Hi {name}, enjoy Coffee + Bun Maska for just ₹55 at The Tea House!", channels=["WHATSAPP", "QR"])
        _campaign(db, shop, name="Bring a Friend", description="Share your referral code. When your friend makes their first purchase, you both get a treat.",
                  campaign_type="REFERRAL", template_key="bring_friend", status="ACTIVE", start_at=now - timedelta(days=50),
                  end_at=utc_from_ist(date(2027, 3, 31), 23, 59), rules={"minimum_bill_paise": 1200},
                  reward={"referrer": free("BIS-05"), "referred": free("BIS-05")}, limits={"per_customer": 10}, activated_at=now - timedelta(days=50),
                  message_template="Bring a friend to The Tea House, {name}! You both get a free biscuit. Your code: {referral_code}", channels=["WHATSAPP"])
        db.commit()
        return

    anniv_start, anniv_end = utc_from_ist(date(2027, 1, 2), 0, 0), utc_from_ist(date(2027, 1, 8), 23, 59)
    _campaign(db, shop, name="TTH Anniversary Loyalty Week", description="Celebrate TTH's anniversary. Every visit counts towards special rewards.",
              campaign_type="VISIT_BASED", template_key="anniversary_week", status="SCHEDULED", start_at=anniv_start, end_at=anniv_end,
              rules={"minimum_bill_paise": 1200, "max_visits_per_day": 1, "milestones": [
                  {"visit": 5, "reward": free("TEA-12")},
                  {"visit": 10, "reward": free("BM-40")},
                  {"visit": 15, "reward": {"type": "MAX_VALUE_ITEM", "max_value_paise": 3000, "category_names": ["Tea", "Coffee"], "name": "Any drink up to ₹30", "validity_days": 30}},
              ]}, message_template="TTH is celebrating its anniversary, {name}! Every visit this week brings you closer to free treats.",
              channels=["WHATSAPP", "PRINTED_CARD"])
    _campaign(db, shop, name="Lucky Chai Draw", description="Every purchase above ₹30 gets a lucky coupon. Winner announced on 8 January.",
              campaign_type="LUCKY_DRAW", template_key="lucky_chai", status="SCHEDULED", start_at=anniv_start, end_at=anniv_end,
              rules={"minimum_bill_paise": 3000, "max_entries_per_day": 1},
              reward={**free("BM-40"), "name": "Free Bun Maska + Chai Hamper"},
              message_template="Spend ₹30 or more at TTH this week, {name}, and you're in the Lucky Chai draw!", channels=["WHATSAPP"])
    _campaign(db, shop, name="Birthday Special", description="A little birthday treat from TTH.", campaign_type="BIRTHDAY",
              template_key="birthday", status="ACTIVE", start_at=now - timedelta(days=1), end_at=utc_from_ist(date(2027, 12, 31), 23, 59),
              rules={"window_days": 0}, reward=free("BIS-10", 7), activated_at=now,
              message_template="Happy Birthday {name}! A free biscuit is waiting for you at The Tea House.", channels=["WHATSAPP"])
    _campaign(db, shop, name="We Miss You", description="A welcome-back treat for customers who haven't visited in a while.",
              campaign_type="WIN_BACK", template_key="win_back", status="ACTIVE", start_at=now - timedelta(minutes=1),
              end_at=utc_from_ist(today + timedelta(days=60), 23, 59), rules={"inactive_days": 15}, reward=free("TEA-12", 14),
              limits={"per_customer": 1}, activated_at=now,
              message_template="We miss your chai visits, {name}! Come back this week and your next tea is on us.", channels=["WHATSAPP"])
    _campaign(db, shop, name="Chai Happy Hours", description="₹2 off every tea from 4–6 pm.", campaign_type="DISCOUNT",
              template_key="happy_hours", status="ACTIVE", start_at=now - timedelta(minutes=1), end_at=utc_from_ist(today + timedelta(days=30), 23, 59),
              rules={"target": "PRODUCT", "product_ids": [sku["TEA-12"]], "discount_type": "FLAT", "value": 200,
                     "time_window": {"start": "16:00", "end": "18:00"}}, activated_at=now,
              message_template="Chai Happy Hours at TTH, {name}! ₹2 off every tea from 4–6 pm.", channels=["WHATSAPP", "QR"])
    eng = _campaign(db, shop, name="Chai ke bina meri subah...", description="Complete the sentence on our story wall. One winner every day!",
                    campaign_type="ENGAGEMENT", template_key="customer_of_day", status="ACTIVE", start_at=now - timedelta(days=2),
                    end_at=anniv_end, rules={"prompt": "Complete the sentence: \"Chai ke bina meri subah...\"", "winners_per_day": 1},
                    reward=free("BM-40", 14), limits={"per_customer": 3}, activated_at=now - timedelta(days=2),
                    message_template="Complete the sentence \"Chai ke bina meri subah...\" at TTH, {name}. Best entry wins a free Bun Maska!",
                    channels=["WHATSAPP"])
    _campaign(db, shop, name="₹2 off Tea", description="₹2 off every tea.", campaign_type="DISCOUNT", template_key="tea_discount",
              status="DRAFT", start_at=utc_from_ist(date(2027, 1, 10), 0, 0), end_at=utc_from_ist(date(2027, 1, 16), 23, 59),
              rules={"target": "PRODUCT", "product_ids": [sku["TEA-12"]], "discount_type": "FLAT", "value": 200},
              message_template="Enjoy ₹2 off every tea at TTH this week, {name}!", channels=["WHATSAPP"])
    db.commit()

    stories = ["...adhoori hai, jaise bina shakkar ki kheer!", "...shuru hi nahi hoti. TTH ki adrak wali chai is love.",
               "...Monday jaisi lagti hai, har din!", "...ek khaali cup jaisi hai."]
    custs = db.scalars(select(Customer).where(Customer.shop_id == shop.id).limit(len(stories))).all()
    for c, s in zip(custs, stories):
        add_entry(db, shop, eng, c, s, "COUNTER")
    db.commit()


def _backdate(db, txn_id: str, when: datetime) -> None:
    db.execute(update(Transaction).where(Transaction.id == txn_id).values(completed_at=when, created_at=when))
    db.execute(update(LoyaltyEvent).where(LoyaltyEvent.transaction_id == txn_id).values(created_at=when))
    for r in db.scalars(select(Reward).where(Reward.source_transaction_id == txn_id)):
        if r.expires_at:
            r.expires_at = when + (r.expires_at - r.earned_at)
        r.earned_at = when
    db.execute(update(RewardRedemption).where(RewardRedemption.transaction_id == txn_id).values(redeemed_at=when))
    for red in db.scalars(select(RewardRedemption).where(RewardRedemption.transaction_id == txn_id)):
        db.execute(update(Reward).where(Reward.id == red.reward_id).values(redeemed_at=when))
    db.execute(update(CampaignEvent).where(CampaignEvent.transaction_id == txn_id).values(occurred_at=when))
    db.execute(update(Coupon).where(Coupon.transaction_id == txn_id).values(created_at=when))


def seed_demo(db, shop: Shop) -> None:
    if db.scalar(select(Customer.id).where(Customer.shop_id == shop.id)):
        print("Customers already exist, skipping demo data.")
        return
    rng = random.Random(27)
    owner = db.scalar(select(User).where(User.shop_id == shop.id))
    products = {p.sku: p for p in db.scalars(select(Product).where(Product.shop_id == shop.id))}
    today = local_today()
    seed_campaigns(db, shop, "history")

    # Customers: (name, phone, visits, first_days_ago, last_days_ago)
    customers: list[tuple[Customer, list[date]]] = []
    for i, name in enumerate(DEMO_NAMES):
        phone = "9876543210" if i == 0 else f"9{rng.randint(100000000, 999999999)}"
        if i == 0:
            visit_days = sorted(today - timedelta(days=d) for d in (12, 9, 6, 3))  # 4 visits: one away from free tea
        else:
            profile = rng.random()
            if profile < 0.2:  # lapsed
                first, last, n = rng.randint(35, 50), rng.randint(16, 34), rng.randint(2, 6)
            elif profile < 0.45:  # regulars
                first, last, n = rng.randint(30, 50), rng.randint(0, 3), rng.randint(9, 19)
            else:
                first, last, n = rng.randint(5, 40), rng.randint(0, 8), rng.randint(1, 8)
            first = max(first, last)
            span = list(range(last, first + 1))
            visit_days = sorted(today - timedelta(days=d) for d in rng.sample(span, min(n, len(span))))
        referral = None
        if i in (7, 12, 21) and customers:
            referral = customers[i - 5][0].referral_code
        dob = None
        if i == 3:
            dob = date(1995, today.month, today.day)
        elif rng.random() < 0.5:
            dob = date(rng.randint(1975, 2004), rng.randint(1, 12), rng.randint(1, 28))
        c, _ = create_customer(db, shop, name=name, phone=phone, date_of_birth=dob, whatsapp_opt_in=rng.random() < 0.8,
                               referral_code=referral, preferred_product_id=rng.choice([products["TEA-12"].id, products["COF-25"].id, None]),
                               actor_id=owner.id)
        db.commit()
        created = utc_from_ist(visit_days[0], 7, 0) - timedelta(minutes=5) if visit_days else utcnow()
        c.created_at = created
        db.execute(update(Notification).where(Notification.customer_id == c.id).values(created_at=created, status="SENT"))
        db.commit()
        customers.append((c, visit_days))

    events = []
    for c, days in customers:
        for d in days:
            if d == today:
                hour = rng.randint(7, max(7, min(21, (utcnow() + timedelta(hours=5, minutes=30)).hour - 1)))
            else:
                hour = rng.choice([7, 8, 8, 9, 10, 11, 12, 16, 17, 17, 18, 19, 20])
            events.append((utc_from_ist(d, hour, rng.randint(0, 59)), c))
    for back in range(0, 45):
        d = today - timedelta(days=back)
        for _ in range(rng.randint(3, 9) if back else rng.randint(1, 4)):
            hour = rng.choice([7, 8, 9, 12, 16, 17, 18])
            if d == today and hour >= (utcnow() + timedelta(hours=5, minutes=30)).hour:
                continue
            events.append((utc_from_ist(d, hour, rng.randint(0, 59)), None))
    events.sort(key=lambda e: e[0])

    baskets = [
        [("TEA-12", 1)], [("TEA-12", 2)], [("TEA-12", 1), ("BIS-05", 1)], [("COF-25", 1)], [("COF-25", 1), ("BM-40", 1)],
        [("TEA-12", 2), ("BM-40", 1)], [("LMT-30", 1)], [("BCF-20", 1), ("CK-10", 1)], [("TEA-12", 1), ("CK-05", 2)],
        [("TEA-12", 3), ("BIS-10", 1)], [("BM-40", 1), ("TEA-12", 1)],
    ]
    for when, c in events:
        if when > utcnow():
            continue
        basket = dict(rng.choice(baskets))
        reward_ids = []
        if c:
            avail = db.scalars(select(Reward).where(Reward.customer_id == c.id, Reward.status == "AVAILABLE")).all()
            for r in avail:
                if rng.random() < 0.7:
                    if r.reward_type == "FREE_PRODUCT" and r.product:
                        basket[r.product.sku] = basket.get(r.product.sku, 0) + 1
                    elif r.reward_type == "MAX_VALUE_ITEM":
                        basket["LMT-30"] = basket.get("LMT-30", 0) + 1
                    reward_ids.append(r.id)
        payload = {
            "customer_id": c.id if c else None,
            "items": [{"product_id": products[s].id, "quantity": q} for s, q in basket.items()],
            "reward_ids": reward_ids,
            "payment_method": rng.choice(["UPI", "UPI", "UPI", "CASH", "CASH"]),
            "idempotency_key": f"seed-{uuid.uuid4()}",
        }
        res = complete_sale(db, shop, owner.id, payload)
        _backdate(db, res["id"], when)
        db.commit()

    # Re-number invoices chronologically.
    year_txns = db.scalars(select(Transaction).where(Transaction.shop_id == shop.id).order_by(Transaction.completed_at)).all()
    for t in year_txns:
        t.invoice_number = f"TMP-{t.id}"
    db.flush()
    seq: dict[int, int] = {}
    for t in year_txns:
        y = (t.completed_at + timedelta(hours=5, minutes=30)).year
        seq[y] = seq.get(y, 0) + 1
        t.invoice_number = f"TTH-{y}-{seq[y]:06d}"
    # Older owner alerts are considered read.
    db.execute(update(Notification).where(Notification.shop_id == shop.id, Notification.audience == "OWNER",
                                          Notification.created_at < utcnow() - timedelta(hours=2)).values(read_at=utcnow()))
    db.execute(update(Notification).where(Notification.shop_id == shop.id, Notification.channel == "WHATSAPP",
                                          Notification.status == "QUEUED", Notification.created_at < utcnow() - timedelta(days=1)).values(status="SENT", sent_at=utcnow()))
    db.commit()
    print(f"Created {len(customers)} demo customers and {len(year_txns)} sales over the last 45 days.")
    seed_campaigns(db, shop, "current")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--reset", action="store_true")
    parser.add_argument("--no-demo", action="store_true")
    args = parser.parse_args()
    if args.reset:
        Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        shop = seed_base(db)
        if args.no_demo:
            if not db.scalar(select(Campaign.id).where(Campaign.shop_id == shop.id)):
                seed_campaigns(db, shop, "history")
                seed_campaigns(db, shop, "current")
        else:
            seed_demo(db, shop)
    finally:
        db.close()
    print("Done.")


if __name__ == "__main__":
    main()
