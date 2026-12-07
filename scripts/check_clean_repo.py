#!/usr/bin/env python3
"""
Repository hygiene scanner for Stacks & Referee.
Ensures zero hardcoded secrets, local user paths, or sensitive deployment identifiers
appear in tracked or candidate repository files.

Optional extra forbidden terms (comma-separated) can be supplied via:
  REPO_HYGIENE_EXTRA_TERMS="term1,term2,..."
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

BASE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("windows_user_path", re.compile(r"[A-Za-z]:\\Users\\[^\\\s\"']+\\", re.I)),
    ("macos_user_path", re.compile(r"/Users/[A-Za-z0-9._-]+/")),
    ("google_api_key", re.compile(r"AIza[0-9A-Za-z_-]{35}")),
    ("openai_api_key", re.compile(r"sk-[A-Za-z0-9]{24,}")),
    ("github_token", re.compile(r"gh[pousr]_[A-Za-z0-9]{30,}")),
    ("private_key_pem", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("real_gmail_address", re.compile(r"[A-Za-z0-9._%+-]+@gmail\.com", re.I)),
    ("hex64_secret_or_aud", re.compile(r"(?:ACCESS_AUD|GATEWAY_SECRET)\s*[:=]\s*['\"]?[0-9a-f]{64}['\"]?", re.I)),
]

ALLOWED_SYNTHETIC_VALUES = {
    "attacker@gmail.com",
    "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
}

SKIP_DIRS = {
    ".git",
    "node_modules",
    ".venv",
    "dist",
    "data",
    "bin",
    "__pycache__",
    ".wrangler",
    "public",
}
SKIP_FILES = {".env.public", "wrangler.jsonc", "tunnel-config.yml"}
SKIP_EXTS = {".db", ".sqlite", ".png", ".jpg", ".woff2", ".exe", ".lock", ".pyc", ".pdf"}


def build_patterns() -> list[tuple[str, re.Pattern[str]]]:
    patterns = list(BASE_PATTERNS)
    extra = os.environ.get("REPO_HYGIENE_EXTRA_TERMS", "").strip()
    if extra:
        for idx, term in enumerate(t.strip() for t in extra.split(",") if t.strip()):
            patterns.append((f"extra_term_{idx + 1}", re.compile(re.escape(term), re.I)))
    return patterns


def candidate_files() -> list[Path]:
    if (ROOT / ".git").exists():
        out = subprocess.check_output(
            ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
            cwd=ROOT,
            text=True,
        )
        return [ROOT / line.strip() for line in out.splitlines() if line.strip()]
    files: list[Path] = []
    for p in ROOT.rglob("*"):
        if not p.is_file():
            continue
        if any(part in SKIP_DIRS for part in p.parts):
            continue
        if p.name in SKIP_FILES or p.suffix.lower() in SKIP_EXTS:
            continue
        files.append(p)
    return files


def main() -> int:
    patterns = build_patterns()
    hits: list[str] = []
    files = candidate_files()
    for p in files:
        if p.name in SKIP_FILES or p.suffix.lower() in SKIP_EXTS or not p.exists():
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="ignore")
        except Exception:
            continue
        rel = p.relative_to(ROOT).as_posix()
        for lineno, line in enumerate(text.splitlines(), 1):
            for label, pat in patterns:
                m = pat.search(line)
                if m and m.group(0).lower() not in ALLOWED_SYNTHETIC_VALUES:
                    if any(syn in line.lower() for syn in ALLOWED_SYNTHETIC_VALUES) and label in {"real_gmail_address", "hex64_secret_or_aud"}:
                        continue
                    hits.append(f"{rel}:{lineno} [{label}] {line.strip()[:120]}")
    if hits:
        print(f"FAIL: Found {len(hits)} hygiene violations:")
        for h in hits:
            print("  ", h)
        return 1
    print(f"PASS: Scanned {len(files)} repository files — 0 secrets or personal details found!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
