import json

from emojitap.deciders._http import HttpError, HttpResult, HttpTimeout
from emojitap.deciders.openai_style import openai_style
from emojitap.types import DecideRequest, DecideResult


def request(**overrides: object) -> DecideRequest:
    base = {
        "question": "pick one",
        "options": ["rocket", "package"],
        "context": "pushed a commit",
        "deadline_ms": 1000,
        "kind": None,
    }
    base.update(overrides)
    return DecideRequest(**base)


def completion_body(content: str) -> bytes:
    return json.dumps({"choices": [{"message": {"content": content}}]}).encode()


def test_schema_honoring_reply_resolves_to_chosen_option() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        poster=lambda *_a: HttpResult(
            status=200, body=completion_body(json.dumps({"answer": "rocket"}))
        ),
    )
    assert decider.decide(request()) == DecideResult(answer="rocket")


def test_answer_outside_offered_options_is_invalid() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        poster=lambda *_a: HttpResult(
            status=200, body=completion_body(json.dumps({"answer": "tada"}))
        ),
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="invalid")


def test_server_ignoring_response_format_still_resolves() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        poster=lambda *_a: HttpResult(status=200, body=completion_body("`rocket`")),
    )
    assert decider.decide(request()) == DecideResult(answer="rocket")


def test_glyph_reply_resolves_via_injected_glyph_map() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        glyphs={"\U0001f680": "rocket"},
        poster=lambda *_a: HttpResult(status=200, body=completion_body("\U0001f680")),
    )
    assert decider.decide(request()) == DecideResult(answer="rocket")


def test_explicit_keep_answer_carries_reason_chosen() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        poster=lambda *_a: HttpResult(
            status=200, body=completion_body(json.dumps({"answer": "keep"}))
        ),
    )
    assert decider.decide(request(options=["rocket", "keep"])) == DecideResult(
        answer="keep", reason="chosen"
    )


def test_a_json_reply_in_the_wrong_shape_falls_back_to_the_raw_text() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        poster=lambda *_a: HttpResult(status=200, body=completion_body(json.dumps({"other": "x"}))),
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="invalid")


def test_authorization_header_is_sent_when_a_key_is_configured() -> None:
    seen: dict[str, str] = {}

    def poster(_url: str, _body: object, headers: dict[str, str], _deadline_s: float) -> HttpResult:
        seen.update(headers)
        return HttpResult(status=200, body=completion_body(json.dumps({"answer": "rocket"})))

    decider = openai_style("https://example.test/v1/chat", "gpt-x", key="test-key", poster=poster)
    decider.decide(request())
    assert seen["authorization"] == "Bearer test-key"


def test_a_response_missing_the_choices_shape_is_an_error() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        poster=lambda *_a: HttpResult(status=200, body=b"{}"),
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")


def test_a_non_string_content_is_an_error() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        poster=lambda *_a: HttpResult(
            status=200, body=json.dumps({"choices": [{"message": {"content": None}}]}).encode()
        ),
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")


def test_non_2xx_response_is_an_error() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        poster=lambda *_a: HttpResult(status=402, body=b'{"error":"out of credit"}'),
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")


def test_network_error_is_an_error() -> None:
    decider = openai_style("https://example.test/v1/chat", "gpt-x", poster=lambda *_a: HttpError())
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")


def test_deadline_timeout_is_reported() -> None:
    decider = openai_style(
        "https://example.test/v1/chat", "gpt-x", poster=lambda *_a: HttpTimeout()
    )
    assert decider.decide(request(deadline_ms=20)) == DecideResult(answer="keep", reason="timeout")


def test_poster_receives_the_deadline_in_seconds() -> None:
    seen: list[float] = []

    def poster(_url: str, _body: object, _headers: object, deadline_s: float) -> HttpResult:
        seen.append(deadline_s)
        return HttpResult(status=200, body=completion_body(json.dumps({"answer": "rocket"})))

    decider = openai_style("https://example.test/v1/chat", "gpt-x", poster=poster)
    decider.decide(request(deadline_ms=2500))
    assert seen == [2.5]


def test_default_deadline_are_documented() -> None:
    decider = openai_style("https://example.test/v1/chat", "gpt-x")
    assert decider.default_deadline_ms == 10_000
    assert decider.name == "openai-style"


def test_rejects_plain_http_to_a_remote_host() -> None:
    import pytest

    with pytest.raises(ValueError):
        openai_style("http://example.test/v1/chat", "gpt-x", key="test-key")


def test_allows_plain_http_to_localhost() -> None:
    for url in ("http://localhost:11434/v1/chat", "http://127.0.0.1/v1", "http://[::1]:8080/v1"):
        assert openai_style(url, "gpt-x").url == url


def test_request_carries_at_most_1000_enum_values_and_keeps_keep() -> None:
    options = [f"name{i}" for i in range(1100)] + ["keep"]
    sent: dict = {}

    def poster(_url, body, _headers, _timeout):
        sent.update(body)
        return HttpResult(status=200, body=completion_body(json.dumps({"answer": "name0"})))

    decider = openai_style("https://example.test/v1/chat", "gpt-x", poster=poster)
    assert decider.decide(request(options=options)) == DecideResult(answer="name0")
    values = sent["response_format"]["json_schema"]["schema"]["properties"]["answer"]["enum"]
    assert len(values) == 1000
    assert "keep" in values


def test_http_401_and_403_are_rejected() -> None:
    for status in (401, 403):
        decider = openai_style(
            "https://example.test/v1/chat",
            "gpt-x",
            poster=lambda *_a, s=status: HttpResult(status=s, body=b"{}"),
        )
        assert decider.decide(request()) == DecideResult(answer="keep", reason="rejected")


def test_non_utf8_reply_is_an_error() -> None:
    decider = openai_style(
        "https://example.test/v1/chat",
        "gpt-x",
        poster=lambda *_a: HttpResult(status=200, body=b"\xff\xfe\x00"),
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")
