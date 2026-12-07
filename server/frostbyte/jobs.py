"""The download queue and its progress.

Downloads run in the order of the list, one at a time or as many at once as
"Downloads at once" in Settings says, on background threads, so the phone that
started them can be closed. The person can pause all of them or one, cancel all
of them or one, and move a waiting one up or down the list. The list is saved to the
data folder whenever a download starts, finishes or fails, so it is still there
after FrostByte restarts.

When a site asks FrostByte to slow down, or cannot be reached, the queue pauses
and tries the same download again by itself after a wait (RETRY_WAITS). It
keeps its place, so nothing behind it starts while the queue is paused. With
"Pause between downloads" on in Settings, starts are spaced out by that many
seconds, and the next waits that long after one finishes, so a long list does
not look like a flood of requests. It is off at first.

The web screens follow along through ``version``: it goes up on every change,
and the live-progress feed in app.py sends a fresh snapshot when it does.
"""

from __future__ import annotations

import itertools
import shutil
import sqlite3
import tempfile
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from pathlib import Path

from . import browsers, errors, finish, library, media, plan as plans, space, store, tools, ytdlp

# The least a download is held to under a speed limit, in bytes a second, so a long list does not crawl.
MIN_SPEED = 50_000

# Finished and failed downloads beyond this many are forgotten, oldest first.
KEEP_FINISHED = 200

# A video split into chapters downloads here first, inside the save location, so
# the finished files are a quick move away. It is deleted once the split is done.
WORK_FOLDER = ".frostbyte-work"

ACTIVE = ("downloading", "finishing")

# How long to wait, in seconds, before each automatic try again. After the last
# one the download fails and waits for the Try again button.
RETRY_WAITS: dict[str, tuple[float, ...]] = {
    "slow": (2 * 60, 10 * 60, 30 * 60),  # the site said "too many requests"
    "offline": (30, 2 * 60, 10 * 60),  # the site could not be reached
    # The drive filled up during a download. It waits for room before each try (see _next).
    "space": (space.CHECK_EVERY,) * 5,
}

# How often a held queue looks again whether the helper tools are back.
HELD_WAIT = 1.0


@dataclass
class Job:
    id: str
    title: str
    what: str  # "Video · 1080p · MP4"
    url: str
    target: str  # save folder / folders / name, without extension
    save_root: str
    plan: dict  # the checked plan, without its items, for running and retrying
    state: str = "waiting"  # waiting, downloading, finishing, done, failed
    percent: float = 0.0
    speed: float | None = None
    eta: float | None = None
    step: str | None = None
    # While the sound is converted: how far along (0 to 100) and about how many seconds are left.
    step_percent: float | None = None
    step_eta: float | None = None
    file: str | None = None
    problem: dict | None = None
    added: float = field(default_factory=time.time)
    tags: dict | None = None  # written into the file once it is saved
    # For a video split into chapters: start, end, target and tags of each file.
    chapters: list[dict] = field(default_factory=list)
    # For part of a video: its start and end in seconds (no end: to the end).
    part: list | None = None
    files: int = 0  # how many files were saved
    # Paused after a problem that a wait may fix: when it tries again, and how
    # many automatic tries it has had.
    retry_at: float | None = None
    retries: int = 0
    # The person chose Replace for the file that is already there.
    replace: bool = False
    # Paused by the person: it keeps its place and does not start until resumed.
    held: bool = False
    # yt-dlp has started on it, so a file with its name is its own: when it goes
    # on after a pause, yt-dlp carries on from what it has instead of it being in the way.
    started: bool = False
    # Its size in bytes: about, from Ready to go, until yt-dlp says the real one.
    estimate: float | None = None
    size: float | None = None
    # When yt-dlp first started on it (time.time()), so that once it is cancelled,
    # what it left beside its file can go without touching anything older.
    began: float | None = None
    # The downloads started together (a playlist, or a watch's new videos) share
    # a batch, which the Downloads list shows as one card under its title.
    batch: str = ""
    batch_title: str = ""

    def public(self) -> dict:
        """What the web screens see."""
        converting = self.state == "finishing" and self.step == "ExtractAudio"
        return {
            "id": self.id,
            "title": self.title,
            "what": self.what,
            "state": self.state,
            "percent": round(self.percent, 1),
            "speed": self.speed,
            "eta": self.eta,
            "step": self.step,
            # Only while the sound is being converted: other steps do not say how far along they are.
            "step_percent": round(self.step_percent, 1) if converting and self.step_percent is not None else None,
            "step_eta": round(self.step_eta) if converting and self.step_eta is not None else None,
            "file": self.file,
            "files": self.files,
            "problem": self.problem,
            "retry_at": self.retry_at,
            "retries": self.retries,
            "held": self.held,
            # Bytes, or None when neither Ready to go nor yt-dlp knew; `exact` once yt-dlp said.
            "size": round(self.size or self.estimate) if (self.size or self.estimate) else None,
            "size_exact": bool(self.size),
            # Downloads added before batches each stand alone.
            "batch": self.batch or self.id,
            "batch_title": self.batch_title,
        }

    def saved(self) -> dict:
        """What is written to the data folder."""
        keep = {k: v for k, v in self.__dict__.items() if k not in ("speed", "eta", "step", "step_percent", "step_eta")}
        return keep


