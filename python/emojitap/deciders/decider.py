"""Decider: calls typesafe.ai's /v1/systemone choice endpoint directly, optionally in two
steps (a subgroup pick, then a pick narrowed to that subgroup) when there are more options
than one choice question can hold.

Request/response shape and endpoint confirmed against the live API on 2026-10-10 (see the
TypeScript port's test/fixtures/decider/single-choice-*.json, captured from that call): POST
{base_url}/v1/systemone, `Authorization: Bearer <key>`, body
`{state, questions: {pick: {type:"choice", instructions, criteria}}, model}`, response
`{model, answers: {pick: {type, choice, confidence, probabilities}}, usage}`.
"""

from __future__ import annotations

import json
import math
import re
import time
from dataclasses import dataclass, field
from typing import Literal

from ..data import load_json
from ..types import DecideRequest, DecideResult
from ._http import HttpError, HttpResult, HttpTimeout, Poster, post_json_with_deadline
from .prompt import RUBRIC

DEFAULT_BASE_URL = "https://api.typesafe.ai"

# The per-question option limit, shared through data/kinds.json.
DECIDER_MAX_OPTIONS: int = load_json("kinds.json")["decider"]["maxOptions"]

CallFailure = Literal["timeout", "error", "out_of_credit", "rejected"]

_DASH_OR_UNDERSCORE = re.compile(r"[-_]")


def _spaced(name: str) -> str:
    return _DASH_OR_UNDERSCORE.sub(" ", name)


def _numeric_entries(value: object) -> dict[str, float]:
    """Keeps only the finite numbers of a response's probability map; anything else is
    treated as no ranking at all.
    """
    if not isinstance(value, dict):
        return {}
    return {
        key: val
        for key, val in value.items()
        if isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(val)
    }


def _group_by_subgroup(options: list[str], subgroups: dict[str, str]) -> dict[str, list[str]]:
    groups: dict[str, list[str]] = {}
    for name in options:
        groups.setdefault(subgroups.get(name, "other"), []).append(name)
    return groups


def _describe_groups(groups: dict[str, list[str]]) -> dict[str, str]:
    """A subgroup's label alone ("objects", "computer") hides what it holds; naming every
    member lets the model judge a group by the things and actions in it.
    """
    return {
        group: f"{_spaced(group)}: {', '.join(_spaced(name) for name in names)}"
        for group, names in groups.items()
    }


def _shortlist(
    groups: dict[str, list[str]], choice: str, probabilities: dict[str, float], limit: int
) -> list[str]:
    """The second call's label set: every subgroup the model gave any probability, most
    likely first (the chosen one if no probabilities came back), filled up to the option
    limit.
    """
    ranked = sorted(
        (group for group, p in probabilities.items() if p > 0 and group in groups),
        key=lambda group: probabilities[group],
        reverse=True,
    )
    order = ranked or [choice]
    # keep is the model's way to say "none of these", so it stays whichever group is chosen.
    has_keep = any("keep" in names for names in groups.values())
    result: list[str] = []
    for group in order:
        result.extend(name for name in groups.get(group, []) if name != "keep")
    return [*result[: limit - 1], "keep"] if has_keep else result[:limit]


@dataclass
class ModelDecider:
    api_key: str | None = None
    base_url: str = DEFAULT_BASE_URL
    model: str | None = None  # left out of the request when unset, so the service picks its own
    subgroups: dict[str, str] = field(default_factory=dict)
    poster: Poster = post_json_with_deadline

    name: str = "decider"
    default_deadline_ms: float = 1000

    def _call_choice(
        self, state: str, instructions: str, criteria: dict[str, str | None], deadline_at: float
    ) -> tuple[str | None, dict[str, float], CallFailure | None]:
        remaining_s = deadline_at - time.monotonic()
        if remaining_s <= 0:
            return None, {}, "timeout"

        body = {
            "state": state,
            "questions": {
                "pick": {"type": "choice", "instructions": instructions, "criteria": criteria}
            },
        }
        if self.model:
            body["model"] = self.model
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Accept": "application/json",
            "Content-Type": "application/json",
        }
        result = self.poster(f"{self.base_url}/v1/systemone", body, headers, remaining_s)

        if isinstance(result, HttpTimeout):
            return None, {}, "timeout"
        if isinstance(result, HttpError):
            return None, {}, "error"
        assert isinstance(result, HttpResult)
        if result.status in (401, 403):
            return None, {}, "rejected"
        if result.status == 402:
            return None, {}, "out_of_credit"
        if not (200 <= result.status < 300):
            return None, {}, "error"

        try:
            data = json.loads(result.body)
            pick = data["answers"]["pick"]
            choice = pick["choice"]
        except (json.JSONDecodeError, UnicodeDecodeError, KeyError, TypeError):
            return None, {}, "error"
        if not isinstance(choice, str):
            return None, {}, "error"
        return choice, _numeric_entries(pick.get("probabilities")), None

    def decide(self, req: DecideRequest) -> DecideResult:
        if not self.api_key:
            return DecideResult(answer="keep", reason="error")
        deadline_at = time.monotonic() + req.deadline_ms / 1000

        labels = req.options
        if len(labels) > DECIDER_MAX_OPTIONS:
            groups = _group_by_subgroup(labels, self.subgroups)
            group_choice, probabilities, failure = self._call_choice(
                req.context,
                f"{RUBRIC} Pick the category holding that emoji.",
                _describe_groups(groups),
                deadline_at,
            )
            if failure is not None:
                return DecideResult(answer="keep", reason=failure)
            if group_choice not in groups:
                return DecideResult(answer="keep", reason="invalid")
            labels = _shortlist(groups, group_choice, probabilities, DECIDER_MAX_OPTIONS)

        criteria = dict.fromkeys(labels)
        choice, _probabilities, failure = self._call_choice(
            req.context, RUBRIC, criteria, deadline_at
        )
        if failure is not None:
            return DecideResult(answer="keep", reason=failure)
        if choice not in req.options:
            return DecideResult(answer="keep", reason="invalid")
        if choice == "keep":
            return DecideResult(answer="keep", reason="chosen")
        return DecideResult(answer=choice)


def decider(
    *,
    api_key: str | None = None,
    base_url: str = DEFAULT_BASE_URL,
    model: str | None = None,
    subgroups: dict[str, str] | None = None,
    poster: Poster | None = None,
) -> ModelDecider:
    return ModelDecider(
        api_key=api_key,
        base_url=base_url,
        model=model,
        subgroups=subgroups or {},
        poster=poster or post_json_with_deadline,
    )
