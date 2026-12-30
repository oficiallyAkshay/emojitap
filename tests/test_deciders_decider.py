import json

from emojitap.deciders._http import HttpError, HttpResult, HttpTimeout
from emojitap.deciders.decider import decider as make_decider
from emojitap.deciders.prompt import RUBRIC
from emojitap.types import DecideRequest, DecideResult


def request(**overrides: object) -> DecideRequest:
    base = {
        "question": "pick one",
        "options": ["test_tube", "white_check_mark", "tada", "rocket", "memo"],
        "context": "ran npm test and all suites passed",
        "deadline_ms": 1000,
        "kind": None,
    }
    base.update(overrides)
    return DecideRequest(**base)


def choice_response(choice: str, probabilities: dict[str, float] | None = None) -> bytes:
    pick: dict[str, object] = {"type": "choice", "choice": choice, "confidence": 0.8}
    if probabilities is not None:
        pick["probabilities"] = probabilities
    return json.dumps({"model": "decider-model", "answers": {"pick": pick}}).encode()


# Captured from the live API on 2026-10-10 (see the TypeScript port's
# test/fixtures/decider/single-choice-*.json).
def test_single_step_pick_sends_the_documented_request() -> None:
    sent: dict[str, object] = {}

    def poster(url: str, body: dict, headers: dict, deadline_s: float) -> HttpResult:
        sent["url"] = url
        sent["body"] = body
        sent["headers"] = headers
        return HttpResult(status=200, body=choice_response("test_tube", {}))

    decider = make_decider(api_key="test-key", poster=poster)
    result = decider.decide(request())

    assert result == DecideResult(answer="test_tube")
    assert sent["url"] == "https://api.typesafe.ai/v1/systemone"
    assert sent["headers"]["Authorization"] == "Bearer test-key"
    assert sent["body"] == {
        "state": "ran npm test and all suites passed",
        "questions": {
            "pick": {
                "type": "choice",
                "instructions": RUBRIC,
                "criteria": {name: None for name in request().options},
            }
        },
    }


def three_groups() -> tuple[list[str], list[str], list[str], dict[str, str]]:
    objects = ["rocket", "package", "wrench", *(f"obj_{i}" for i in range(97))]
    travel = [f"travel_{i}" for i in range(100)]
    activities = [f"activity_{i}" for i in range(100)]
    subgroups = {
        **{name: "objects" for name in objects},
        **{name: "travel-places" for name in travel},
        **{name: "activities" for name in activities},
    }
    return objects, travel, activities, subgroups


def two_step(group_response_body: bytes) -> tuple[DecideResult, list[dict]]:
    objects, travel, activities, subgroups = three_groups()
    bodies: list[dict] = []

    def poster(_url: str, body: dict, _headers: dict, _deadline_s: float) -> HttpResult:
        bodies.append(body)
        if len(bodies) == 1:
            return HttpResult(status=200, body=group_response_body)
        return HttpResult(status=200, body=choice_response("rocket", {}))

    decider = make_decider(api_key="test-key", subgroups=subgroups, poster=poster)
    result = decider.decide(request(options=[*objects, *travel, *activities]))
    return result, bodies


def test_more_than_255_options_asks_for_a_subgroup_first_describing_each_by_its_members() -> None:
    result, bodies = two_step(
        choice_response("objects", {"objects": 0.81, "activities": 0.12, "travel-places": 0.07})
    )

    assert result == DecideResult(answer="rocket")
    assert len(bodies) == 2
    group_criteria = bodies[0]["questions"]["pick"]["criteria"]
    assert list(group_criteria) == ["objects", "travel-places", "activities"]
    assert group_criteria["objects"].startswith("objects: rocket, package, wrench, obj 0, ")
    assert group_criteria["travel-places"].startswith("travel places: travel 0, ")


def test_the_second_step_carries_the_ranked_subgroups_most_likely_first_up_to_the_limit() -> None:
    objects, travel, activities, _ = three_groups()
    _, bodies = two_step(
        choice_response("objects", {"objects": 0.81, "activities": 0.12, "travel-places": 0.07})
    )

    second_criteria = bodies[1]["questions"]["pick"]["criteria"]
    assert list(second_criteria) == [*objects, *activities, *travel[:55]]


