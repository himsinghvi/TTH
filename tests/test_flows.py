"""End-to-end checks for the PRD's critical functional test cases (section 12.1)."""

import os
import tempfile
import uuid

# The tests drop and recreate every table, so they only ever use a throwaway database:
# a temp SQLite file, or TTH_TEST_DATABASE_URL (e.g. an empty Postgres database) if set.
DB_FILE = os.path.join(tempfile.mkdtemp(), "tth_test.db")
os.environ["DATABASE_URL"] = os.environ.get("TTH_TEST_DATABASE_URL") or f"sqlite:///{DB_FILE}"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.core.database import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.seed import OWNER_EMAIL, OWNER_PASSWORD, seed_base, seed_campaigns  # noqa: E402


@pytest.fixture(scope="module")
def client():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    shop = seed_base(db)
    seed_campaigns(db, shop, "history")
    db.close()
    with TestClient(app) as c:
        token = c.post("/api/v1/auth/login", json={"email": OWNER_EMAIL, "password": OWNER_PASSWORD}).json()["access_token"]
        c.headers["Authorization"] = f"Bearer {token}"
        yield c


def products(client):
    return {p["sku"]: p["id"] for p in client.get("/api/v1/products").json()["items"]}


def sale(client, customer_id, items, reward_ids=None, key=None, method="UPI"):
    return client.post("/api/v1/transactions", json={
        "customer_id": customer_id, "items": items, "reward_ids": reward_ids or [],
        "payment_method": method, "idempotency_key": key or str(uuid.uuid4()),
    })


def test_login_rejects_bad_password():
    with TestClient(app) as c:
        r = c.post("/api/v1/auth/login", json={"email": OWNER_EMAIL, "password": "wrong"})
        assert r.status_code == 401
        assert r.json()["error"]["code"] == "INVALID_CREDENTIALS"


def test_register_and_duplicate_phone(client):
    r = client.post("/api/v1/customers", json={"name": "Rahul Sharma", "phone": "+91 98765 43210", "whatsapp_opt_in": True})
    assert r.status_code == 200 and r.json()["created"] is True
    cust = r.json()["customer"]
    assert cust["customer_code"].startswith("TTH-")
    assert cust["phone"] == "9876543210"
    again = client.post("/api/v1/customers", json={"name": "Someone Else", "phone": "9876543210"}).json()
    assert again["created"] is False and again["customer"]["id"] == cust["id"]


def test_invalid_phone_rejected(client):
    r = client.post("/api/v1/customers", json={"name": "Bad Number", "phone": "12345"})
    assert r.status_code == 422


def test_qr_lookup_and_revoked_qr(client):
    cust = client.post("/api/v1/customers", json={"name": "Qr Person", "phone": "9123456780"}).json()["customer"]
    token = cust["qr_token"]
    lookup = lambda t: client.post("/api/v1/customers/lookup-qr", json={"token": t})  # noqa: E731
    assert lookup(token).json()["customer"]["id"] == cust["id"]
    for alt in (f"http://192.168.1.5:8000/my/card/{token}", cust["customer_code"].lower(), "+91 91234 56780"):
        assert lookup(alt).json()["customer"]["id"] == cust["id"], alt
    assert lookup("TTH-999999").status_code == 404
    client.post(f"/api/v1/customers/{cust['id']}/qr/regenerate")
    r = client.post("/api/v1/customers/lookup-qr", json={"token": token})
    assert r.status_code == 410


def test_bill_64_and_idempotency(client):
    p = products(client)
    cust = client.post("/api/v1/customers/lookup-phone", json={"phone": "9876543210"}).json()["customer"]
    key = str(uuid.uuid4())
    items = [{"product_id": p["TEA-12"], "quantity": 2}, {"product_id": p["BM-40"], "quantity": 1}]
    r1 = sale(client, cust["id"], items, key=key).json()
    assert r1["total_paise"] == 6400 and r1["subtotal_paise"] == 6400
    assert r1["loyalty"]["visit_added"] is True
    r2 = sale(client, cust["id"], items, key=key).json()
    assert r2["duplicate"] is True and r2["id"] == r1["id"]
    listing = client.get("/api/v1/transactions", params={"q": r1["invoice_number"]}).json()
    assert listing["total"] == 1


