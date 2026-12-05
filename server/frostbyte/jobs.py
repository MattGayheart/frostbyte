"""The download queue and its progress.

Downloads run one at a time, in the order they were added, on a background
thread, so the phone that started them can be closed. The list is saved to the
data folder whenever a download starts, finishes or fails, so it is still there
after FrostByte restarts.

The web screens follow along through ``version``: it goes up on every change,
and the live-progress feed in app.py sends a fresh snapshot when it does.
"""

from __future__ import annotations

import itertools
import shutil
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from . import errors, media, plan as plans, store, tools, ytdlp

# Finished and failed downloads beyond this many are forgotten, oldest first.
KEEP_FINISHED = 200

# A video split into chapters downloads here first, inside the save location, so
# the finished files are a quick move away. It is deleted once the split is done.
WORK_FOLDER = ".frostbyte-work"

ACTIVE = ("downloading", "finishing")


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
    file: str | None = None
    problem: dict | None = None
    added: float = field(default_factory=time.time)
    tags: dict | None = None  # written into the file once it is saved
    # For a video split into chapters: start, end, target and tags of each file.
    chapters: list[dict] = field(default_factory=list)
    files: int = 0  # how many files were saved

    def public(self) -> dict:
        """What the web screens see."""
        return {
            "id": self.id,
            "title": self.title,
            "what": self.what,
            "state": self.state,
            "percent": round(self.percent, 1),
            "speed": self.speed,
            "eta": self.eta,
            "step": self.step,
            "file": self.file,
            "files": self.files,
            "problem": self.problem,
        }

    def saved(self) -> dict:
        """What is written to the data folder."""
        keep = {k: v for k, v in self.__dict__.items() if k not in ("speed", "eta", "step")}
        return keep


Runner = Callable[[list[str]], ytdlp.Download]


