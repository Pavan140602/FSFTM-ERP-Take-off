"""Open in Excel: exports kept briefly under a random token for desktop Excel."""

from __future__ import annotations

import os
import time

from app.modules.takeoff import excel_handoff as X


def test_only_plain_csv_and_xlsx_names_are_accepted() -> None:
    assert X.safe_name("takeoff-markups-2026-12-01.csv") == "takeoff-markups-2026-12-01.csv"
    assert X.safe_name("Report (1).xlsx") == "Report (1).xlsx"
    assert X.safe_name("../../etc/passwd.csv") == "passwd.csv"
    assert X.safe_name("drawing.pdf") is None
    assert X.safe_name("") is None


def test_saved_file_is_served_by_its_token_until_it_expires(tmp_path) -> None:
    token = X.save(b"a,b\n1,2\n", "list.csv", root=tmp_path)
    path = X.path_for(token, "list.csv", root=tmp_path)
    assert path is not None and path.read_bytes() == b"a,b\n1,2\n"
    # Wrong name, bad token or a path trick: nothing.
    assert X.path_for(token, "other.csv", root=tmp_path) is None
    assert X.path_for("short", "list.csv", root=tmp_path) is None
    assert X.path_for(token, "../list.csv", root=tmp_path) is None
    # After the time limit the link is gone.
    later = time.time() + X.TTL_SECONDS + 5
    assert X.path_for(token, "list.csv", root=tmp_path, now=later) is None


def test_old_files_are_purged_when_a_new_one_is_saved(tmp_path) -> None:
    old = X.save(b"x", "old.csv", root=tmp_path)
    stale = time.time() - X.TTL_SECONDS - 60
    os.utime(tmp_path / old, (stale, stale))
    X.save(b"y", "new.csv", root=tmp_path)
    assert not (tmp_path / old).exists()


def test_media_types() -> None:
    assert X.media_type("a.csv").startswith("text/csv")
    assert X.media_type("a.xlsx").endswith("spreadsheetml.sheet")
