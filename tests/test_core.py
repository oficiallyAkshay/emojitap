from collections.abc import Callable
from dataclasses import dataclass, field

import pytest
from emojitap.core import fun_ops, fun_options, react, status_ops
from emojitap.types import DecideRequest, DecideResult, Ops, State, Surface, TapEvent

# Two-slot surface: status and fun reactions live side by side. "blocked" is deliberately
# null-mapped (no reaction shown for it).
TWO_SLOT: Surface = {
    "name": "fixture-two-slot",
    "accepts": "any",
    "status": {
        "queued": "hourglass_flowing_sand",
        "running": "running",
        "waiting_on_you": "eyes",
        "waiting_on_others": "speech_balloon",
        "blocked": None,
        "stopped": "octagonal_sign",
        "failed": "x",
        "done": "white_check_mark",
    },
    "fun": True,
    "slots": 2,
}

# One-slot surface: status and fun reactions share the single slot and replace each other.
ONE_SLOT: Surface = {**TWO_SLOT, "name": "fixture-one-slot", "slots": 1}

ALL_STATES: list[State] = [
    "queued",
    "running",
    "waiting_on_you",
    "waiting_on_others",
    "blocked",
    "stopped",
    "failed",
    "done",
]


@dataclass
class FakeDecider:
    answer_fn: Callable[[DecideRequest], DecideResult]
    name: str = "fixture"
    limit: float = float("inf")
    default_deadline_ms: float = 5000
    seen: list[DecideRequest] = field(default_factory=list)

    def decide(self, req: DecideRequest) -> DecideResult:
        self.seen.append(req)
        return self.answer_fn(req)


@pytest.mark.parametrize("state", ALL_STATES)
def test_status_ops_transition_sets_table_emoji(state: State) -> None:
    target = TWO_SLOT["status"][state]
    ops = status_ops(state, [], TWO_SLOT)
    assert ops == Ops(add=[] if target is None else [target], remove=[])


def test_status_ops_null_mapped_state_removes_old_adds_nothing() -> None:
    assert status_ops("blocked", ["running"], TWO_SLOT) == Ops(add=[], remove=["running"])


def test_status_ops_add_before_remove() -> None:
    ops = status_ops("done", ["running"], TWO_SLOT)
    assert ops.add == ["white_check_mark"]
    assert ops.remove == ["running"]


def test_status_ops_two_slot_isolation_never_removes_fun_pick() -> None:
    ops = status_ops("waiting_on_you", ["running", "tada"], TWO_SLOT)
    assert ops == Ops(add=["eyes"], remove=["running"])


@pytest.mark.parametrize("state", ["done", "failed", "stopped"])
def test_status_ops_terminal_states_clear_fun_slot(state: State) -> None:
    ops = status_ops(state, ["running", "tada"], TWO_SLOT)
    assert sorted(ops.remove) == sorted(["running", "tada"])
    assert ops.add == [TWO_SLOT["status"][state]]


def test_status_ops_non_terminal_leaves_fun_pick_alone() -> None:
    ops = status_ops("queued", ["running", "tada"], TWO_SLOT)
    assert "tada" not in ops.remove
    assert "tada" not in ops.add


def test_status_ops_one_slot_replace_displaces_fun_pick() -> None:
    assert status_ops("done", ["tada"], ONE_SLOT) == Ops(add=["white_check_mark"], remove=["tada"])


def test_status_ops_already_showing_target_is_noop() -> None:
    assert status_ops("running", ["running"], TWO_SLOT) == Ops(add=[], remove=[])


def test_status_ops_status_map_override() -> None:
    ops = status_ops("blocked", [], TWO_SLOT, status_map={"blocked": "warning"})
    assert ops == Ops(add=["warning"], remove=[])


def test_status_ops_slots_override_clears_everything() -> None:
    ops = status_ops("waiting_on_you", ["running", "tada"], TWO_SLOT, slots=1)
    assert ops.add == ["eyes"]
    assert sorted(ops.remove) == sorted(["running", "tada"])


def test_status_ops_slots_one_with_null_state_removes_everything() -> None:
    ops = status_ops("blocked", ["running", "tada"], TWO_SLOT, slots=1)
    assert ops == Ops(add=[], remove=["running", "tada"])


def test_status_ops_bystander_emoji_left_alone() -> None:
    # core has no notion of "a human's emoji" — it trusts current is already the bot's own
    # reactions. filtering a human's emoji out is the caller's job.
    assert status_ops("queued", ["thumbsup"], TWO_SLOT) == Ops(
        add=["hourglass_flowing_sand"], remove=[]
    )


