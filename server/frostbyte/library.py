"""What FrostByte has saved, and what is already in the way.

Every file a download saves is written down in saved.db in the data folder:
where it went, the link it came from, which chapter, and when. SQLite keeps an
index, so years of downloads stay quick to search.

Before a download starts, the screens ask which of its files are already there
(a file with the same name in the same folder), and which links were saved
before, perhaps somewhere else or since deleted. FrostByte never skips or
replaces anything by itself: the person chooses Replace, Keep both or Skip for
each one, and the plan they send says so.
"""

from __future__ import annotations

import sqlite3
import time
from collections.abc import Iterable, Sequence
from contextlib import closing
from pathlib import Path

from . import paths
from .plan import Checked, DownloadPlan, name_problem

# yt-dlp and FrostByte's own half-finished files: not in the way.
_UNFINISHED = (".part", ".ytdl", ".temp", ".tmp")

# How many earlier saves of one link are reported, newest first.
EARLIER_SHOWN = 3


def db_path() -> Path:
    return paths.data_dir() / "saved.db"


def _connect() -> sqlite3.Connection:
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.execute(
        "CREATE TABLE IF NOT EXISTS saved ("
        " path TEXT PRIMARY KEY COLLATE NOCASE,"  # Windows names ignore case
        " source TEXT NOT NULL,"  # the link it was saved from
        " chapter REAL,"  # the chapter's start, for a video split into chapters
        " title TEXT NOT NULL,"
        " what TEXT NOT NULL,"  # "Audio · MP3"
        " saved_at REAL NOT NULL)"
    )
    connection.execute("CREATE INDEX IF NOT EXISTS saved_source ON saved (source, chapter)")
    return connection


def _chapter(start: float | None) -> float | None:
    return None if start is None else round(start, 1)


def record(files: Iterable[tuple[Path, float | None]], source: str, title: str, what: str) -> None:
    """Write down saved files: each with its chapter's start, or None for a whole video."""
    now = time.time()
    rows = [(str(path), source, _chapter(start), title, what, now) for path, start in files]
    with closing(_connect()) as connection, connection:
        connection.executemany(
            "INSERT INTO saved (path, source, chapter, title, what, saved_at) VALUES (?, ?, ?, ?, ?, ?)"
            " ON CONFLICT(path) DO UPDATE SET source = excluded.source, chapter = excluded.chapter,"
            " title = excluded.title, what = excluded.what, saved_at = excluded.saved_at",
            rows,
        )


def count() -> int:
    if not db_path().exists():
        return 0
    with closing(_connect()) as connection:
        return connection.execute("SELECT COUNT(*) FROM saved").fetchone()[0]


def extension(plan: DownloadPlan) -> str | None:
    """The saved file's extension, when the plan decides it. None for an exact sound format, kept as it comes."""
    if plan.kind == "video":
        return plan.container  # an exact video format is remuxed into it too
    return None if plan.exact else plan.sound


class Folders:
    """What is in each folder, read once per check however many files are asked about."""

    def __init__(self) -> None:
        self._names: dict[Path, dict[str, str]] = {}

    def _listing(self, folder: Path) -> dict[str, str]:
        if folder not in self._names:
            names: dict[str, str] = {}
            try:
                for entry in folder.iterdir():
                    names[entry.name.casefold()] = entry.name
            except OSError:
                pass  # not made yet: nothing is in the way
            self._names[folder] = names
        return self._names[folder]

    def find(self, target: Path, ext: str | None) -> Path | None:
        """The file already at target (no extension yet), or None. Any extension when ext is None."""
        listing = self._listing(target.parent)
        if ext is not None:
            name = listing.get(f"{target.name}.{ext}".casefold())
            return target.parent / name if name else None
        stem = target.name.casefold()
        for folded, name in listing.items():
            if folded.startswith(stem + ".") and "." not in folded[len(stem) + 1 :]:
                if not folded.endswith(_UNFINISHED) and not name.startswith("."):
                    return target.parent / name
        return None

    def free_name(self, target: Path, ext: str | None, taken: set[str]) -> str | None:
        """ "Name (2)", "Name (3)"... the first one nothing has and no other file of the plan takes."""
        for number in range(2, 1000):
            name = f"{target.name} ({number})"
            if name_problem(name):
                return None  # too long to number
            candidate = target.with_name(name)
            if str(candidate).casefold() not in taken and self.find(candidate, ext) is None:
                return name
        return None


def _earlier(connection: sqlite3.Connection, source: str, start: float | None) -> list[dict]:
    """Earlier saves of this link (and chapter) whose file is still there, newest first.

    A file that was deleted or moved is left out: there is nothing to warn about,
    so the link downloads as if it were new. The record keeps it for Saved files.
    """
    if start is None:
        query = "SELECT path, saved_at FROM saved WHERE source = ? AND chapter IS NULL ORDER BY saved_at DESC"
        rows = connection.execute(query, (source,)).fetchall()
    else:
        query = "SELECT path, saved_at FROM saved WHERE source = ? AND chapter = ? ORDER BY saved_at DESC"
        rows = connection.execute(query, (source, _chapter(start))).fetchall()
    there = [{"file": path, "saved_at": saved_at} for path, saved_at in rows if Path(path).is_file()]
    return there[:EARLIER_SHOWN]


