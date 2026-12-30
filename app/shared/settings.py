"""Shop-level application settings with defaults (stored in shops.settings JSON)."""

import copy

from app.models import Shop

DEFAULT_SETTINGS: dict = {
    "tagline": "Every Sip. Every Visit. Every Smile.",
    "receipt_footer": "Thank you for visiting The Tea House!",
    "whatsapp_number": "",
    # Address customers' phones use to open the app (printed in card QR codes), e.g. https://tth.example.in
    "public_url": "",
    "segments": {
        "regular_min_visits": 5,
        "vip_min_spend_paise": 150000,
        "at_risk_days": 7,
        "lost_days": 30,
        "favourite_share_percent": 60,
    },
    "templates": {
        "WELCOME": "Welcome to The Tea House, {name}! Your loyalty card {code} is active. Every 5th visit earns you a free treat.",
        "ONE_MORE_VISIT": "Hi {name}, just one more visit to unlock your {reward} at The Tea House!",
        "REWARD_READY": "Congratulations {name}! Your {reward} is waiting for you at The Tea House.",
        "BIRTHDAY": "Happy Birthday {name}! A little treat is waiting for you at The Tea House today.",
        "WIN_BACK": "We miss your chai visits, {name}! Drop by The Tea House this week for a special treat.",
        "REFERRAL_DONE": "Thank you for bringing a friend to The Tea House, {name}! Your {reward} is ready.",
        "REWARD_EXPIRING": "Hi {name}, your {reward} at The Tea House expires soon. See you!",
    },
}


def _merge(base: dict, override: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out


def shop_settings(shop: Shop) -> dict:
    return _merge(DEFAULT_SETTINGS, shop.settings or {})
