"""Run the whole app (API + web app) on one port.

    python run.py                 # http://localhost:8000
    python run.py --port 8100     # another port
    python run.py --host 0.0.0.0  # reachable from phones on the shop Wi-Fi
    python run.py --rebuild       # rebuild the web app first
"""

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

import uvicorn

ROOT = Path(__file__).resolve().parent


def build_frontend() -> None:
    npm = shutil.which("npm")
    if not npm:
        sys.exit("Node.js/npm is needed to build the web app: https://nodejs.org")
    if not (ROOT / "node_modules").exists():
        subprocess.run([npm, "install"], cwd=ROOT, check=True)
    subprocess.run([npm, "run", "build"], cwd=ROOT, check=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--rebuild", action="store_true")
    parser.add_argument("--reload", action="store_true", help="restart the API when Python files change")
    args = parser.parse_args()

    if args.rebuild or not (ROOT / "dist" / "index.html").exists():
        build_frontend()
    print(f"\n  The Tea House is running at http://{'localhost' if args.host == '127.0.0.1' else args.host}:{args.port}\n")
    uvicorn.run("app.main:app", host=args.host, port=args.port, reload=args.reload,
                reload_dirs=[str(ROOT / "app")] if args.reload else None)


if __name__ == "__main__":
    main()
