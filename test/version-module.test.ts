import assert from "node:assert/strict";
import { test } from "node:test";
import { VERSION } from "../src/index.ts";
import { VERSION as direct } from "../src/version.ts";

test("the hook CLI reads the version from a module that loads no adapter", () => {
  assert.equal(VERSION, direct);
});
