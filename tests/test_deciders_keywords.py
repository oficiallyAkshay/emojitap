import pytest
from emojitap.deciders.keywords import keywords
from emojitap.types import DecideRequest, DecideResult


def request(**overrides: object) -> DecideRequest:
    base = {"question": "pick one", "options": [], "context": "", "deadline_ms": 1000, "kind": None}
    base.update(overrides)
    return DecideRequest(**base)


def test_default_kinds_table_maps_a_tool_kind_to_its_emoji() -> None:
    decider = keywords({})
    result = decider.decide(request(options=["pencil2", "memo"], kind="edit"))
    assert result == DecideResult(answer="pencil2")


def test_kind_with_subtype_resolves_to_its_shell_program_entry() -> None:
    decider = keywords({})
    result = decider.decide(request(options=["computer", "package"], kind="shell:npm"))
    assert result == DecideResult(answer="package")


def test_kind_with_unlisted_subtype_falls_back_to_base_kind() -> None:
    decider = keywords({})
    result = decider.decide(request(options=["computer", "package"], kind="shell:unknown-binary"))
    assert result == DecideResult(answer="computer")


def test_chat_text_matches_first_option_by_popularity_order() -> None:
    # Both options' keyword lists match; the config lists "tada" first, but popularity order
    # (req.options) should still decide the winner.
    decider = keywords({"tada": ["shipped"], "rocket": ["shipped"]})
    result = decider.decide(request(options=["rocket", "tada"], context="just shipped the release"))
    assert result == DecideResult(answer="rocket")


def test_keyword_matching_is_whole_word() -> None:
    decider = keywords({"test_tube": ["test"]})
    result = decider.decide(request(options=["test_tube"], context="testing the feature"))
    assert result == DecideResult(answer="keep", reason="chosen")


def test_multi_word_keyword_phrase_matches_as_literal_phrase() -> None:
    decider = keywords({"rocket": ["opened a pr"]})
    result = decider.decide(request(options=["rocket"], context="just opened a PR for review"))
    assert result == DecideResult(answer="rocket")


def test_no_match_falls_back_to_keep_chosen() -> None:
    decider = keywords({"tada": ["ship"]})
    result = decider.decide(request(options=["tada"], context="waiting on review"))
    assert result == DecideResult(answer="keep", reason="chosen")


def test_custom_kinds_table_overrides_default() -> None:
    decider = keywords({}, kinds={"read": "eyes"})
    result = decider.decide(request(options=["eyes", "open_book"], kind="read"))
    assert result == DecideResult(answer="eyes")


def test_a_kind_not_in_the_offered_options_falls_back_to_keyword_matching() -> None:
    decider = keywords({"memo": ["wrote"]})
    result = decider.decide(
        request(options=["memo"], context="wrote the release notes", kind="write")
    )
    assert result == DecideResult(answer="memo")


def test_an_option_with_no_configured_keywords_is_skipped_not_an_error() -> None:
    decider = keywords({"rocket": ["shipped"]})
    result = decider.decide(request(options=["tada", "rocket"], context="just shipped it"))
    assert result == DecideResult(answer="rocket")


def test_limit_is_unbounded_and_deadline_needs_no_budget() -> None:
    decider = keywords({})
    assert decider.limit == float("inf")
    assert decider.default_deadline_ms == 0
    assert decider.name == "keywords"


@pytest.mark.parametrize(
    ("name", "word"),
    [
        ("100", "a+"),
        ("hand_with_index_finger_and_thumb_crossed", "<3"),
        ("heart_hands", "<3"),
        ("on", "on!"),
        ("sparkles", "*"),
    ],
)
def test_symbol_keyword_matches(name: str, word: str) -> None:
    decider = keywords({"keywords": {name: [word]}})
    result = decider.decide(request(options=[name], context=f"got an {word} today"))
    assert result == DecideResult(answer=name)


def test_word_keyword_still_needs_its_boundaries() -> None:
    decider = keywords({"keywords": {"rocket": ["ship"]}})
    result = decider.decide(request(options=["rocket"], context="a shipment arrived"))
    assert result.answer == "keep"
