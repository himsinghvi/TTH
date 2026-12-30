from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app import models  # noqa: F401  (registers tables)
from app.core.config import get_settings
from app.core.database import Base, engine
from app.core.errors import register_error_handlers
from app.modules.analytics.router import router as analytics_router
from app.modules.auth.router import router as auth_router
from app.modules.billing.router import router as billing_router
from app.modules.campaigns.router import router as campaigns_router
from app.modules.customers.router import router as customers_router
from app.modules.loyalty.router import router as loyalty_router
from app.modules.notifications.router import router as notifications_router
from app.modules.portal.router import router as portal_router
from app.modules.products.router import router as products_router
from app.modules.rewards.router import router as rewards_router
from app.modules.settings.router import router as settings_router

settings = get_settings()


def init_db() -> None:
    import time

    from sqlalchemy.exc import DBAPIError

    from app.core.database import SessionLocal
    from app.modules.customers.service import sync_referral_codes
    from app.seed import seed_base, seed_demo

    # Two serverless instances can start at once and race to create tables or the shop; the loser retries.
    for attempt in range(3):
        db = SessionLocal()
        try:
            Base.metadata.create_all(bind=engine)
            shop = seed_base(db)
            sync_referral_codes(db)
            if settings.SEED_DEMO:
                seed_demo(db, shop)
            return
        except DBAPIError:
            db.rollback()
            if attempt == 2:
                raise
            time.sleep(1 + attempt)
        finally:
            db.close()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(title="TTH – The Tea House API", version="1.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json",
              lifespan=lifespan)
register_error_handlers(app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.FRONTEND_URL, "http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

api = APIRouter(prefix="/api/v1")
for r in (auth_router, customers_router, products_router, billing_router, loyalty_router, rewards_router,
          campaigns_router, notifications_router, analytics_router, settings_router, portal_router):
    api.include_router(r)


@api.get("/health")
def health():
    return {"status": "ok"}


app.include_router(api)


# Serve the built PWA (dist/) from the same origin when it exists. On Vercel the CDN serves it instead.
DIST = Path(__file__).resolve().parents[1] / "dist"
if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            from app.core.errors import AppError

            raise AppError(404, "NOT_FOUND", "Endpoint not found")
        file = DIST / path
        if path and file.is_file():
            return FileResponse(file)
        return FileResponse(DIST / "index.html")
