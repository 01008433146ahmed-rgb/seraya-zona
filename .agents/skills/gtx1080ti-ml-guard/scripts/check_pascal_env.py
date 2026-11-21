#!/usr/bin/env python3
"""Audit GTX 1080 Ti (Pascal SM 6.1) ML safety: ban bfloat16 & flash-attn in tools/."""
from __future__ import annotations
import json
import re
import sys
from pathlib import Path

BANNED_RE = re.compile(r"\btorch\.bfloat16\b|dtype\s*=\s*['\"]bfloat16['\"]|attn_implementation\s*=\s*['\"]flash_attention")


def main() -> int:
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd()
    violations: list[dict[str, object]] = []
    tools_dir = root / "tools"
    if tools_dir.exists():
        for py in sorted(tools_dir.glob("*.py")):
            for lineno, line in enumerate(py.read_text(encoding="utf-8", errors="ignore").splitlines(), 1):
                stripped = line.strip()
                if stripped.startswith("#") or "assert " in stripped or "is not torch.bfloat16" in stripped:
                    continue
                if BANNED_RE.search(line):
                    violations.append({"file": str(py.relative_to(root)), "line": lineno, "text": stripped})
    uv_ok = (root / ".research" / "bin" / "uv.exe").exists() or Path(r"C:\Project\radar\bin\uv.exe").exists()
    report = {"ok": len(violations) == 0, "uv_available": uv_ok, "violations": violations}
    print(json.dumps(report, indent=2))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
