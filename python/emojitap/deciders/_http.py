"""Deadline-bounded HTTP POST, shared by the model-backed deciders.

Runs the request on a daemon thread and waits only for the time left on the budget, instead of
trusting `urlopen`'s own timeout alone: a hung DNS lookup has no timeout of its own in
`urllib`, so joining the thread with a deadline is what keeps a stuck lookup from running past
the caller's budget. The thread still carries `urlopen`'s socket timeout set to that same
budget, so it ends on its own soon after, even once the caller has already moved on — nothing
is left running indefinitely, just a little past the deadline on the slow path.
"""

from __future__ import annotations

import json
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect, so the Authorization header cannot reach another host."""

    def redirect_request(self, *_args: Any, **_kwargs: Any) -> None:
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)


@dataclass(frozen=True)
class HttpResult:
    status: int
    body: bytes


@dataclass(frozen=True)
class HttpTimeout:
    pass


@dataclass(frozen=True)
class HttpError:
    pass


Poster = Callable[
    [str, dict[str, Any], dict[str, str], float], "HttpResult | HttpTimeout | HttpError"
]


def post_json_with_deadline(
    url: str, payload: dict[str, Any], headers: dict[str, str], deadline_s: float
) -> HttpResult | HttpTimeout | HttpError:
    if deadline_s <= 0:
        return HttpTimeout()

    body = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(url, data=body, headers=headers, method="POST")
    outcome: dict[str, HttpResult | HttpTimeout | HttpError] = {}

    def run() -> None:
        try:
            with _OPENER.open(request, timeout=deadline_s) as response:
                outcome["result"] = HttpResult(status=response.status, body=response.read())
        except urllib.error.HTTPError as err:
            outcome["result"] = HttpResult(status=err.code, body=err.read())
        except TimeoutError:
            outcome["result"] = HttpTimeout()
        except Exception:  # noqa: BLE001 - urlopen can raise DNS/OS/socket errors of any type; all are "error"
            outcome["result"] = HttpError()

    thread = threading.Thread(target=run, daemon=True)
    thread.start()
    thread.join(deadline_s)

    if thread.is_alive():
        return HttpTimeout()
    return outcome.get("result", HttpError())