def test_a_subgroup_given_zero_probability_is_left_out_of_the_second_step() -> None:
    objects, _, activities, _ = three_groups()
    _, bodies = two_step(
        choice_response("objects", {"objects": 0.9, "activities": 0.1, "travel-places": 0})
    )

    second_criteria = bodies[1]["questions"]["pick"]["criteria"]
    assert list(second_criteria) == [*objects, *activities]


def test_without_a_probability_map_the_second_step_falls_back_to_the_chosen_subgroup_alone() -> (
    None
):
    objects, _, _, _ = three_groups()
    _, bodies = two_step(choice_response("objects"))

    second_criteria = bodies[1]["questions"]["pick"]["criteria"]
    assert list(second_criteria) == objects


def test_subgroup_step_failure_is_reported_without_a_second_call() -> None:
    objects = [f"obj_{i}" for i in range(300)]
    subgroups = {name: "objects" for name in objects}
    calls = 0

    def poster(*_a: object) -> HttpError:
        nonlocal calls
        calls += 1
        return HttpError()

    decider = make_decider(api_key="test-key", subgroups=subgroups, poster=poster)
    result = decider.decide(request(options=objects))
    assert result == DecideResult(answer="keep", reason="error")
    assert calls == 1


def test_an_invalid_group_choice_is_invalid() -> None:
    objects = [f"obj_{i}" for i in range(300)]
    subgroups = {name: "objects" for name in objects}
    decider = make_decider(
        api_key="test-key",
        subgroups=subgroups,
        poster=lambda *_a: HttpResult(status=200, body=choice_response("not_a_real_group")),
    )
    result = decider.decide(request(options=objects))
    assert result == DecideResult(answer="keep", reason="invalid")


def test_a_non_string_choice_is_an_error() -> None:
    body = json.dumps({"answers": {"pick": {"choice": 42}}}).encode()
    decider = make_decider(api_key="test-key", poster=lambda *_a: HttpResult(status=200, body=body))
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")


def test_choice_outside_offered_options_is_invalid() -> None:
    decider = make_decider(
        api_key="test-key",
        poster=lambda *_a: HttpResult(status=200, body=choice_response("not_offered")),
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="invalid")


def test_malformed_response_is_an_error() -> None:
    decider = make_decider(
        api_key="test-key",
        poster=lambda *_a: HttpResult(
            status=200, body=json.dumps({"model": "decider-model", "answers": {}}).encode()
        ),
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")


def test_http_402_is_out_of_credit() -> None:
    decider = make_decider(
        api_key="test-key",
        poster=lambda *_a: HttpResult(
            status=402, body=b'{"error":{"message":"Account is out of credit."}}'
        ),
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="out_of_credit")


def test_network_error_is_an_error() -> None:
    decider = make_decider(api_key="test-key", poster=lambda *_a: HttpError())
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")


def test_a_hanging_call_is_a_timeout() -> None:
    decider = make_decider(api_key="test-key", poster=lambda *_a: HttpTimeout())
    assert decider.decide(request(deadline_ms=20)) == DecideResult(answer="keep", reason="timeout")


def test_explicit_keep_choice_carries_reason_chosen() -> None:
    decider = make_decider(
        api_key="test-key", poster=lambda *_a: HttpResult(status=200, body=choice_response("keep"))
    )
    result = decider.decide(request(options=["test_tube", "keep"]))
    assert result == DecideResult(answer="keep", reason="chosen")


def test_missing_api_key_is_an_error_without_calling_the_poster() -> None:
    def must_not_be_called(*_a: object) -> HttpResult:
        raise AssertionError("must not be called")

    decider = make_decider(poster=must_not_be_called)
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")


def test_default_deadline_are_documented() -> None:
    decider = make_decider(api_key="test-key")
    assert decider.default_deadline_ms == 1000
    assert decider.name == "decider"


def test_http_401_and_403_are_rejected() -> None:
    for status in (401, 403):
        decider = make_decider(
            api_key="test-key", poster=lambda *_a, s=status: HttpResult(status=s, body=b"{}")
        )
        assert decider.decide(request()) == DecideResult(answer="keep", reason="rejected")


def test_non_utf8_reply_is_an_error() -> None:
    decider = make_decider(
        api_key="test-key", poster=lambda *_a: HttpResult(status=200, body=b"\xff\xfe\x00")
    )
    assert decider.decide(request()) == DecideResult(answer="keep", reason="error")