Runner = Callable[[list[str]], ytdlp.Download]


def remove_leftovers(job: Job) -> None:
    """Delete what a cancelled download left beside its file: yt-dlp's half-finished
    pieces (".part"), and the cover picture and subtitles it fetched to put inside.

    Only files with its name written since it began, so a file that was there
    before, such as one it was to replace, stays. A video split into chapters
    downloads to its own work folder instead, which goes as a whole.
    """
    if job.began is None or job.chapters:
        return
    target = Path(job.target)
    prefix = target.name + "."
    try:
        found = [path for path in target.parent.iterdir() if path.name.startswith(prefix)]
    except OSError:
        return
    for path in found:
        try:
            # Two seconds' slack: some drives keep times only to the nearest two seconds.
            if path.is_file() and path.stat().st_mtime >= job.began - 2:
                path.unlink()
        except OSError:
            pass  # in use or already gone: it is only tidying


def _bytes_on_disk(files: list[Path]) -> float | None:
    """The saved files' size together, or None when one cannot be read."""
    try:
        return float(sum(file.stat().st_size for file in files))
    except OSError:
        return None


class Queue:
    def __init__(self, runner: Runner = ytdlp.Download, autostart: bool = True) -> None:
        self._runner = runner
        self._jobs: list[Job] = []
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        # The downloads running now, by job id, so they can be stopped.
        self._running: dict[str, ytdlp.Download] = {}
        # How many run at once ("Downloads at once" in Settings), and "Pause all".
        self.at_once: Callable[[], int] = lambda: 1
        # The most all downloads together may use, in MB/s, or 0 for no limit.
        self.speed_limit: Callable[[], float] = lambda: 0
        # Seconds to rest between downloads ("Pause between downloads"), or 0 for none.
        self.pause: Callable[[], float] = lambda: 0
        self.paused = False
        self._counter = itertools.count(1)
        self._clock: Callable[[], float] = time.time
        self._rest_until = 0.0  # the rest between downloads, when there is one
        # FrostByte finishes one download at a time (see _finishing_turn).
        self._finishing = threading.Lock()
        # While this says so, no download starts: a helper tool is being replaced.
        self.held: Callable[[], bool] = lambda: False
        # Called once the list has nothing left to do, with what finished since
        # last time (title, state, problem), for one notification about them all.
        self.on_settled: Callable[[list[dict]], None] | None = None
        self._settled: list[dict] = []
        # How much room the save folder's drive has (see space.py). Below space.LOW the
        # queue waits for room, and says so once through this, with the drive's name.
        self.free_space: Callable[[Path], int | None] = space.free_bytes
        self.on_no_room: Callable[[str], None] | None = None
        self._waiting_for_room = False
        self.version = 0
        self._load()
        self._thread: threading.Thread | None = None
        if autostart:
            self.start()

    # --- the list -----------------------------------------------------------

    def _load(self) -> None:
        for saved in store.load_downloads():
            try:
                job = Job(**saved)
            except TypeError:
                continue  # written by a different version of FrostByte
            job.held = False  # pausing lasts until FrostByte stops
            if job.state not in ("done", "failed"):
                # It was waiting or running when FrostByte stopped.
                job.state = "failed"
                job.problem = errors.CLOSED_DURING_DOWNLOAD.as_dict()
                job.retry_at = None
            self._jobs.append(job)

    def _save(self) -> None:
        store.save_downloads([job.saved() for job in self._jobs])

    def _changed(self, save: bool = False) -> None:
        """Call with the lock held."""
        self.version = next(self._counter)
        if save:
            self._save()

    def snapshot(self) -> list[dict]:
        with self._lock:
            return [job.public() for job in self._jobs]

    def _find(self, job_id: str) -> Job | None:
        return next((job for job in self._jobs if job.id == job_id), None)

    # --- changes ------------------------------------------------------------

    def add(self, plan: plans.DownloadPlan, items: list[plans.Checked], title: str | None = None) -> list[dict]:
        """Queue the items as one batch, shown under ``title`` (else the plan's)."""
        settings = plan.model_dump(exclude={"items", "title"})
        what = plans.describe(plan)
        batch = uuid.uuid4().hex[:12]
        batch_title = (title or plan.title or "").strip()
        new = [
            Job(
                id=uuid.uuid4().hex[:12],
                title=item.title,
                what=f"{what} · {plans.part_words(item.part)}" if item.part else what,
                url=item.url,
                target=str(item.target),
                save_root=str(item.save_root),
                plan=settings,
                tags=item.tags,
                part=list(item.part) if item.part else None,
                replace=item.replace,
                estimate=item.size,
                chapters=[
                    {"start": c.start, "end": c.end, "target": str(c.target), "tags": c.tags, "replace": c.replace}
                    for c in item.chapters
                ],
                batch=batch,
                batch_title=batch_title,
            )
            for item in items
        ]
        with self._wake:
            self._jobs.extend(new)
            self._forget_old()
            self._changed(save=True)
            self._wake.notify()
        return [job.public() for job in new]

    def retry(self, job_id: str) -> bool:
        """Try a failed download again, or a paused one now instead of after its wait."""
        with self._wake:
            job = self._find(job_id)
            if job is None:
                return False
            if job.state == "waiting" and job.retry_at is not None:
                # Paused: it keeps its place and starts as soon as nothing else is running.
                job.retry_at = None
                self._changed(save=True)
                self._wake.notify()
                return True
            if job.state != "failed":
                return False
            job.state, job.percent, job.problem, job.step, job.file = "waiting", 0.0, None, None, None
            job.files, job.retries, job.retry_at = 0, 0, None
            # Move it to the end, so it waits its turn behind anything already queued.
            self._jobs.remove(job)
            self._jobs.append(job)
            self._changed(save=True)
            self._wake.notify()
            return True

    def saved_file(self, job_id: str) -> str | None:
        """The first file a finished download saved, or None when it has not saved one."""
        with self._lock:
            job = self._find(job_id)
            return job.file if job is not None and job.state == "done" else None

    def remove(self, job_id: str) -> bool:
        """Take a download off the list. A running one is stopped first."""
        with self._wake:
            job = self._find(job_id)
            if job is None:
                return False
            running = self._running.get(job.id)
            if running is not None:
                running.cancel()  # it cleans up after itself once yt-dlp has stopped
            else:
                remove_leftovers(job)
            self._jobs.remove(job)
            self._changed(save=True)
            return True

    def hold(self, job_id: str, held: bool) -> bool:
        """Pause one download, or let it go on. A running one stops and waits, keeping what it has.

        One that is finishing (being cut or tagged) is all but done, so it is left to finish.
        """
        with self._wake:
            job = self._find(job_id)
            if job is None or job.state not in ("waiting", "downloading"):
                return False
            job.held = held
            running = self._running.get(job.id)
            if held and running is not None:
                running.cancel()
            self._changed(save=True)
            self._wake.notify_all()
            return True

    def pause_all(self, paused: bool) -> None:
        """"Pause all": nothing new starts, and running downloads stop and wait, keeping what they have."""
        with self._wake:
            self.paused = paused
            if paused:
                for running in self._running.values():
                    running.cancel()
            self._changed()
            self._wake.notify_all()

    def cancel_all(self) -> int:
        """"Cancel all": take every download that has not finished off the list, stopping
        the running ones, as Cancel does for one. Saved and failed ones stay. Pause all
        ends too, so the next download added starts. Returns how many were cancelled."""
        with self._wake:
            going = [job for job in self._jobs if job.state not in ("done", "failed")]
            for job in going:
                running = self._running.get(job.id)
                if running is not None:
                    running.cancel()  # it cleans up after itself once yt-dlp has stopped
                else:
                    remove_leftovers(job)
                self._jobs.remove(job)
            self.paused = False
            self._changed(save=bool(going))
            self._wake.notify_all()
            return len(going)

    def move(self, job_id: str, where: str) -> bool:
        """Move a waiting download "up", "down", to the "top" (next) or the "bottom" of those waiting."""
        with self._wake:
            job = self._find(job_id)
            if job is None or job.state != "waiting":
                return False
            waiting = [j for j in self._jobs if j.state == "waiting"]
            at = waiting.index(job)
            to = {"up": at - 1, "down": at + 1, "top": 0, "bottom": len(waiting) - 1}.get(where)
            if to is None:
                return False
            to = max(0, min(to, len(waiting) - 1))
            if to != at:
                other = waiting[to]
                self._jobs.remove(job)
                place = self._jobs.index(other)
                self._jobs.insert(place if to < at else place + 1, job)
                self._changed(save=True)
                self._wake.notify_all()
            return True

    def wake(self) -> None:
        """Look again at what can start, such as after "Downloads at once" changed."""
        with self._wake:
            self._wake.notify_all()

    def clear_finished(self) -> int:
        """Take every finished download off the list. Failed ones stay, so they can be tried again."""
        with self._wake:
            done = [job for job in self._jobs if job.state == "done"]
            for job in done:
                self._jobs.remove(job)
            if done:
                self._changed(save=True)
            return len(done)

    def history_count(self) -> int:
        with self._lock:
            return sum(1 for job in self._jobs if job.state in ("done", "failed"))

    def clear_history(self) -> int:
        """Take every finished and failed download off the list. Waiting and running ones stay."""
        with self._wake:
            old = [job for job in self._jobs if job.state in ("done", "failed")]
            for job in old:
                self._jobs.remove(job)
            if old:
                self._changed(save=True)
            return len(old)

    def _forget_old(self) -> None:
        finished = [job for job in self._jobs if job.state in ("done", "failed")]
        for job in finished[: max(0, len(finished) - KEEP_FINISHED)]:
            self._jobs.remove(job)

    # --- running ------------------------------------------------------------

    def start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._work, name="frostbyte-downloads", daemon=True)
            self._thread.start()

    def _next(self) -> tuple[Job | None, float | None]:
        """The download to start now, or how long to wait (None: until something changes)."""
        waiting = [job for job in self._jobs if job.state == "waiting" and not job.held]
        if not waiting or self.paused:
            return None, None
        limit = self.at_once()  # 0: no limit, every download goes at once
        if limit > 0 and sum(1 for job in self._jobs if job.state in ACTIVE) >= limit:
            return None, None  # a running one finishing wakes the queue
        if self.held():
            return None, HELD_WAIT
        # A paused download holds up the whole queue: the site that asked for a
        # rest, or the connection that dropped, would stop the others too.
        until = max([self._rest_until, *(job.retry_at for job in waiting if job.retry_at is not None)])
        now = self._clock()
        if now < until:
            return None, until - now
        job = waiting[0]
        root = Path(job.save_root)
        free = self.free_space(root)
        if free is not None and free < space.LOW:
            # Starting would only fill the drive. Wait, and look again in a minute.
            problem = space.waiting_for_room(root)
            job.problem, job.retry_at = problem.as_dict(), now + space.CHECK_EVERY
            self._changed(save=True)
            if not self._waiting_for_room and self.on_no_room is not None:
                threading.Thread(target=self._tell_no_room, args=(space.drive_name(root),), daemon=True).start()
            self._waiting_for_room = True
            return None, space.CHECK_EVERY
        self._waiting_for_room = False
        return job, None

    def _tell_no_room(self, drive: str) -> None:
        try:
            if self.on_no_room is not None:
                self.on_no_room(drive)
        except Exception:  # noqa: BLE001 - telling about it must never stop the queue
            pass

    def _work(self) -> None:
        while True:
            with self._wake:
                job, wait = self._next()
                while job is None:
                    self._wake.wait(wait)
                    job, wait = self._next()
                job.state, job.retry_at = "downloading", None
                # Starts are spaced out too, so several at once do not look like a flood.
                self._rest_until = self._clock() + self.pause()
                self._changed(save=True)
            threading.Thread(target=self._run, args=(job,), name=f"frostbyte-download-{job.id}", daemon=True).start()

    def _run(self, job: Job) -> None:
        try:
            self.run_one(job)
        finally:
            with self._wake:
                self._running.pop(job.id, None)
                self._rest_until = max(self._rest_until, self._clock() + self.pause())
                self._wake.notify_all()

    def run_one(self, job: Job) -> None:
        """Run one download to the end. Public so the tests can run it without the thread."""
        plan = plans.DownloadPlan(**job.plan, items=[])
        root = Path(job.save_root)
        work = root / WORK_FOLDER / job.id
        # A split video downloads whole to the work folder, then is cut into its files.
        target = work / "source" if job.chapters else Path(job.target)
        # A single file's tags go to yt-dlp, which writes them with the other details.
        tags = job.tags if plan.extras.details and not job.chapters else None
        part = (job.part[0], job.part[1]) if job.part else None
        item = plans.Checked(
            url=job.url, title=job.title, target=target, save_root=root, tags=tags, part=part, replace=job.replace
        )
        found = tools.find(tools.YTDLP)
        if found is None:
            self._finish(job, None, errors.NO_YTDLP)
            return
        # The screens asked about files in the way before it was added, but one
        # may have turned up since. Only Replace lets it be overwritten.
        keep = [Path(c["target"]) for c in job.chapters if not c.get("replace")] if job.chapters else []
        if not job.chapters and not job.replace and not job.started:
            keep = [Path(job.target)]
        there = library.in_the_way(keep, library.extension(plan))
        if there is not None:
            self._finish(job, None, replace(errors.ALREADY_THERE, details=str(there)))
            return
        ffmpeg = tools.find(tools.FFMPEG)
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
        except OSError as error:
            problem = errors.from_download([f"ERROR: {error}"])
            self._finish(job, None, problem)
            return

        browser = ytdlp.signin_browser()
        # Where ffmpeg says how far it has got with converting the sound (see ytdlp.Download).
        converting = Path(tempfile.gettempdir()) / f"frostbyte-{job.id}.progress"
        one_step = ffmpeg is not None and finish.applies(plan, split=bool(job.chapters))
        command = ytdlp.download_command(
            found.path,
            ffmpeg.path if ffmpeg else None,
            plan,
            item,
            browser=browser,
            deno=ytdlp.deno_path(),
            one_step=one_step,
            limit_rate=self._speed_share(),
            converting=converting,
        )
        download = self._runner(command)
        download.converting = converting
        with self._lock:
            if self._find(job.id) is None:
                return  # removed before it started
            if job.held or self.paused:
                # Paused while it was getting ready: it waits, as if it never started.
                job.state = "waiting"
                self._changed(save=True)
                return
            self._running[job.id] = download
            job.started = True
            if job.began is None:
                job.began = time.time()

        def report(progress: ytdlp.Progress) -> None:
            with self._lock:
                job.state = "finishing" if progress.phase == "finishing" else "downloading"
                job.percent, job.speed, job.eta, job.step = progress.percent, progress.speed, progress.eta, progress.step
                job.step_percent, job.step_eta = progress.step_percent, progress.step_eta
                if progress.size:
                    job.size = progress.size
                self._changed()

        result = download.run(report)
        with self._lock:
            self._running.pop(job.id, None)
            if self._find(job.id) is None:
                # Removed: what it had downloaded goes too.
                self._changed(save=True)
                shutil.rmtree(work, ignore_errors=True)
                remove_leftovers(job)
                return
            if download.cancelled:
                # Paused: it waits with what it has, and yt-dlp carries on from there.
                job.state, job.speed, job.eta, job.step = "waiting", None, None, None
                self._changed(save=True)
                return
        if result.errors or not result.file:
            problem = errors.from_download(result.errors or result.log[-5:])
            self._finish(job, None, errors.for_signin(problem, browsers.name(browser)))
            shutil.rmtree(work, ignore_errors=True)
            return

        saved = Path(result.file)
        try:
            with self._finishing_turn(job, needed=one_step or bool(job.chapters)):
                if one_step and ffmpeg is not None:
                    self._step(job, "OneStep")
                    finish.finish(ffmpeg.path, saved, plan, result.printed, job.tags if plan.extras.details else None)
                files = self._after_download(job, saved, plan, ffmpeg.path if ffmpeg else None)
        except media.MediaProblem as failure:
            self._finish(job, None, errors.from_media(failure.what, failure.lines))
            return
        finally:
            if job.chapters:
                shutil.rmtree(work, ignore_errors=True)
                try:
                    (root / WORK_FOLDER).rmdir()  # only when nothing else is using it
                except OSError:
                    pass
        try:
            starts = [c["start"] for c in job.chapters] if job.chapters else [None]
            library.record(zip(files, starts), job.url, job.title, job.what)
        except (sqlite3.Error, OSError):
            # The files are saved. A record that could not be written must not say otherwise.
            pass
        self._finish(job, str(files[0]), None, count=len(files), size=_bytes_on_disk(files))

    def _step(self, job: Job, step: str) -> None:
        with self._lock:
            job.state, job.step, job.speed, job.eta = "finishing", step, None, None
            self._changed()

    def _speed_share(self) -> int | None:
        """This download's share of the speed limit, in bytes a second, or None for no limit.

        yt-dlp holds each download to its own rate, set when it starts, so the
        limit is shared out between the downloads that will be running together:
        as many as "Downloads at once" lets run, or every one on the list for 0.
        """
        limit = self.speed_limit()
        if not limit or limit <= 0:
            return None
        with self._lock:
            together = sum(1 for job in self._jobs if job.state in ACTIVE or (job.state == "waiting" and not job.held))
        at_once = self.at_once()
        if at_once > 0:
            together = min(together, at_once)
        return max(MIN_SPEED, int(limit * 1_000_000 / max(1, together)))

    @contextmanager
    def _finishing_turn(self, job: Job, *, needed: bool) -> Iterator[None]:
        """Let one download at a time copy its file to finish it.

        Copying big files side by side makes them take turns on the disk anyway,
        a hard drive above all, so all of them would be ready only at the end.
        One at a time, each is ready as soon as its own turn is done, and the
        whole list takes no longer. Downloading carries on meanwhile.
        """
        if not needed:
            yield
            return
        if not self._finishing.acquire(blocking=False):
            self._step(job, "WaitToFinish")
            self._finishing.acquire()
        try:
            yield
        finally:
            self._finishing.release()

    def _after_download(self, job: Job, saved: Path, plan: plans.DownloadPlan, ffmpeg: Path | None) -> list[Path]:
        """Split into chapters, each with its approved tags. Returns the saved files.

        A single file is already done: yt-dlp wrote its tags with the other details.
        """
        if not job.chapters:
            return [saved]
        if ffmpeg is None:
            raise media.MediaProblem("FrostByte needs ffmpeg to finish this file", ["ERROR: ffmpeg not found"])
        write_tags = plan.extras.details
        parts = [
            media.Part(c["start"], c["end"], Path(c["target"]), c["tags"] if write_tags else None) for c in job.chapters
        ]

        def on_part(number: int) -> None:
            with self._lock:
                job.state, job.step, job.speed, job.eta = "finishing", f"Split {number + 1}/{len(parts)}", None, None
                self._changed()

        return media.split(ffmpeg, saved, parts, on_part)

    def _finish(
        self, job: Job, file: str | None, problem: errors.Problem | None, count: int = 1, size: float | None = None
    ) -> None:
        with self._lock:
            if self._find(job.id) is None:
                return
            job.speed = job.eta = None
            job.step = None
            job.held = False
            waits = RETRY_WAITS.get(problem.wait, ()) if problem is not None and problem.wait else ()
            if problem is None:
                job.state, job.percent, job.file, job.problem = "done", 100.0, file, None
                job.files, job.retries, job.retry_at = count, 0, None
                if size:
                    # What was saved, which can differ from what yt-dlp said it would
                    # download: sound taken out of a video, or a site's wrong size.
                    job.size = size
            elif job.retries < len(waits):
                # Pause and try again by itself. The problem stays on show as the reason.
                job.state, job.percent, job.problem = "waiting", 0.0, problem.as_dict()
                job.retry_at = self._clock() + waits[job.retries]
                job.retries += 1
            else:
                job.state, job.problem, job.retry_at = "failed", problem.as_dict(), None
            self._changed(save=True)
            if job.state in ("done", "failed"):
                self._settled.append(
                    {"title": job.title, "state": job.state, "problem": problem.what if problem else None}
                )
            settled: list[dict] = []
            if self._settled and not any(other.state in ("waiting", *ACTIVE) for other in self._jobs):
                settled, self._settled = self._settled, []
        if settled and self.on_settled is not None:
            try:
                self.on_settled(settled)
            except Exception:  # noqa: BLE001 - telling about it must never stop the queue
                pass

    def shutdown(self) -> None:
        """Stop the running downloads, if any. Called when FrostByte exits."""
        with self._lock:
            for running in self._running.values():
                running.cancel()

    def running(self) -> bool:
        """True while a download is running (yt-dlp or ffmpeg is in use)."""
        with self._lock:
            return any(job.state in ("downloading", "finishing") for job in self._jobs)

    def busy(self) -> bool:
        """True while a download is running or waiting to start."""
        with self._lock:
            return any(job.state in ("waiting", "downloading", "finishing") for job in self._jobs)

    def failed_count(self) -> int:
        with self._lock:
            return sum(1 for job in self._jobs if job.state == "failed")
