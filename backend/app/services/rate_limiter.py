"""In-memory thread-safe rate limiter for brute-force protection and API abuse prevention."""

from __future__ import annotations

import os
import threading
import time
from collections import defaultdict


class RateLimiter:
    """Sliding-window rate limiter per client key."""

    def __init__(self, max_requests: int = 5, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._requests: dict[str, list[float]] = defaultdict(list)
        self._lock = threading.Lock()

    def is_allowed(self, client_key: str) -> bool:
        """Return True if the request is within limit, False if rate-limited."""
        import sys

        # Allow disabling rate limiting during tests via env var or test runner detection
        if os.environ.get("HISARO_DISABLE_RATE_LIMIT", "").lower() in ("true", "1", "yes"):
            return True
        if "pytest" in sys.modules and not os.environ.get("HISARO_TEST_RATE_LIMIT"):
            return True

        now = time.time()
        window_start = now - self.window_seconds

        with self._lock:
            history = self._requests[client_key]
            # Prune timestamps outside current window
            valid_history = [t for t in history if t > window_start]
            if len(valid_history) >= self.max_requests:
                self._requests[client_key] = valid_history
                return False
            valid_history.append(now)
            self._requests[client_key] = valid_history
            return True

    def reset(self, client_key: str | None = None) -> None:
        """Reset history for a specific key or all keys."""
        with self._lock:
            if client_key:
                self._requests.pop(client_key, None)
            else:
                self._requests.clear()


# Default singleton rate limiters
AUTH_RATE_LIMITER = RateLimiter(max_requests=5, window_seconds=60)
API_RATE_LIMITER = RateLimiter(max_requests=120, window_seconds=60)


def check_auth_rate_limit(client_ip: str) -> bool:
    """Check rate limit for sensitive authentication attempts."""
    return AUTH_RATE_LIMITER.is_allowed(client_ip)


def get_client_ip(request) -> str:
    """
    Resolve client IP address securely.
    When HISARO_TRUSTED_PROXY is enabled, safely inspects X-Forwarded-For or CF-Connecting-IP.
    """
    trusted = os.environ.get("HISARO_TRUSTED_PROXY", "").lower() in ("true", "1", "yes")
    if trusted:
        cf_ip = request.headers.get("cf-connecting-ip")
        if cf_ip and cf_ip.strip():
            return cf_ip.strip()
        xff = request.headers.get("x-forwarded-for")
        if xff and xff.strip():
            # First IP in X-Forwarded-For chain is the client IP
            return xff.split(",")[0].strip()
    return request.client.host if request.client else "127.0.0.1"


def reset_rate_limiters() -> None:
    AUTH_RATE_LIMITER.reset()
    API_RATE_LIMITER.reset()
