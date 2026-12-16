import time
from collections import defaultdict, deque

from app.core.errors import AppError


class RateLimiter:
    """Sliding-window limiter.

    shortcut: process memory only, so limits are per instance and reset on restart;
    switch to Redis (e.g. INCR + EXPIRE) before running more than one backend instance.
    """

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, limit: int, window_seconds: float) -> None:
        now = time.monotonic()
        hits = self._hits[key]
        while hits and hits[0] <= now - window_seconds:
            hits.popleft()
        if len(hits) >= limit:
            retry_after = int(hits[0] + window_seconds - now) + 1
            raise AppError(429, "rate_limited", "Too many requests. Please slow down.", retry_after=retry_after)
        hits.append(now)
        if len(self._hits) > 50_000:
            self._prune(now)

    def _prune(self, now: float) -> None:
        for key in [k for k, v in self._hits.items() if not v or v[-1] < now - 3600]:
            del self._hits[key]

    def reset(self) -> None:
        self._hits.clear()


limiter = RateLimiter()