def check(plan: DownloadPlan, items: Sequence[Checked]) -> list[dict]:
    """The files of a checked plan that are already there, or whose link was saved before.

    Each answer names its item and chapter by their place in the plan, so the
    screens can apply the person's choice to it.
    """
    ext = extension(plan)
    folders = Folders()
    targets: list[tuple[int, int | None, str, Path, str, float | None]] = []
    for i, item in enumerate(items):
        if item.chapters:
            for j, chapter in enumerate(item.chapters):
                title = (chapter.tags or {}).get("title") or chapter.target.name
                targets.append((i, j, title, chapter.target, item.url, chapter.start))
        else:
            targets.append((i, None, item.title, item.target, item.url, None))
    taken = {str(target).casefold() for *_, target, _, _ in targets}

    answers: list[dict] = []
    known = db_path().exists()
    with closing(_connect()) if known else _Nothing() as connection:
        for i, j, title, target, source, start in targets:
            there = folders.find(target, ext)
            earlier = _earlier(connection, source, start) if connection else []
            if there is None and not earlier:
                continue
            root = items[i].save_root
            shown = there if there is not None else target.with_name(target.name + (f".{ext}" if ext else ""))
            answers.append(
                {
                    "item": i,
                    "chapter": j,
                    "title": title,
                    # Inside the save location, as the screens show names.
                    "file": shown.relative_to(root).as_posix() if shown.is_relative_to(root) else str(shown),
                    "there": there is not None,
                    "free_name": folders.free_name(target, ext, taken) if there is not None else None,
                    "earlier": earlier,
                }
            )
    return answers


class _Nothing:
    """Stands in for a connection before anything was ever saved, so no empty file is made just to look."""

    def __enter__(self) -> None:
        return None

    def __exit__(self, *exc: object) -> None:
        return None


def in_the_way(targets: Sequence[Path], ext: str | None) -> Path | None:
    """The first of these files that is already there. Checked again just before a download runs."""
    folders = Folders()
    for target in targets:
        found = folders.find(target, ext)
        if found is not None:
            return found
    return None


# --- The Saved files page ---------------------------------------------------

# How many saved files one page of the list holds.
PAGE = 50


def _like(text: str) -> str:
    """Text for LIKE, with its own % and _ taken literally."""
    return "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def _format(path: str) -> str:
    """"MP3" from "C:\\Music\\Song.mp3": the saved file's own extension."""
    return Path(path).suffix.lstrip(".").upper()


def saved(search: str = "", kind: str | None = None, fmt: str | None = None, offset: int = 0, limit: int = PAGE) -> dict:
    """Saved files, newest first, for the Saved files page.

    search matches the link's title or the file's path. kind is "video" or
    "audio". fmt is a file extension such as "MP3". Also says how many there
    are in all, and which formats and kinds there are to filter by.
    """
    empty = {"total": 0, "matching": 0, "files": [], "formats": [], "kinds": []}
    if not db_path().exists():
        return empty
    where: list[str] = []
    args: list[object] = []
    if search.strip():
        where.append("(title LIKE ? ESCAPE '\\' OR path LIKE ? ESCAPE '\\')")
        args += [_like(search.strip())] * 2
    if kind in ("video", "audio"):
        where.append("what LIKE ?")
        args.append("Video%" if kind == "video" else "Audio%")
    if fmt:
        where.append("path LIKE ? ESCAPE '\\'")
        args.append("%" + _like("." + fmt.lower())[1:-1])
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    with closing(_connect()) as connection:
        everything = connection.execute("SELECT path, what FROM saved").fetchall()
        matching = connection.execute(f"SELECT COUNT(*) FROM saved{clause}", args).fetchone()[0]  # noqa: S608
        rows = connection.execute(
            f"SELECT rowid, path, source, chapter, title, what, saved_at FROM saved{clause}"  # noqa: S608
            " ORDER BY saved_at DESC, path LIMIT ? OFFSET ?",
            [*args, max(1, min(limit, 200)), max(0, offset)],
        ).fetchall()
    formats = sorted({_format(path) for path, _ in everything} - {""})
    kinds = sorted({what.split(" ")[0].lower() for _, what in everything} & {"video", "audio"})
    files = [
        {
            "id": rowid,
            "path": path,
            "name": Path(path).name,
            "folder": str(Path(path).parent),
            "source": source,
            "chapter": chapter,
            "title": title,
            "what": what,
            "format": _format(path),
            "saved_at": saved_at,
            "there": Path(path).is_file(),
        }
        for rowid, path, source, chapter, title, what, saved_at in rows
    ]
    return {"total": len(everything), "matching": matching, "files": files, "formats": formats, "kinds": kinds}


def is_recorded(path: str) -> bool:
    """Whether FrostByte saved a file at this path, so the page may ask to show it."""
    if not db_path().exists():
        return False
    with closing(_connect()) as connection:
        return connection.execute("SELECT 1 FROM saved WHERE path = ?", (path,)).fetchone() is not None


def path_of(file_id: int) -> str | None:
    """The path of the saved file with this id (its row in the record), for opening it from a link."""
    if not db_path().exists():
        return None
    with closing(_connect()) as connection:
        row = connection.execute("SELECT path FROM saved WHERE rowid = ?", (file_id,)).fetchone()
    return row[0] if row else None


def forget() -> None:
    """Forget every saved file. The files themselves stay where they are."""
    try:
        db_path().unlink(missing_ok=True)
    except OSError:
        # Open elsewhere for a moment: empty it instead.
        with closing(_connect()) as connection, connection:
            connection.execute("DELETE FROM saved")
