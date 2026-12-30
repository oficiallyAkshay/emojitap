"""Loads emojitap's data files (the emoji vocabulary, surfaces, look-alikes, glyphs,
subgroups). A wheel ships them at emojitap/data/ (pyproject.toml force-includes the repo's
data/ directory there); running from a checkout, they live three directories up from this
file instead, at the repo root. Each loader tries the wheel location through
importlib.resources first and falls back to the checkout path.
"""

from __future__ import annotations

import json
from importlib import resources
from pathlib import Path
from typing import Any

from .types import Surface

_CHECKOUT_DATA_DIR = Path(__file__).resolve().parents[2] / "data"


def _read(*parts: str) -> str:
    installed = resources.files("emojitap").joinpath("data", *parts)
    if installed.is_file():
        return installed.read_text(encoding="utf-8")
    return _CHECKOUT_DATA_DIR.joinpath(*parts).read_text(encoding="utf-8")


def load_json(*parts: str) -> Any:
    """Reads and parses one data file, e.g. load_json("surfaces", "slack.json")."""
    return json.loads(_read(*parts))


def load_vocab_names() -> list[str]:
    """The popularity-ordered fun vocabulary, already filtered (see data/vocab.json)."""
    return load_json("vocab.json")["names"]


def load_glyphs() -> dict[str, str]:
    """Name -> emoji character."""
    return load_json("glyphs.json")["glyphs"]


def load_subgroups() -> dict[str, str]:
    """Name -> Emojibase subgroup, for the decider's two-step pick."""
    return load_json("subgroups.json")["subgroups"]


def load_lookalikes() -> list[str]:
    """Names reserved for status use, to fold into a caller's fun-mode exclude list."""
    return load_json("lookalikes.json")["names"]


_STATES = (
    "queued",
    "running",
    "waiting_on_you",
    "waiting_on_others",
    "blocked",
    "stopped",
    "failed",
    "done",
)


def parse_surface(value: Any) -> Surface:
    """Checks a parsed Surface file and returns it; raises ValueError naming the first fault."""

    def fail(why: str) -> ValueError:
        return ValueError(f"invalid surface: {why}")

    def is_str_list(v: Any) -> bool:
        return isinstance(v, list) and all(isinstance(x, str) for x in v)

    if not isinstance(value, dict):
        raise fail("not an object")
    if not isinstance(value.get("name"), str) or value["name"] == "":
        raise fail("name must be a non-empty string")
    if value.get("accepts") != "any" and not is_str_list(value.get("accepts")):
        raise fail('accepts must be "any" or a list of names')
    status = value.get("status")
    if not isinstance(status, dict):
        raise fail("status must be an object")
    for state in _STATES:
        entry = status.get(state)
        if entry is not None and not isinstance(entry, str):
            raise fail(f"status.{state} must be a name or null")
    if not isinstance(value.get("fun"), bool):
        raise fail("fun must be a boolean")
    slots = value.get("slots")
    if isinstance(slots, bool) or slots not in (1, 2):
        raise fail("slots must be 1 or 2")
    if "glyphs" in value:
        glyphs = value["glyphs"]
        if not isinstance(glyphs, dict) or not all(isinstance(x, str) for x in glyphs.values()):
            raise fail("glyphs must map names to strings")
    return value  # type: ignore[return-value]


def load_surface(name: str) -> Surface:
    return parse_surface(load_json("surfaces", f"{name}.json"))
