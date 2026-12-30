"""Pure diff logic for turning an event into add/remove reactions. No file, clock or
network access lives here — surfaces, vocab and the decider are all passed in by the
caller.

`current` is assumed to already be the bot's own reactions (the adapter filters out any
reaction a human left); core never distinguishes a human's emoji from its own.
"""

from __future__ import annotations

from .types import Decider, DecideRequest, DecideResult, Mode, Ops, Slots, State, Surface, TapEvent

TERMINAL_STATES: frozenset[State] = frozenset({"done", "failed", "stopped"})


def _merge_status_map(
    surface: Surface, override: dict[State, str | None] | None
) -> dict[State, str | None]:
    merged = dict(surface["status"])
    if override:
        merged.update(override)
    return merged


def _status_emoji_set(status_map: dict[State, str | None]) -> set[str]:
    return {emoji for emoji in status_map.values() if emoji is not None}


def _check_entry(
    surface: Surface, slots: Slots | None, status_map: dict[State, str | None] | None
) -> None:
    """Refuses a Surface or slot count a caller hands to react(): slots other than 1 or 2, or
    a status emoji (the surface's or the caller's override) that the surface does not accept.
    Raises ValueError naming the first fault.
    """
    surface_slots = surface["slots"]
    for value in (surface_slots, slots):
        if value is not None and (isinstance(value, bool) or value not in (1, 2)):
            raise ValueError("invalid surface: slots must be 1 or 2")
    accepts = surface["accepts"]
    if accepts == "any":
        return
    for emoji in sorted(_status_emoji_set(_merge_status_map(surface, status_map))):
        if emoji not in accepts:
            raise ValueError(f'invalid surface: status emoji "{emoji}" is not in accepts')


def status_ops(
    state: State,
    current: list[str],
    surface: Surface,
    *,
    slots: Slots | None = None,
    status_map: dict[State, str | None] | None = None,
) -> Ops:
    """The only status emoji left on the message is the table's emoji for `state`; a state
    mapped to None removes the old one and adds nothing. On a surface with one slot, a status
    change also displaces whatever fun pick occupies that slot, since there is nowhere else to
    show it. On a surface with two slots, that only happens for the terminal states
    (done/failed/stopped), which clear the fun slot outright.
    """
    slots = slots if slots is not None else surface["slots"]
    merged_map = _merge_status_map(surface, status_map)
    status_emoji = _status_emoji_set(merged_map)
    target = merged_map.get(state)
    clears_other_slot = slots == 1 or state in TERMINAL_STATES

    add = [target] if target is not None and target not in current else []
    remove = [
        emoji
        for emoji in current
        if emoji != target and (clears_other_slot or emoji in status_emoji)
    ]
    return Ops(add=add, remove=remove)


def fun_ops(
    pick: str | None,
    current: list[str],
    surface: Surface,
    *,
    slots: Slots | None = None,
    status_map: dict[State, str | None] | None = None,
    exclude: list[str] | None = None,
) -> Ops:
    """Applies a chosen fun pick (or clears to nothing when `pick` is None). A pick that turns
    out to be a status emoji or on the exclude list is treated as None — fun_ops never trusts a
    pick blindly, even if the caller skipped fun_options. On a surface with two slots, only the
    fun bucket (whatever in `current` isn't a status emoji) is touched; on one slot, the pick
    replaces whatever is there, status emoji included.
    """
    slots = slots if slots is not None else surface["slots"]
    merged_map = _merge_status_map(surface, status_map)
    status_emoji = _status_emoji_set(merged_map)
    excluded = set(exclude or [])

    safe_pick = (
        pick if pick is not None and pick not in status_emoji and pick not in excluded else None
    )
    if safe_pick is None:
        return Ops(add=[], remove=[])

    add = [] if safe_pick in current else [safe_pick]
    if slots == 1:
        return Ops(add=add, remove=[emoji for emoji in current if emoji != safe_pick])
    fun_bucket = [emoji for emoji in current if emoji not in status_emoji]
    return Ops(add=add, remove=[emoji for emoji in fun_bucket if emoji != safe_pick])


