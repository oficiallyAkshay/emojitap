import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseSurface } from "../src/core.ts";
import { TERMINAL_SURFACE } from "../src/hook/status.ts";
import { surfaceNames } from "./surfaces.ts";

test("an empty surface file added under data/surfaces is found with no edit to a test list", () => {
  const dir = mkdtempSync(join(tmpdir(), "surfaces-"));
  try {
    writeFileSync(join(dir, "existing.json"), "{}");
    const before = surfaceNames(dir);
    const empty = {
      name: "newservice",
      accepts: [],
      status: Object.fromEntries(
        [
          "queued",
          "running",
          "waiting_on_you",
          "waiting_on_others",
          "blocked",
          "stopped",
          "failed",
          "done",
        ].map((s) => [s, null]),
      ),
      fun: false,
      slots: 1,
    };
    writeFileSync(join(dir, "newservice.json"), JSON.stringify(empty));
    const after = surfaceNames(dir);
    assert.deepEqual(after, [...before, "newservice"].sort());
    assert.equal(
      parseSurface(JSON.parse(readFileSync(join(dir, "newservice.json"), "utf8"))).name,
      "newservice",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the terminal surface is read from data/surfaces/terminal.json", () => {
  const file = JSON.parse(readFileSync(new URL("../data/surfaces/terminal.json", import.meta.url), "utf8"));
  assert.equal(TERMINAL_SURFACE.name, "terminal");
  assert.deepEqual(TERMINAL_SURFACE.status, file.status);
});
