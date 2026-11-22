# GREY ZONE 2026 — User-Space Portable Toolchain & Fast HuggingFace/PyPI Environment
# Sources portable Node.js v22, FFmpeg 9.1, and uv from .research\bin without UAC/admin.
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BinDir = Join-Path $RepoRoot ".research\bin"
if (Test-Path $BinDir) {
    $env:PATH = "$BinDir;$env:PATH"
}

$env:HF_HUB_DISABLE_XET = "1"
$env:HF_HUB_ENABLE_HF_TRANSFER = "1"
$env:HF_HUB_DOWNLOAD_TIMEOUT = "180"
$env:HF_HUB_DISABLE_SYMLINKS_WARNING = "1"
$env:PYTHONUTF8 = "1"

Write-Host "[env] PATH prepended: $BinDir"
Write-Host "[env] HF_HUB_ENABLE_HF_TRANSFER=$env:HF_HUB_ENABLE_HF_TRANSFER | HF_HUB_DOWNLOAD_TIMEOUT=$env:HF_HUB_DOWNLOAD_TIMEOUT"
