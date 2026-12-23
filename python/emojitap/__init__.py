"""emojitap: emoji reactions that track what your agent is doing."""

from . import data
from .core import FUN_QUESTION, fun_ops, fun_options, react, status_ops
from .deciders import decider, keywords, openai_style
from .types import Decider, DecideRequest, DecideResult, Mode, Ops, State, Surface, TapEvent

__version__ = "0.1.0"

__all__ = [
    "FUN_QUESTION",
    "DecideRequest",
    "DecideResult",
    "Decider",
    "Mode",
    "Ops",
    "State",
    "Surface",
    "TapEvent",
    "data",
    "decider",
    "fun_ops",
    "fun_options",
    "keywords",
    "openai_style",
    "react",
    "status_ops",
]
