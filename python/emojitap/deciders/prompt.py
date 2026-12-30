"""Shared rubric text for model-backed deciders (decider.py, openai_style.py). The text lives in
data/kinds.json, shared with the TypeScript deciders and the mod.
"""

from __future__ import annotations

from ..data import load_json

RUBRIC: str = load_json("kinds.json")["decider"]["rubric"]
