import io
import threading
import time
import urllib.error
from typing import Self

import pytest
from emojitap.deciders import _http


def _wait_for_thread_count(target: int, timeout_s: float = 2) -> int:
    deadline = time.monotonic() + timeout_s
    count = threading.active_count()
    while count > target and time.monotonic() < deadline:
        time.sleep(0.02)
        count = threading.active_count()
    return count


def test_zero_or_negative_deadline_is_an_immediate_timeout() -> None:
    assert _http.post_json_with_deadline("https://example.test", {}, {}, 0) == _http.HttpTimeout()
    assert _http.post_json_with_deadline("https://example.test", {}, {}, -1) == _http.HttpTimeout()


def test_a_hanging_call_times_out_without_waiting_for_it_to_finish(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    hang_s = 0.1
    baseline = threading.active_count()

    def hangs(_request: object, timeout: float) -> object:
        time.sleep(hang_s)
        raise AssertionError("should have timed out before this returned")

    monkeypatch.setattr(_http._OPENER, "open", hangs)

    started = time.monotonic()
    result = _http.post_json_with_deadline("https://example.test", {"q": 1}, {}, 0.01)
    elapsed = time.monotonic() - started

    assert result == _http.HttpTimeout()
    assert elapsed < hang_s
    # Lets the background thread finish before the next test measures a baseline.
    assert _wait_for_thread_count(baseline, timeout_s=hang_s + 1) == baseline


def test_a_successful_response_is_returned_with_its_status_and_body(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class FakeResponse:
        status = 200

        def read(self) -> bytes:
            return b'{"ok":true}'

        def __enter__(self) -> Self:
            return self

        def __exit__(self, *_exc: object) -> None:
            return None

    monkeypatch.setattr(_http._OPENER, "open", lambda *_a, **_kw: FakeResponse())

    result = _http.post_json_with_deadline("https://example.test", {"q": 1}, {}, 1)
    assert result == _http.HttpResult(status=200, body=b'{"ok":true}')


def test_a_non_2xx_status_is_returned_as_a_result_not_an_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def raises_http_error(*_a: object, **_kw: object) -> object:
        body = io.BytesIO(b'{"error":"out of credit"}')
        raise urllib.error.HTTPError("https://example.test", 402, "Payment Required", None, body)

    monkeypatch.setattr(_http._OPENER, "open", raises_http_error)

    result = _http.post_json_with_deadline("https://example.test", {}, {}, 1)
    assert result == _http.HttpResult(status=402, body=b'{"error":"out of credit"}')


def test_fifty_timeouts_leave_no_thread_growth_once_the_daemons_end(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def hangs(_request: object, timeout: float) -> object:
        time.sleep(0.05)
        raise TimeoutError("simulated hang")

    monkeypatch.setattr(_http._OPENER, "open", hangs)

    baseline = threading.active_count()
    for _ in range(50):
        result = _http.post_json_with_deadline("https://example.test", {}, {}, 0.01)
        assert result == _http.HttpTimeout()

    assert _wait_for_thread_count(baseline) == baseline


def test_a_redirect_is_not_followed_and_the_key_is_not_resent() -> None:
    import http.server

    seen: list[tuple[str, str | None]] = []

    class Target(http.server.BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            seen.append(("target", self.headers.get("Authorization")))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"{}")

        def log_message(self, *_a: object) -> None:
            pass

    target = http.server.HTTPServer(("127.0.0.1", 0), Target)
    target_url = f"http://127.0.0.1:{target.server_port}/x"

    class Redirector(http.server.BaseHTTPRequestHandler):
        def do_POST(self) -> None:
            seen.append(("first", self.headers.get("Authorization")))
            self.send_response(302)
            self.send_header("Location", target_url)
            self.end_headers()

        def log_message(self, *_a: object) -> None:
            pass

    first = http.server.HTTPServer(("127.0.0.1", 0), Redirector)
    servers = [target, first]
    for server in servers:
        threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        result = _http.post_json_with_deadline(
            f"http://127.0.0.1:{first.server_port}/",
            {"q": 1},
            {"Authorization": "Bearer test-value"},
            5,
        )
    finally:
        for server in servers:
            server.shutdown()
            server.server_close()

    assert result == _http.HttpResult(status=302, body=b"")
    assert [name for name, _ in seen] == ["first"]