def test_milestones_redemption_and_reversal(client):
    p = products(client)
    cust = client.post("/api/v1/customers", json={"name": "Loyal Lata", "phone": "9000000005"}).json()["customer"]
    tea = [{"product_id": p["TEA-12"], "quantity": 1}]
    results = [sale(client, cust["id"], tea).json() for _ in range(5)]
    assert results[3]["loyalty"]["reward_earned"] is None
    fifth = results[4]
    assert fifth["loyalty"]["reward_earned"]["name"] == "Free Tea"
    reward_id = fifth["loyalty"]["reward_earned"]["id"]

    # Below-minimum bill: no stamp
    small = sale(client, cust["id"], [{"product_id": p["BIS-05"], "quantity": 1}]).json()
    assert small["loyalty"]["visit_added"] is False

    # Redeem free tea: total 0, no stamp; second redemption rejected
    red = sale(client, cust["id"], tea, reward_ids=[reward_id]).json()
    assert red["total_paise"] == 0 and red["loyalty"]["visit_added"] is False
    again = sale(client, cust["id"], tea, reward_ids=[reward_id])
    assert again.status_code == 409

    # Free item must be in the cart
    for _ in range(5):
        sale(client, cust["id"], tea)
    rewards = client.get(f"/api/v1/rewards/eligible/{cust['id']}").json()["items"]
    bm = next(r for r in rewards if r["name"] == "Free Bun Maska")
    missing = sale(client, cust["id"], tea, reward_ids=[bm["id"]])
    assert missing.status_code == 400 and missing.json()["error"]["code"] == "REWARD_ITEM_MISSING"

    # Cancelling the 10th-visit bill reverses the visit and revokes the unredeemed reward
    txns = client.get(f"/api/v1/customers/{cust['id']}/transactions").json()["items"]
    tenth = txns[0]
    before = client.get(f"/api/v1/loyalty/accounts/{cust['id']}").json()["lifetime_visits"]
    client.post(f"/api/v1/transactions/{tenth['id']}/cancel", json={"reason": "Wrong customer"})
    after = client.get(f"/api/v1/loyalty/accounts/{cust['id']}").json()["lifetime_visits"]
    assert after == before - 1
    assert client.get(f"/api/v1/rewards/{bm['id']}").json()["status"] == "REVOKED"

    # Cancelling the redemption bill restores the free tea
    client.post(f"/api/v1/transactions/{red['id']}/cancel", json={"reason": "Mistake"})
    assert client.get(f"/api/v1/rewards/{reward_id}").json()["status"] == "AVAILABLE"


def test_many_stamps_same_day_and_removal(client):
    p = products(client)
    cust = client.post("/api/v1/customers", json={"name": "Thrice Daily", "phone": "9000000006"}).json()["customer"]
    tea = [{"product_id": p["TEA-12"], "quantity": 1}]
    for _ in range(3):
        assert sale(client, cust["id"], tea).json()["loyalty"]["visit_added"] is True
    preview = client.post("/api/v1/transactions/preview", json={"customer_id": cust["id"], "items": tea}).json()
    assert preview["loyalty"]["will_earn_stamp"] is True
    assert client.get(f"/api/v1/loyalty/accounts/{cust['id']}").json()["lifetime_visits"] == 3
    r = client.post("/api/v1/loyalty/adjustments", json={"customer_id": cust["id"], "delta": -1, "reason": "Removed at counter"})
    assert r.status_code == 200 and r.json()["progress"]["lifetime_visits"] == 2


def test_combo_discount_and_preview(client):
    p = products(client)
    bill = client.post("/api/v1/transactions/preview", json={
        "items": [{"product_id": p["COF-25"], "quantity": 1}, {"product_id": p["BM-40"], "quantity": 1}]}).json()
    assert bill["subtotal_paise"] == 6500
    assert bill["total_paise"] == 5500


def test_referral_rewards_on_first_purchase(client):
    p = products(client)
    referrer = client.post("/api/v1/customers", json={"name": "Ref Ravi", "phone": "9000000007"}).json()["customer"]
    assert referrer["referral_code"] == "9000000007"
    friend = client.post("/api/v1/customers", json={"name": "New Nisha", "phone": "9000000008",
                                                    "referral_code": "+91 90000 00007"}).json()["customer"]
    assert client.get(f"/api/v1/customers/{referrer['id']}").json()["referral_counts"] == {"total": 1, "completed": 0}
    sale(client, friend["id"], [{"product_id": p["TEA-12"], "quantity": 1}])
    assert any(r["source"] == "REFERRAL" for r in client.get(f"/api/v1/rewards/eligible/{friend['id']}").json()["items"])
    assert any(r["source"] == "REFERRAL" for r in client.get(f"/api/v1/rewards/eligible/{referrer['id']}").json()["items"])
    assert client.get(f"/api/v1/customers/{referrer['id']}").json()["referral_counts"] == {"total": 1, "completed": 1}
    listed = client.get("/api/v1/customers", params={"q": "9000000007"}).json()["items"][0]
    assert listed["referral_counts"]["completed"] == 1

    bad = client.post("/api/v1/customers", json={"name": "No Friend", "phone": "9000000009", "referral_code": "9111111111"})
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "INVALID_REFERRAL"


