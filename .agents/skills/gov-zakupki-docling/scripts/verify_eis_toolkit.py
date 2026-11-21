#!/usr/bin/env python3
"""Verify C:\\Project\\radar\\toolkits\\eis_docling SSL CA bundle and end-to-end parser self-test."""
from __future__ import annotations
import subprocess
import sys
from pathlib import Path

TOOLKIT = Path(r"C:\Project\radar\toolkits\eis_docling")
VENV_PY = TOOLKIT / ".venv" / "Scripts" / "python.exe"
TEST_SCRIPT = TOOLKIT / "test_eis_docling.py"
CA_BUNDLE = TOOLKIT / "certs" / "russian_trusted_bundle.pem"


def main() -> int:
    if not VENV_PY.exists():
        print(f"[gov-zakupki-docling] ERROR: missing venv python at {VENV_PY}", file=sys.stderr)
        return 1
    if not CA_BUNDLE.exists():
        print(f"[gov-zakupki-docling] ERROR: missing Mintsifry CA bundle at {CA_BUNDLE}", file=sys.stderr)
        return 1
    proc = subprocess.run([str(VENV_PY), str(TEST_SCRIPT)], check=False)
    return proc.returncode


if __name__ == "__main__":
    raise SystemExit(main())
