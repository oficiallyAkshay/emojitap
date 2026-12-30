import json
from pathlib import Path

import pytest
from emojitap.deciders.keywords import keywords
from emojitap.types import DecideRequest, DecideResult

ROOT = Path(__file__).resolve().parent.parent
CASES = json.loads((ROOT / "spec" / "keyword-agreement.json").read_text())["cases"]
OPTIONS = list(json.loads((ROOT / "data" / "kinds.json").read_text())["glyphs"].values())


@pytest.mark.parametrize("case", CASES, ids=lambda c: f"{c['tool']}-{c['kind']}")
def test_kind_gives_the_emoji_the_shared_fixture_names(case: dict) -> None:
    req = DecideRequest(
        question="pick", options=OPTIONS, context="", deadline_ms=1, kind=case["kind"]
    )
    assert keywords({}).decide(req) == DecideResult(answer=case["emoji"])
