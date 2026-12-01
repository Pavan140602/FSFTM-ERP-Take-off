"""Hand an export (CSV / XLSX) to desktop Excel.

A web page cannot start Excel, but Windows can: the ``ms-excel:ofe|u|<url>``
link Office installs makes Excel download ``<url>`` and open it for editing.
Excel fetches that URL itself, without the user's login, so the file is kept
here for a few minutes under a long random token and served to whoever has
the link. Saving from Excel then asks where to save, as for any web file.
"""

from __future__ import annotations

import re
import secrets
import shutil
import time
from pathlib import Path

#: How long a handed-off file stays downloadable.
TTL_SECONDS = 10 * 60
#: Largest export accepted.
MAX_BYTES = 25 * 1024 * 1024
ALLOWED_EXT = {".csv": "text/csv; charset=utf-8", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}
_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{32,64}$")
_UNSAFE = re.compile(r"[^\w\-. ()]+")


def handoff_dir() -> Path:
    from app.modules.takeoff.service import _takeoff_documents_dir

    d = _takeoff_documents_dir() / "excel-handoff"
    d.mkdir(parents=True, exist_ok=True)
    return d


def safe_name(name: str) -> str | None:
    """A plain file name with an allowed extension, or None."""
    base = _UNSAFE.sub("", Path(name or "").name).strip(" .")[:120]
    if not base or Path(base).suffix.lower() not in ALLOWED_EXT:
        return None
    return base


def media_type(name: str) -> str:
    return ALLOWED_EXT.get(Path(name).suffix.lower(), "application/octet-stream")


def purge(root: Path | None = None, now: float | None = None) -> None:
    """Drop handed-off files older than the TTL."""
    root = root or handoff_dir()
    now = time.time() if now is None else now
    for entry in root.iterdir():
        try:
            if entry.is_dir() and now - entry.stat().st_mtime > TTL_SECONDS:
                shutil.rmtree(entry, ignore_errors=True)
        except OSError:
            continue


def save(content: bytes, name: str, root: Path | None = None) -> str:
    """Keep ``content`` as ``name`` and return its token."""
    root = root or handoff_dir()
    purge(root)
    token = secrets.token_urlsafe(32)
    folder = root / token
    folder.mkdir(parents=True)
    (folder / name).write_bytes(content)
    return token


def path_for(token: str, name: str, root: Path | None = None, now: float | None = None) -> Path | None:
    """The handed-off file for ``token`` / ``name`` while it is still valid."""
    if not _TOKEN_RE.match(token or ""):
        return None
    clean = safe_name(name)
    if clean is None or clean != name:
        return None
    root = root or handoff_dir()
    folder = root / token
    path = folder / clean
    try:
        if not path.is_file():
            return None
        now = time.time() if now is None else now
        if now - folder.stat().st_mtime > TTL_SECONDS:
            shutil.rmtree(folder, ignore_errors=True)
            return None
    except OSError:
        return None
    return path