def test_fun_ops_replaces_fun_bucket_only() -> None:
    assert fun_ops("rocket", ["running", "tada"], TWO_SLOT) == Ops(add=["rocket"], remove=["tada"])


def test_fun_ops_null_pick_is_noop() -> None:
    assert fun_ops(None, ["running", "tada"], TWO_SLOT) == Ops(add=[], remove=[])


def test_fun_ops_status_emoji_pick_treated_as_null() -> None:
    assert fun_ops("running", ["running"], TWO_SLOT) == Ops(add=[], remove=[])


def test_fun_ops_excluded_pick_treated_as_null() -> None:
    assert fun_ops("rocket", ["tada"], TWO_SLOT, exclude=["rocket"]) == Ops(add=[], remove=[])


def test_fun_ops_one_slot_replace_displaces_status_too() -> None:
    assert fun_ops("tada", ["running"], TWO_SLOT, slots=1) == Ops(add=["tada"], remove=["running"])


def test_fun_ops_already_showing_pick_is_noop() -> None:
    assert fun_ops("tada", ["running", "tada"], TWO_SLOT) == Ops(add=[], remove=[])


def test_fun_ops_bystander_in_fun_bucket_is_swept_up() -> None:
    assert fun_ops("rocket", ["thumbsup"], TWO_SLOT) == Ops(add=["rocket"], remove=["thumbsup"])


def test_fun_options_drops_status_exclude_and_narrows_to_accepts() -> None:
    vocab = ["tada", "rocket", "running", "eyes", "ok_hand"]
    surface: Surface = {**TWO_SLOT, "accepts": ["tada", "rocket", "party"]}
    options = fun_options(surface, vocab, exclude=["ok_hand"])
    assert sorted(options) == ["rocket", "tada"]


def test_fun_options_never_offers_status_emoji_even_with_any_accepts() -> None:
    vocab = ["tada", "rocket", "running", "eyes", "ok_hand"]
    options = fun_options(TWO_SLOT, vocab)
    assert "running" not in options
    assert "eyes" not in options


def test_fun_options_status_map_override_changes_off_limits() -> None:
    options = fun_options(TWO_SLOT, ["tada", "rocket"], status_map={"blocked": "tada"})
    assert "tada" not in options


def test_fun_options_surface_with_fun_false_offers_nothing() -> None:
    assert fun_options({**TWO_SLOT, "fun": False}, ["tada", "rocket"]) == []


def test_react_status_mode_defers_to_status_ops() -> None:
    ops = react(TapEvent(state="done"), ["running"], surface=TWO_SLOT, mode="status")
    assert ops == Ops(add=["white_check_mark"], remove=["running"])


def test_react_status_mode_no_state_is_noop() -> None:
    assert react(TapEvent(), ["running"], surface=TWO_SLOT, mode="status") == Ops(add=[], remove=[])


def test_react_status_mode_honors_status_map_override() -> None:
    ops = react(
        TapEvent(state="blocked"),
        [],
        surface=TWO_SLOT,
        mode="status",
        status_map={"blocked": "warning"},
    )
    assert ops == Ops(add=["warning"], remove=[])


def test_react_status_mode_forwards_slots() -> None:
    ops = react(
        TapEvent(state="waiting_on_you"),
        ["running", "tada"],
        surface=TWO_SLOT,
        mode="status",
        slots=1,
    )
    assert ops.add == ["eyes"]
    assert sorted(ops.remove) == sorted(["running", "tada"])


def test_react_fun_mode_no_decider_is_noop() -> None:
    ops = react(TapEvent(text="reading files"), ["tada"], surface=TWO_SLOT, mode="fun")
    assert ops == Ops(add=[], remove=[])


def test_react_fun_mode_applies_valid_decider_answer() -> None:
    decider = FakeDecider(answer_fn=lambda req: DecideResult(answer=req.options[0]))
    ops = react(
        TapEvent(text="reading files"),
        [],
        surface=TWO_SLOT,
        mode="fun",
        decider=decider,
        vocab=["rocket", "tada"],
    )
    assert ops == Ops(add=["rocket"], remove=[])


def test_react_fun_mode_invalid_answer_becomes_keep() -> None:
    decider = FakeDecider(answer_fn=lambda _req: DecideResult(answer="not-a-real-option"))
    ops = react(
        TapEvent(text="reading files"),
        ["tada"],
        surface=TWO_SLOT,
        mode="fun",
        decider=decider,
        vocab=["rocket"],
    )
    assert ops == Ops(add=[], remove=[])


