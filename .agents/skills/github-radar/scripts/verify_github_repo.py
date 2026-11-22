#!/usr/bin/env python3
"""
github-radar skill verifier — audits GitHub repositories against the GREY ZONE 2026
adoption contract: not archived, pushed within <= 180 days, permissive license, and
open-issue blocker count. Also supports verifying local `.research/vendor/` clones.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

PERMISSIVE_LICENSES = {
    "MIT", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "ISC",
    "MPL-2.0", "0BSD", "Unlicense", "CC0-1.0", "Zlib",
}


def fetch_github_repo(slug: str, timeout: int = 15) -> dict[str, Any]:
    url = f"https://api.github.com/repos/{slug}"
    headers = {
        "User-Agent": "GreyZone-GitHub-Radar/2.0",
        "Accept": "application/vnd.github+json",
    }
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def audit_remote_repo(slug: str, max_stale_days: int) -> dict[str, Any]:
    data = fetch_github_repo(slug)
    archived = bool(data.get("archived"))
    disabled = bool(data.get("disabled"))
    pushed_str = data.get("pushed_at") or ""
    pushed_dt = dt.datetime.fromisoformat(pushed_str.replace("Z", "+00:00")) if pushed_str else None
    now = dt.datetime.now(dt.timezone.utc)
    stale_days = (now - pushed_dt).days if pushed_dt else 99999
    spdx = (data.get("license") or {}).get("spdx_id") or "NONE"

    reasons: list[str] = []
    if archived:
        reasons.append("ARCHIVED")
    if disabled:
        reasons.append("DISABLED")
    if stale_days > max_stale_days:
        reasons.append(f"STALE({stale_days}d>{max_stale_days}d)")
    if spdx not in PERMISSIVE_LICENSES:
        reasons.append(f"LICENSE_REVIEW({spdx})")

    return {
        "repo": slug,
        "status": "PASS" if not reasons else "REJECT",
        "archived": archived,
        "pushed_at": pushed_str,
        "stale_days": stale_days,
        "license": spdx,
        "stars": data.get("stargazers_count", 0),
        "open_issues": data.get("open_issues_count", 0),
        "reasons": reasons,
    }


def audit_local_vendor(vendor_dir: Path, max_stale_days: int) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    if not vendor_dir.exists():
        return results
    now = dt.datetime.now(dt.timezone.utc)
    for child in sorted(vendor_dir.iterdir()):
        if not child.is_dir() or not (child / ".git").exists():
            continue
        ts_raw = subprocess.check_output(
            ["git", "-C", str(child), "log", "-1", "--format=%cI"],
            text=True,
        ).strip()
        commit_dt = dt.datetime.fromisoformat(ts_raw.replace("Z", "+00:00"))
        age_days = max(0, (now - commit_dt).days)
        has_license = any((child / n).exists() for n in ("LICENSE", "LICENSE.md", "LICENSE.txt"))
        reasons = []
        if age_days > max_stale_days:
            reasons.append(f"STALE({age_days}d>{max_stale_days}d)")
        if not has_license:
            reasons.append("NO_LICENSE_FILE")
        results.append({
            "local_repo": child.name,
            "status": "PASS" if not reasons else "WARN",
            "last_commit": ts_raw,
            "age_days": age_days,
            "has_license_file": has_license,
            "reasons": reasons,
        })
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description="GREY ZONE 2026 GitHub Radar Repository Vetter")
    parser.add_argument("repos", nargs="*", help="GitHub slugs (owner/repo)")
    parser.add_argument("--max-stale-days", type=int, default=180)
    parser.add_argument("--local-vendor", default=None, help="Audit local .research/vendor clones")
    args = parser.parse_args()

    failed = False
    report: dict[str, Any] = {"max_stale_days": args.max_stale_days, "remote": [], "local": []}

    for slug in args.repos:
        try:
            res = audit_remote_repo(slug, args.max_stale_days)
            if res["status"] != "PASS":
                failed = True
            report["remote"].append(res)
        except Exception as exc:  # noqa: BLE001
            report["remote"].append({"repo": slug, "status": "ERROR", "error": str(exc)})
            failed = True

    if args.local_vendor:
        report["local"] = audit_local_vendor(Path(args.local_vendor), args.max_stale_days)

    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
