from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from sqlalchemy.pool import NullPool

from app.core.config import ON_VERCEL, get_settings

settings = get_settings()

_is_sqlite = settings.DATABASE_URL.startswith("sqlite")
_engine_kw: dict = {"pool_pre_ping": True}
if _is_sqlite:
    _engine_kw["connect_args"] = {"check_same_thread": False, "timeout": 30}
elif ON_VERCEL:
    # Serverless instances come and go; let the provider's pooler (e.g. Neon) hold connections.
    _engine_kw["poolclass"] = NullPool
engine = create_engine(settings.DATABASE_URL, **_engine_kw)

if _is_sqlite:

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_conn, _):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.execute("PRAGMA journal_mode=WAL")
        cur.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
