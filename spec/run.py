"""Python runner for the shared conformance suite in spec/cases/*.json.

Calls python/emojitap the same way spec/run.ts calls src/core.ts, and checks every
case's recorded "expect" against a live call. See references/contract.md for the
shapes; contract names are TypeScript, this mirrors them in snake_case
(status_ops, fun_ops, fun_options, react, status_map, deadline_ms).
"""

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CASES_DIR = ROOT / "spec" / "cases"

try:
    from emojitap import TapEvent, fun_ops, fun_options, react, status_ops
    from emojitap.deciders.keywords import keywords
except ImportError:
    print("SKIP: python/emojitap has no core module yet (status_ops/fun_ops/fun_options/react)")
    sys.exit(0)

# The real keywords decider, default kinds table, no text keywords: used by "decider":
# "keywords" fixtures so kind -> emoji resolution is pinned against the live decider
# instead of a stub that would hide drift between the two languages' kind tables.
REAL_KEYWORDS_DECIDER = keywords({})


class _Result(dict):
    """A decider answer, readable as either result["answer"] or result.answer."""

    def __getattr__(self, name):
        try:
            return self[name]
        except KeyError as exc:
            raise AttributeError(name) from exc


class _StubDecider:
    def __init__(self, result):
        self.name = "stub"
        self.limit = math.inf
        self.default_deadline_ms = 0
        self._result = _Result(result)
        self.calls = 0

    def decide(self, _req):
        self.calls += 1
        return self._result


def load_surface(ref):
    if isinstance(ref, str):
        with open(ROOT / "data" / "surfaces" / f"{ref}.json") as f:
            return json.load(f)
    return ref


def snake_opts(opts):
    if opts is None:
        return {}
    out = dict(opts)
    if "statusMap" in out:
        out["status_map"] = out.pop("statusMap")
    return out


def run_case(c):
    fn = c["fn"]
    args = c["args"]
    if fn == "statusOps":
        surface = load_surface(args["surface"])
        return status_ops(args["state"], args["current"], surface, **snake_opts(args.get("opts")))
    if fn == "funOps":
        surface = load_surface(args["surface"])
        return fun_ops(args["pick"], args["current"], surface, **snake_opts(args.get("opts")))
    if fn == "funOptions":
        surface = load_surface(args["surface"])
        return fun_options(surface, args["vocab"], **snake_opts(args.get("opts")))
    if fn == "react":
        cfg = dict(args["cfg"])
        cfg["surface"] = load_surface(cfg["surface"])
        cfg = snake_opts(cfg)
        if "deadlineMs" in cfg:
            cfg["deadline_ms"] = cfg.pop("deadlineMs")
        if c["decider"] == "keywords":
            table = c["args"].get("keywords")
            cfg["decider"] = keywords(table) if table else REAL_KEYWORDS_DECIDER
        elif c["decider"] is not None:
            cfg["decider"] = _StubDecider(c["decider"])
        result = react(TapEvent(**args["event"]), args["current"], **cfg)
        if "expectCalls" in c:
            return {"calls": cfg["decider"].calls}
        return result
    raise ValueError(f"unknown fn: {fn}")


def to_plain(value):
    """Normalizes dict/dataclass Ops-like return values to plain JSON-comparable data."""
    if isinstance(value, dict):
        return {k: to_plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [to_plain(v) for v in value]
    if hasattr(value, "add") and hasattr(value, "remove"):
        return {"add": to_plain(value.add), "remove": to_plain(value.remove)}
    return value


def main() -> int:
    files = sorted(p for p in CASES_DIR.glob("*.json"))
    failed = 0
    for path in files:
        c = json.loads(path.read_text())
        if "expectError" in c:
            try:
                actual = f"no error: {json.dumps(to_plain(run_case(c)))}"
            except ValueError as e:
                actual = str(e)
            if actual == c["expectError"]:
                print(f"ok   {c['name']}")
            else:
                failed += 1
                print(f"FAIL {c['name']}")
                print(f"  expect error: {c['expectError']}")
                print(f"  actual: {actual}")
            continue
        actual = to_plain(run_case(c))
        expect = {"calls": c["expectCalls"]} if "expectCalls" in c else c["expect"]
        if actual == expect:
            print(f"ok   {c['name']}")
        else:
            failed += 1
            print(f"FAIL {c['name']}")
            print(f"  expect: {json.dumps(expect)}")
            print(f"  actual: {json.dumps(actual)}")
    print(f"{len(files) - failed}/{len(files)} passed")
    return failed


if __name__ == "__main__":
    sys.exit(1 if main() > 0 else 0)