def fun_options(
    surface: Surface,
    vocab: list[str],
    *,
    status_map: dict[State, str | None] | None = None,
    exclude: list[str] | None = None,
    glyphs: dict[str, str] | None = None,
) -> list[str]:
    """The vocabulary a decider may choose from: never a status emoji, never on the caller's
    exclude list (look-alikes included — the caller folds the look-alike list into exclude
    before calling, since core never reads data/lookalikes.json itself), and narrowed to what
    the surface accepts. A surface with fun=False offers nothing — its whole usable set belongs
    to status.
    """
    accepts = surface["accepts"]
    if accepts != "any" and not (
        isinstance(accepts, list) and all(isinstance(x, str) for x in accepts)
    ):
        raise ValueError('invalid surface: accepts must be "any" or a list of names')
    if not surface["fun"]:
        return []

    merged_map = _merge_status_map(surface, status_map)
    status_emoji = _status_emoji_set(merged_map)
    excluded = set(exclude or [])
    glyph_map = {**(surface.get("glyphs") or {}), **(glyphs or {})}
    status_glyphs = {glyph_map[n] for n in status_emoji if glyph_map.get(n)}
    pool = [
        name
        for name in vocab
        if name not in status_emoji
        and name not in excluded
        and not (glyph_map.get(name) and glyph_map[name] in status_glyphs)
    ]

    if accepts == "any":
        return pool
    accepts_set = set(accepts)
    return [name for name in pool if name in accepts_set]


FUN_QUESTION = "Which reaction fits this step?"


def _ask_decider(
    decider: Decider, options: list[str], context: str, deadline_ms: float, kind: str | None
) -> DecideResult:
    try:
        return decider.decide(
            DecideRequest(
                question=FUN_QUESTION,
                options=options,
                context=context,
                deadline_ms=deadline_ms,
                kind=kind,
            )
        )
    except Exception:  # noqa: BLE001 - a caller-supplied decider may raise anything; never propagate it
        return DecideResult(answer="keep", reason="error")


def react(
    event: TapEvent,
    current: list[str],
    *,
    surface: Surface,
    mode: Mode,
    decider: Decider | None = None,
    vocab: list[str] | None = None,
    slots: Slots | None = None,
    status_map: dict[State, str | None] | None = None,
    exclude: list[str] | None = None,
    deadline_ms: float | None = None,
) -> Ops:
    """For status mode, a thin wrapper over status_ops. For fun mode, asks the decider to
    choose from fun_options (plus "keep" when a fun pick is already showing), then applies the
    answer through fun_ops — any answer outside those options, including a thrown error or a
    timeout, becomes keep (no change).

    Synchronous: a decider's `decide` may block (a model-backed decider enforces its own
    deadline internally). Call this from a thread when used inside `asyncio` code, e.g.
    `await asyncio.to_thread(react, event, current, surface=surface, mode=mode)`.
    """
    _check_entry(surface, slots, status_map)
    if mode == "status":
        if event.state is None:
            return Ops(add=[], remove=[])
        return status_ops(event.state, current, surface, slots=slots, status_map=status_map)

    if decider is None:
        return fun_ops(None, current, surface, slots=slots, status_map=status_map, exclude=exclude)

    merged_map = _merge_status_map(surface, status_map)
    status_emoji = _status_emoji_set(merged_map)
    has_fun_pick = any(emoji not in status_emoji for emoji in current)

    options = fun_options(surface, vocab or [], status_map=status_map, exclude=exclude)
    if not options:
        return fun_ops(None, current, surface, slots=slots, status_map=status_map, exclude=exclude)
    if has_fun_pick:
        options = [*options, "keep"]

    resolved_deadline_ms = deadline_ms if deadline_ms is not None else decider.default_deadline_ms
    result = _ask_decider(decider, options, event.text or "", resolved_deadline_ms, event.kind)

    pick = result.answer if result.answer != "keep" and result.answer in options else None
    return fun_ops(pick, current, surface, slots=slots, status_map=status_map, exclude=exclude)
