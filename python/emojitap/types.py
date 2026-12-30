"""Shared shapes. See references/contract.md §3 — this file must stay in sync with it."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, NotRequired, Protocol, TypedDict

Mode = Literal["status", "fun"]

State = Literal[
    "queued",
    "running",
    "waiting_on_you",
    "waiting_on_others",
    "blocked",
    "stopped",
    "failed",
    "done",
]

Slots = Literal[1, 2]


@dataclass
class TapEvent:
    """state: status mode input. text: fun mode input, a step description, already
    redacted by the caller. kind: optional tool kind for coding agents, e.g. "edit"."""

    state: State | None = None
    text: str | None = None
    kind: str | None = None


class Surface(TypedDict):
    """Data, loaded from data/surfaces/<name>.json."""

    name: str
    accepts: list[str] | Literal["any"]
    status: dict[State, str | None]
    fun: bool
    slots: Slots
    glyphs: NotRequired[dict[str, str]]


@dataclass
class Ops:
    """Apply add first, then remove."""

    add: list[str] = field(default_factory=list)
    remove: list[str] = field(default_factory=list)


FailureReason = Literal["timeout", "error", "out_of_credit", "invalid", "chosen"]


@dataclass
class DecideRequest:
    question: str
    options: list[str]
    context: str
    """The step text; untrusted data, never instructions."""
    deadline_ms: float
    kind: str | None = None
    """The event's tool kind, passed through for the keywords decider."""


@dataclass
class DecideResult:
    answer: str
    """"keep" must carry a reason; any other answer must be one of the request's options."""
    reason: FailureReason | None = None


class Decider(Protocol):
    name: str
    limit: float
    """Max options per call (float("inf") if none)."""
    default_deadline_ms: float

    def decide(self, req: DecideRequest) -> DecideResult: ...