def test_campaign_lifecycle_and_draw(client):
    p = products(client)
    body = {
        "name": "Test Lucky Draw", "campaign_type": "LUCKY_DRAW", "start_at": "2020-01-01T00:00:00",
        "end_at": "2099-01-01T00:00:00", "rules": {"minimum_bill_paise": 3000},
        "reward": {"type": "FREE_PRODUCT", "product_id": p["BM-40"]},
    }
    camp = client.post("/api/v1/campaigns", json=body).json()
    assert camp["status"] == "DRAFT"
    assert client.post(f"/api/v1/campaigns/{camp['id']}/activate").json()["status"] == "ACTIVE"
    cust = client.post("/api/v1/customers", json={"name": "Lucky Lalit", "phone": "9000000009"}).json()["customer"]
    sale(client, cust["id"], [{"product_id": p["LMT-30"], "quantity": 1}])
    entries = client.get(f"/api/v1/campaigns/{camp['id']}/entries").json()["items"]
    assert len(entries) == 1
    winners = client.post(f"/api/v1/campaigns/{camp['id']}/draw", json={"winners": 1}).json()["winners"]
    assert winners[0]["customer_id"] == cust["id"]
    assert client.delete(f"/api/v1/campaigns/{camp['id']}").status_code == 400
    assert client.post(f"/api/v1/campaigns/{camp['id']}/complete").json()["status"] == "COMPLETED"


def test_customer_portal_otp_flow(client):
    with TestClient(app) as c:
        otp = c.post("/api/v1/portal/auth/request-otp", json={"phone": "9876543210"}).json()
        assert otp["is_registered"] is True
        tok = c.post("/api/v1/portal/auth/verify-otp", json={"phone": "9876543210", "code": otp["demo_code"]}).json()["access_token"]
        me = c.get("/api/v1/portal/me", headers={"Authorization": f"Bearer {tok}"}).json()
        assert me["customer"]["name"] == "Rahul Sharma"
        assert me["loyalty"]["lifetime_visits"] >= 1
        # Owner endpoints are not reachable with a customer token
        assert c.get("/api/v1/customers", headers={"Authorization": f"Bearer {tok}"}).status_code == 403

        otp2 = c.post("/api/v1/portal/auth/request-otp", json={"phone": "9555512345"}).json()
        assert otp2["is_registered"] is False
        reg = c.post("/api/v1/portal/auth/verify-otp", json={"phone": "9555512345", "code": otp2["demo_code"]}).json()
        tok2 = c.post("/api/v1/portal/auth/register", json={"registration_token": reg["registration_token"], "name": "Self Joiner",
                                                             "whatsapp_opt_in": True}).json()["access_token"]
        assert c.get("/api/v1/portal/me", headers={"Authorization": f"Bearer {tok2}"}).json()["qr_token"]


def test_analytics_endpoints(client):
    for path in ("overview", "sales", "customers", "campaigns", "loyalty"):
        assert client.get(f"/api/v1/analytics/{path}").status_code == 200
    r = client.get("/api/v1/analytics/export", params={"kind": "customers"})
    assert r.status_code == 200 and "Rahul Sharma" in r.text


def test_session_renews_when_token_is_old(client):
    import time

    import jwt

    from app.core.config import get_settings

    fresh = client.get("/api/v1/auth/me")
    assert fresh.status_code == 200 and "x-session-token" not in fresh.headers

    me = fresh.json()
    old = jwt.encode({"sub": me["user_id"], "shop_id": me["shop_id"], "kind": "user", "role": me["role"],
                      "iat": int(time.time()) - 3 * 86400, "exp": int(time.time()) + 3600}, get_settings().JWT_SECRET, algorithm="HS256")
    r = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {old}"})
    assert r.status_code == 200
    renewed = r.headers["x-session-token"]
    assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {renewed}"}).status_code == 200