class Queue:
    def __init__(self, runner: Runner = ytdlp.Download, autostart: bool = True) -> None:
        self._runner = runner
        self._jobs: list[Job] = []
        self._lock = threading.Lock()
        self._wake = threading.Condition(self._lock)
        self._current: ytdlp.Download | None = None
        self._current_id: str | None = None
        self._counter = itertools.count(1)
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
            if job.state not in ("done", "failed"):
                # It was waiting or running when FrostByte stopped.
                job.state = "failed"
                job.problem = errors.CLOSED_DURING_DOWNLOAD.as_dict()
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

    def add(self, plan: plans.DownloadPlan, items: list[plans.Checked]) -> list[dict]:
        settings = plan.model_dump(exclude={"items"})
        what = plans.describe(plan)
        new = [
            Job(
                id=uuid.uuid4().hex[:12],
                title=item.title,
                what=what,
                url=item.url,
                target=str(item.target),
                save_root=str(item.save_root),
                plan=settings,
                tags=item.tags,
                chapters=[
                    {"start": c.start, "end": c.end, "target": str(c.target), "tags": c.tags} for c in item.chapters
                ],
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
        with self._wake:
            job = self._find(job_id)
            if job is None or job.state != "failed":
                return False
            job.state, job.percent, job.problem, job.step, job.file = "waiting", 0.0, None, None, None
            job.files = 0
            # Move it to the end, so it waits its turn behind anything already queued.
            self._jobs.remove(job)
            self._jobs.append(job)
            self._changed(save=True)
            self._wake.notify()
            return True

    def remove(self, job_id: str) -> bool:
        """Take a download off the list. A running one is stopped first."""
        with self._wake:
            job = self._find(job_id)
            if job is None:
                return False
            if job.id == self._current_id and self._current is not None:
                self._current.cancel()
            self._jobs.remove(job)
            self._changed(save=True)
            return True

    def _forget_old(self) -> None:
        finished = [job for job in self._jobs if job.state in ("done", "failed")]
        for job in finished[: max(0, len(finished) - KEEP_FINISHED)]:
            self._jobs.remove(job)

    # --- running ------------------------------------------------------------

    def start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._work, name="frostbyte-downloads", daemon=True)
            self._thread.start()

    def _next(self) -> Job | None:
        return next((job for job in self._jobs if job.state == "waiting"), None)

    def _work(self) -> None:
        while True:
            with self._wake:
                job = self._next()
                while job is None:
                    self._wake.wait()
                    job = self._next()
                job.state = "downloading"
                self._current_id = job.id
                self._changed(save=True)
            self.run_one(job)

    def run_one(self, job: Job) -> None:
        """Run one download to the end. Public so the tests can run it without the thread."""
        plan = plans.DownloadPlan(**job.plan, items=[])
        root = Path(job.save_root)
        work = root / WORK_FOLDER / job.id
        # A split video downloads whole to the work folder, then is cut into its files.
        target = work / "source" if job.chapters else Path(job.target)
        item = plans.Checked(url=job.url, title=job.title, target=target, save_root=root)
        found = tools.find(tools.YTDLP)
        if found is None:
            self._finish(job, None, errors.NO_YTDLP)
            return
        ffmpeg = tools.find(tools.FFMPEG)
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
        except OSError as error:
            problem = errors.from_download([f"ERROR: {error}"])
            self._finish(job, None, problem)
            return

        command = ytdlp.download_command(found.path, ffmpeg.path if ffmpeg else None, plan, item)
        download = self._runner(command)
        with self._lock:
            if self._find(job.id) is None:
                return  # removed before it started
            self._current = download

        def report(progress: ytdlp.Progress) -> None:
            with self._lock:
                job.state = "finishing" if progress.phase == "finishing" else "downloading"
                job.percent, job.speed, job.eta, job.step = progress.percent, progress.speed, progress.eta, progress.step
                self._changed()

        result = download.run(report)
        with self._lock:
            self._current = None
            if download.cancelled or self._find(job.id) is None:
                self._current_id = None
                self._changed(save=True)
                shutil.rmtree(work, ignore_errors=True)
                return
        if result.errors or not result.file:
            self._finish(job, None, errors.from_download(result.errors or result.log[-5:]))
            shutil.rmtree(work, ignore_errors=True)
            return

        saved = Path(result.file)
        try:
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
        self._finish(job, str(files[0]), None, count=len(files))

    def _step(self, job: Job, step: str) -> None:
        with self._lock:
            job.state, job.step, job.speed, job.eta = "finishing", step, None, None
            self._changed()

    def _after_download(self, job: Job, saved: Path, plan: plans.DownloadPlan, ffmpeg: Path | None) -> list[Path]:
        """Split into chapters and write the approved tags. Returns the saved files."""
        write_tags = plan.extras.details
        if not job.chapters and not (write_tags and job.tags):
            return [saved]
        if ffmpeg is None:
            raise media.MediaProblem("FrostByte needs ffmpeg to finish this file", ["ERROR: ffmpeg not found"])
        if not job.chapters:
            self._step(job, "Tags")
            media.retag(ffmpeg, saved, job.tags)
            return [saved]
        parts = [
            media.Part(c["start"], c["end"], Path(c["target"]), c["tags"] if write_tags else None) for c in job.chapters
        ]

        def on_part(number: int) -> None:
            with self._lock:
                job.state, job.step, job.speed, job.eta = "finishing", f"Split {number + 1}/{len(parts)}", None, None
                self._changed()

        return media.split(ffmpeg, saved, parts, on_part)

    def _finish(self, job: Job, file: str | None, problem: errors.Problem | None, count: int = 1) -> None:
        with self._lock:
            if self._find(job.id) is None:
                return
            job.speed = job.eta = None
            job.step = None
            if problem is None:
                job.state, job.percent, job.file, job.problem = "done", 100.0, file, None
                job.files = count
            else:
                job.state, job.problem = "failed", problem.as_dict()
            self._current_id = None
            self._changed(save=True)

    def shutdown(self) -> None:
        """Stop the running download, if any. Called when FrostByte exits."""
        with self._lock:
            if self._current is not None:
                self._current.cancel()

    def busy(self) -> bool:
        """True while a download is running or waiting to start."""
        with self._lock:
            return any(job.state in ("waiting", "downloading", "finishing") for job in self._jobs)

    def failed_count(self) -> int:
        with self._lock:
            return sum(1 for job in self._jobs if job.state == "failed")
