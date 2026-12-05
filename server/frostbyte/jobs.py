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
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

from . import errors, plan as plans, store, tools, ytdlp

# Finished and failed downloads beyond this many are forgotten, oldest first.
KEEP_FINISHED = 200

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
        item = plans.Checked(url=job.url, title=job.title, target=Path(job.target), save_root=Path(job.save_root))
        found = tools.find(tools.YTDLP)
        if found is None:
            self._finish(job, None, errors.NO_YTDLP)
            return
        ffmpeg = tools.find(tools.FFMPEG)
        try:
            Path(job.target).parent.mkdir(parents=True, exist_ok=True)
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
            self._current_id = None
            if download.cancelled or self._find(job.id) is None:
                self._changed(save=True)
                return
        if result.errors or not result.file:
            self._finish(job, None, errors.from_download(result.errors or result.log[-5:]))
        else:
            self._finish(job, result.file, None)

    def _finish(self, job: Job, file: str | None, problem: errors.Problem | None) -> None:
        with self._lock:
            if self._find(job.id) is None:
                return
            job.speed = job.eta = None
            job.step = None
            if problem is None:
                job.state, job.percent, job.file, job.problem = "done", 100.0, file, None
            else:
                job.state, job.problem = "failed", problem.as_dict()
            self._current_id = None
            self._changed(save=True)

    def shutdown(self) -> None:
        """Stop the running download, if any. Called when FrostByte exits."""
        with self._lock:
            if self._current is not None:
                self._current.cancel()

    def failed_count(self) -> int:
        with self._lock:
            return sum(1 for job in self._jobs if job.state == "failed")
