import assert from "node:assert/strict";
import { test } from "node:test";
import { eventState, isAgent } from "../src/hook/events.ts";

test("isAgent accepts Claude Code and the five other supported agents only", () => {
  for (const agent of ["claude", "grok", "copilot", "cursor", "amp", "opencode"])
    assert.equal(isAgent(agent), true);
  for (const dropped of ["codex", "gemini", "windsurf", "cline"]) assert.equal(isAgent(dropped), false);
});

test("eventState maps Claude Code hook events to the right state", () => {
  assert.equal(eventState("claude", "SessionStart"), "queued");
  assert.equal(eventState("claude", "UserPromptSubmit"), "running");
  assert.equal(eventState("claude", "PreToolUse"), "running");
  assert.equal(eventState("claude", "PostToolUse"), "running");
  assert.equal(eventState("claude", "PostToolUseFailure"), "blocked");
  assert.equal(eventState("claude", "Notification"), "waiting_on_you");
  assert.equal(eventState("claude", "Stop"), "done");
  assert.equal(eventState("claude", "StopFailure"), "failed");
});

test("eventState maps an outcome carried as a field to its own state", () => {
  assert.equal(eventState("cursor", "stop:completed"), "done");
  assert.equal(eventState("cursor", "stop:aborted"), "stopped");
  assert.equal(eventState("cursor", "stop:error"), "failed");
  assert.equal(eventState("amp", "tool.result:error"), "blocked");
  assert.equal(eventState("amp", "agent.end:cancelled"), "stopped");
  assert.equal(eventState("opencode", "execute.after:error"), "blocked");
});

test("eventState never maps Amp's tool.call, whose handler would have to answer the approval", () => {
  assert.equal(eventState("amp", "tool.call"), undefined);
});

test("eventState returns undefined for an unmapped event, including SessionEnd and MessageDisplay", () => {
  assert.equal(eventState("claude", "SessionEnd"), undefined);
  assert.equal(eventState("claude", "MessageDisplay"), undefined);
  assert.equal(eventState("claude", "SomethingNew"), undefined);
});
