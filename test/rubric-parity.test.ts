import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEADLINE_MS, MAX_OPTIONS, RUBRIC as MOD_RUBRIC } from "../mods/emojitap/hooks/constants.ts";
import { DECIDER_MAX_OPTIONS } from "../src/deciders/decider.ts";
import { RUBRIC } from "../src/deciders/prompt.ts";

// data/kinds.json owns the rubric text and the option limit. Every copy must equal it.
const { decider } = JSON.parse(readFileSync(new URL("../data/kinds.json", import.meta.url), "utf8"));

test("the TypeScript deciders use the rubric and limit of data/kinds.json", () => {
  assert.equal(RUBRIC, decider.rubric);
  assert.equal(DECIDER_MAX_OPTIONS, decider.maxOptions);
});

test("the mod's generated constants match data/kinds.json", () => {
  assert.equal(MOD_RUBRIC, decider.rubric);
  assert.equal(MAX_OPTIONS, decider.maxOptions);
  assert.ok(DEADLINE_MS > 0);
});

test("the Python deciders use the rubric and limit of data/kinds.json", () => {
  const out = execFileSync(
    "python3",
    [
      "-I",
      "-c",
      "import json,sys; sys.path.insert(0,'python'); " +
        "from emojitap.deciders.prompt import RUBRIC; from emojitap.deciders.decider import DECIDER_MAX_OPTIONS; " +
        "print(json.dumps([RUBRIC, DECIDER_MAX_OPTIONS]))",
    ],
    { cwd: new URL("..", import.meta.url), encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(out), [decider.rubric, decider.maxOptions]);
});
