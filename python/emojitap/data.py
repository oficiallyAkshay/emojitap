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


def load_surface(name: str) -> Surface:
    return load_json("surfaces", f"{name}.json")
