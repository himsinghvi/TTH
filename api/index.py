"""Vercel serverless entry point: every /api/* request is rewritten here (see vercel.json)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.main import app, init_db  # noqa: E402

init_db()

__all__ = ["app"]
