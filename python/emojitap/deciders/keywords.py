"""Keyword + tool-kind decider: no network or model call, deterministic."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ..data import load_json
from ..types import DecideRequest, DecideResult

# The step-kind tables, shared with the TypeScript decider through data/kinds.json: kind ->
# emoji name, and shell program name -> the kind a dedicated tool call would carry.
_KINDS = load_json("kinds.json")
KIND_GLYPHS: dict[str, str] = _KINDS["glyphs"]
SHELL_PROGRAM_KINDS: dict[str, str] = _KINDS["programs"]

# Default kind -> emoji for coding-agent steps, keyed either by the bare kind (from a
# dedicated tool, e.g. "edit") or by "shell:<program>" (the hook's step-kind format, from
# a Bash call) so the keywords decider's exact-match lookup below resolves both the same
# way.
DEFAULT_KINDS: dict[str, str] = {
    **KIND_GLYPHS,
    **{f"shell:{program}": KIND_GLYPHS[kind] for program, kind in SHELL_PROGRAM_KINDS.items()},
}


def _contains_whole_word(text: str, phrase: str) -> bool:
    word = phrase.lower()
    # \b only holds next to a word character, so a keyword that starts or ends with a
    # symbol ("a+", "on!") gets it only on the sides that are word characters.
    start = r"\b" if re.match(r"\w", word) else ""
    end = r"\b" if re.search(r"\w$", word) else ""
    return re.search(f"{start}{re.escape(word)}{end}", text) is not None


def _lookup_kind(kinds: dict[str, str], kind: str) -> str | None:
    """A kind lookup matches the full string first ("shell:npm"), then the part before a
    colon ("shell"), since kinds carry an optional subtype.
    """
    if kind in kinds:
        return kinds[kind]
    base = kind.split(":", 1)[0]
    return kinds.get(base)


@dataclass
class KeywordsDecider:
    keyword_table: dict[str, list[str]]
    kinds: dict[str, str] = field(default_factory=lambda: dict(DEFAULT_KINDS))

    name: str = "keywords"
    limit: float = float("inf")
    default_deadline_ms: float = 0

    def decide(self, req: DecideRequest) -> DecideResult:
        if req.kind is not None:
            by_kind = _lookup_kind(self.kinds, req.kind)
            if by_kind is not None and by_kind in req.options:
                return DecideResult(answer=by_kind)

        text = req.context.lower()
        for name in req.options:
            triggers = self.keyword_table.get(name)
            if not triggers:
                continue
            if any(_contains_whole_word(text, word) for word in triggers):
                return DecideResult(answer=name)

        return DecideResult(answer="keep", reason="chosen")


def keywords(
    keyword_table: dict[str, list[str]], *, kinds: dict[str, str] | None = None
) -> KeywordsDecider:
    return KeywordsDecider(
        keyword_table=keyword_table, kinds=kinds if kinds is not None else dict(DEFAULT_KINDS)
    )