def test_react_fun_mode_decider_that_raises_becomes_keep() -> None:
    def boom(_req: DecideRequest) -> DecideResult:
        raise RuntimeError("boom")

    decider = FakeDecider(answer_fn=boom)
    ops = react(
        TapEvent(text="reading files"),
        ["tada"],
        surface=TWO_SLOT,
        mode="fun",
        decider=decider,
        vocab=["rocket"],
    )
    assert ops == Ops(add=[], remove=[])


def test_react_fun_mode_never_offers_status_lookalike_or_excluded_emoji() -> None:
    decider = FakeDecider(answer_fn=lambda _req: DecideResult(answer="keep", reason="chosen"))
    react(
        TapEvent(text="reading files"),
        [],
        surface=TWO_SLOT,
        mode="fun",
        decider=decider,
        vocab=["rocket", "running", "ok_hand"],
        exclude=["ok_hand"],
    )
    seen_options = decider.seen[0].options
    assert "running" not in seen_options
    assert "ok_hand" not in seen_options
    assert "rocket" in seen_options


def test_react_fun_mode_keep_only_offered_with_existing_fun_pick() -> None:
    decider = FakeDecider(answer_fn=lambda _req: DecideResult(answer="keep", reason="chosen"))
    react(TapEvent(text="x"), [], surface=TWO_SLOT, mode="fun", decider=decider, vocab=["rocket"])
    react(
        TapEvent(text="x"),
        ["tada"],
        surface=TWO_SLOT,
        mode="fun",
        decider=decider,
        vocab=["rocket"],
    )
    assert "keep" not in decider.seen[0].options
    assert "keep" in decider.seen[1].options


def test_react_fun_mode_choosing_keep_leaves_pick_in_place() -> None:
    decider = FakeDecider(answer_fn=lambda _req: DecideResult(answer="keep", reason="chosen"))
    ops = react(
        TapEvent(text="x"),
        ["tada"],
        surface=TWO_SLOT,
        mode="fun",
        decider=decider,
        vocab=["rocket"],
    )
    assert ops == Ops(add=[], remove=[])


def test_react_deadline_defaults_to_decider_own_and_can_be_overridden() -> None:
    decider = FakeDecider(answer_fn=lambda _req: DecideResult(answer="keep", reason="chosen"))
    react(TapEvent(text="x"), [], surface=TWO_SLOT, mode="fun", decider=decider, vocab=["rocket"])
    react(
        TapEvent(text="x"),
        [],
        surface=TWO_SLOT,
        mode="fun",
        decider=decider,
        vocab=["rocket"],
        deadline_ms=42,
    )
    assert [req.deadline_ms for req in decider.seen] == [decider.default_deadline_ms, 42]


def test_react_passes_event_kind_through_to_decider() -> None:
    decider = FakeDecider(answer_fn=lambda _req: DecideResult(answer="keep", reason="chosen"))
    react(
        TapEvent(text="editing a file", kind="edit"),
        [],
        surface=TWO_SLOT,
        mode="fun",
        decider=decider,
        vocab=["rocket"],
    )
    assert decider.seen[0].kind == "edit"


def test_react_fun_mode_no_vocab_skips_decider() -> None:
    decider = FakeDecider(answer_fn=lambda _req: DecideResult(answer="keep", reason="chosen"))
    ops = react(TapEvent(text="reading files"), [], surface=TWO_SLOT, mode="fun", decider=decider)
    assert decider.seen == []
    assert ops == Ops(add=[], remove=[])


def test_react_fun_mode_no_event_text_falls_back_to_empty_context() -> None:
    decider = FakeDecider(answer_fn=lambda _req: DecideResult(answer="keep", reason="chosen"))
    react(TapEvent(), [], surface=TWO_SLOT, mode="fun", decider=decider, vocab=["rocket"])
    assert decider.seen[0].context == ""


def test_python_port_status_ops_match_the_node_package() -> None:
    """Enrich feature python-port: the stdlib-only Python port gives the same status diff as Node."""
    assert status_ops("done", ["running"], TWO_SLOT) == Ops(
        add=["white_check_mark"], remove=["running"]
    )


def test_fun_options_refuses_a_mistyped_accepts() -> None:
    bad = {**TWO_SLOT, "accepts": "all"}
    with pytest.raises(ValueError, match="invalid surface: accepts"):
        fun_options(bad, ["tada"])  # type: ignore[arg-type]
