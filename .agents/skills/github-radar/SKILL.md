---
name: github-radar
description: >-
  Protocol for discovering, vetting, and sandboxing fresh GitHub open-source libraries
  before integrating them into GREY ZONE 2026. Filters out archived or stale (>180 days)
  repositories via GitHub API, audits license & open blockers, and mandates isolated
  `.research/vendor/` prototyping before any production import.
---

# GitHub Radar — Open-Source Vetting Protocol

Use this skill whenever evaluating a third-party GitHub repository for cartography, rendering, TTS, or tooling in **GREY ZONE 2026**.

## Mandatory 4-Gate Screening Checklist

1. **Activity & Maintenance Gate (`<= 180 days`)**
   - Reject any repository marked `archived: true` or `disabled: true` (e.g., `resemble-ai/chatterbox` archived Aug 2026).
   - Reject repositories whose `pushed_at` timestamp is older than **180 days** unless explicitly approved as a frozen standard.
2. **License & Commercial Distribution Gate (VK Play Safe)**
   - Allow permissive licenses (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `MPL-2.0`, `0BSD`).
   - Flag copyleft (`GPL-*`, `AGPL-*`) or `NOASSERTION` licenses as **BLOCKED** for bundled game binaries.
3. **Blocker & Platform Compatibility Gate**
   - Inspect open issues for Windows / WebView2 / Pascal GPU / WebGL2 regressions.
   - Check `package.json` / `pyproject.toml` peer dependency compatibility (e.g., `three.quarks` requiring `three >= 0.182`).
4. **Isolated `.research/` Sandbox Gate**
   - Always shallow-clone first into `.research/vendor/<repo>` (`git clone --depth 1`) — `.research/` MUST remain in `.gitignore`.
   - Build and verify a standalone prototype and automated test before copying or bundling self-hosted artifacts into `vendor/` or `src/`.

## Executable Verification Script

Run the automated GitHub API vetter before adopting any candidate repository:

```powershell
python .agents/skills/github-radar/scripts/verify_github_repo.py owner/repo [owner2/repo2 ...]
```

### Options
- `--max-stale-days 180` — maximum allowed days since last push (default `180`).
- `--offline-check-local .research/vendor` — verify already-cloned local repos if offline.
- Exit code `0` = all candidates passed; exit code `1` = one or more repos rejected (archived, stale, or incompatible license).
