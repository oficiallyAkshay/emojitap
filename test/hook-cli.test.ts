import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { handleMessageDisplay, main, runHook, runPick, runStatusline } from "../src/hook/cli.ts";
import { acquirePickLock, writeSessionState } from "../src/hook/session-state.ts";
import { useTempCache } from "./temp-cache.ts";

// A fixture data directory standing in for data/vocab.json and data/glyphs.json (owned by
// the vocab track, not yet published): one glyph per terminal-status name plus one per
// deciders/keywords.ts DEFAULT_KINDS name, so funOptions() and the keywords decider's
// kind lookup both have something real to resolve.
const GLYPHS: Record<string, string> = {
  hourglass_flowing_sand: "⏳",
  gear: "⚙️",
  raised_hand: "✋",
  hourglass: "⌛",
  construction: "🚧",
  octagonal_sign: "🛑",
  x: "❌",
  checkered_flag: "🏁",
  book: "📖",
  pencil2: "✏️",
  memo: "📝",
  computer: "💻",
  test_tube: "🧪",
  mag: "🔍",
  open_file_folder: "📂",
  globe_with_meridians: "🌐",
  twisted_rightwards_arrows: "🔀",
  package: "📦",
  thinking_face: "🤔",
  busts_in_silhouette: "👥",
  clipboard: "📋️",
};
const VOCAB_NAMES = Object.keys(GLYPHS);

let dataDir: string;
let cacheRoot: string;
let tempCache: Awaited<ReturnType<typeof useTempCache>>;
let originalUrl: string | undefined;
let originalModel: string | undefined;
let originalDecider: string | undefined;
let originalFetch: typeof fetch;

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(os.tmpdir(), "emojitap-data-"));
  // data/glyphs.json wraps the map as { count, glyphs }; match that shape here so this
  // fixture can't drift from what loadGlyphs() actually reads off disk.
  await writeFile(
    path.join(dataDir, "glyphs.json"),
    JSON.stringify({ count: Object.keys(GLYPHS).length, glyphs: GLYPHS }),
  );
  await writeFile(
    path.join(dataDir, "vocab.json"),
    JSON.stringify({ source: "fixture", rows: [], names: VOCAB_NAMES }),
  );

  tempCache = await useTempCache();
  cacheRoot = tempCache.root;

  originalDecider = process.env.EMOJITAP_DECIDER;
  originalFetch = globalThis.fetch;
  originalUrl = process.env.EMOJITAP_DECIDER_URL;
  originalModel = process.env.EMOJITAP_DECIDER_MODEL;
  process.env.EMOJITAP_DECIDER_URL = "http://localhost:9/v1";
  process.env.EMOJITAP_DECIDER_MODEL = "stub";
});

afterEach(async () => {
  if (originalDecider === undefined) delete process.env.EMOJITAP_DECIDER;
  else process.env.EMOJITAP_DECIDER = originalDecider;
  globalThis.fetch = originalFetch;
  if (originalUrl === undefined) delete process.env.EMOJITAP_DECIDER_URL;
  else process.env.EMOJITAP_DECIDER_URL = originalUrl;
  if (originalModel === undefined) delete process.env.EMOJITAP_DECIDER_MODEL;
  else process.env.EMOJITAP_DECIDER_MODEL = originalModel;
  await rm(dataDir, { recursive: true, force: true });
  await tempCache.restore();
});

test("runHook claude: SessionStart sets the queued title via terminalSequence", async () => {
  const { code, output } = await runHook(
    "claude",
    JSON.stringify({ hook_event_name: "SessionStart" }),
    dataDir,
  );
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(output), { terminalSequence: "\u001b]0;⏳ queued\u0007" });
});

test("runHook claude: PostToolUseFailure sets the blocked title", async () => {
  const { output } = await runHook(
    "claude",
    JSON.stringify({ hook_event_name: "PostToolUseFailure" }),
    dataDir,
  );
  assert.deepEqual(JSON.parse(output), { terminalSequence: "\u001b]0;🚧 blocked\u0007" });
});

test("runHook claude: PostToolUseFailure still seeds a pick — a failed command has still finished", async () => {
  // Confirmed live (2026-10-11): "ls /definitely/not/here" fails, Claude Code fires
  // PostToolUseFailure rather than PostToolUse, and before this test's fix the reply
  // about the failure got no prefix at all instead of the folder glyph.
  const sessionId = "failed-ls";
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUseFailure",
      session_id: sessionId,
      tool_name: "Bash",
      tool_input: { command: "ls /definitely/not/here" },
    }),
    dataDir,
  );
  const display = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: "That path doesn't exist.",
  });
  assert.deepEqual(display, {
    hookSpecificOutput: {
      hookEventName: "MessageDisplay",
      displayContent: "📂 That path doesn't exist.",
    },
  });
});

test("handleMessageDisplay puts a first chunk that opens a markdown block on its own line", async () => {
  const chunks = ["# Title", "- item", "> quote", "1. step", "```js\ncode\n```"];
  for (const [i, chunk] of chunks.entries()) {
    const sessionId = `md-block-${i}`;
    await runHook(
      "claude",
      JSON.stringify({
        hook_event_name: "PostToolUseFailure",
        session_id: sessionId,
        tool_name: "Bash",
        tool_input: { command: "ls /nowhere" },
      }),
      dataDir,
    );
    const display = await handleMessageDisplay(sessionId, {
      message_id: "m1",
      session_id: sessionId,
      delta: chunk,
    });
    assert.deepEqual(display, {
      hookSpecificOutput: { hookEventName: "MessageDisplay", displayContent: `📂\n${chunk}` },
    });
  }
});

test("runHook claude: an event with no mapped state no-ops", async () => {
  const { output } = await runHook("claude", JSON.stringify({ hook_event_name: "Setup" }), dataDir);
  assert.deepEqual(JSON.parse(output), {});
});

test("runHook claude: a status name missing its glyph prints no prefix, never a shortcode", async () => {
  const bareDataDir = await mkdtemp(path.join(os.tmpdir(), "emojitap-data-bare-"));
  await writeFile(path.join(bareDataDir, "glyphs.json"), JSON.stringify({ count: 0, glyphs: {} }));
  const { output } = await runHook(
    "claude",
    JSON.stringify({ hook_event_name: "SessionStart" }),
    bareDataDir,
  );
  assert.deepEqual(JSON.parse(output), {});
  await rm(bareDataDir, { recursive: true, force: true });
});

test("runHook: an unknown agent fails without touching stdout", async () => {
  const { code, output } = await runHook("codex", "{}", dataDir);
  assert.equal(code, 1);
  assert.equal(output, "");
});

test("handleMessageDisplay shows no prefix before any tool has run, and passes a later chunk through", async () => {
  const sessionId = "display-session";
  const first = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: "Reading the file now.",
  });
  // No tool has run yet this session: confirmed live (2026-10-11), a reply before any
  // tool call in the turn must show no glyph, not the generic "running" one.
  assert.deepEqual(first, {});

  // Same message_id again (a later chunk of the same reply): passes through untouched.
  const chunk = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: " Done.",
  });
  assert.deepEqual(chunk, {});
});

test("handleMessageDisplay shows no prefix for every message of a turn when no tool ever ran", async () => {
  // A single turn's chat messages all share one prompt_id in Claude Code's real
  // MessageDisplay payload (test/fixtures/hook/message-display-turn.json, captured
  // from a live claude -p run); only message_id changes per message. This also covers
  // the gating-on-prompt_id bug this test used to guard against (it would prefix the
  // first message and silently drop every later one) since every call here must
  // reach the no-prefix branch independently, not short-circuit on a stale id.
  const sessionId = "display-session-multi";
  for (const n of [1, 2, 3]) {
    const result = await handleMessageDisplay(sessionId, {
      prompt_id: "shared-prompt",
      message_id: `m${n}`,
      session_id: sessionId,
      delta: `step ${n}`,
    });
    assert.deepEqual(result, {});
  }
});

test("handleMessageDisplay reads the real chunk field, captured from a live claude -p run", async () => {
  const payload = JSON.parse(
    await readFile(new URL("./fixtures/hook/message-display-payload.json", import.meta.url), "utf8"),
  ) as Record<string, unknown>;
  const sessionId = payload.session_id as string;
  // A prior tool call so this reply has a pick to show; otherwise the delta field
  // under test here would be masked by the no-tool-yet no-prefix behavior.
  await runHook(
    "claude",
    JSON.stringify({ hook_event_name: "PostToolUse", session_id: sessionId, tool_name: "Read" }),
    dataDir,
  );
  const result = await handleMessageDisplay(sessionId, payload);
  assert.equal(
    (result as { hookSpecificOutput?: { displayContent?: string } }).hookSpecificOutput?.displayContent,
    `📖 ${payload.delta}`,
  );
});

test("handleMessageDisplay no-ops when the delta field is absent", async () => {
  const result = await handleMessageDisplay("display-unknown", {
    prompt_id: "p1",
    session_id: "display-unknown",
    some_other_field: "hi",
  });
  assert.deepEqual(result, {});
});

test("runHook claude: SessionEnd clears the session's cache", async () => {
  const sessionId = "end-session";
  await runHook(
    "claude",
    JSON.stringify({ hook_event_name: "SessionStart", session_id: sessionId }),
    dataDir,
  );
  await runHook("claude", JSON.stringify({ hook_event_name: "SessionEnd", session_id: sessionId }), dataDir);

  const emojitapDir = path.join(cacheRoot, "emojitap");
  const entries = await readdir(emojitapDir).catch(() => []);
  assert.deepEqual(entries, []);
});

test("runHook claude: SessionStart removes only session files older than 7 days", async () => {
  await writeSessionState("old-session", { lastPick: { name: "a", glyph: "x", label: "a" } });
  await writeSessionState("fresh-session", { lastPick: { name: "a", glyph: "x", label: "a" } });
  const dir = path.join(cacheRoot, "emojitap");
  const files = (await readdir(dir)).filter((n) => n.endsWith(".json"));
  assert.equal(files.length, 2);
  const eightDays = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  const oldFile = files.find(
    (n) => n === `${crypto.createHash("sha256").update("old-session").digest("hex")}.json`,
  );
  assert.ok(oldFile);
  await utimes(path.join(dir, oldFile), eightDays, eightDays);

  await runHook("claude", JSON.stringify({ hook_event_name: "SessionStart", session_id: "new" }), dataDir);

  const left = (await readdir(dir)).filter((n) => n.endsWith(".json"));
  assert.equal(left.length, 2);
  assert.ok(!left.includes(oldFile));
});

test("the synchronous hook never touches the network, even with a model decider selected", async () => {
  process.env.EMOJITAP_DECIDER = "openai-style";
  globalThis.fetch = (() => {
    throw new Error("the sync hook must never call fetch");
  }) as typeof fetch;

  for (const eventName of ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]) {
    const { code } = await runHook("claude", JSON.stringify({ hook_event_name: eventName }), dataDir);
    assert.equal(code, 0);
  }
  await handleMessageDisplay("net-session", { prompt_id: "p1", delta: "hi" });
});

test("runPick no-ops for the default keywords decider: runHook's PostToolUse fast path already seeded it", async () => {
  const sessionId = "pick-session-default";
  const { output } = await runPick(
    JSON.stringify({ session_id: sessionId, tool_name: "Bash", tool_input: { command: "npm test" } }),
    dataDir,
  );
  assert.equal(output, "");

  // Nothing was written: with no prior PostToolUse call, there is no pick to show yet,
  // so the reply gets no prefix at all.
  const display = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: "Running the suite.",
  });
  assert.deepEqual(display, {});
});

test("runPick still decides and caches for a configured network decider", async () => {
  process.env.EMOJITAP_DECIDER = "openai-style";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: "computer" }) } }] }),
      { status: 200 },
    )) as typeof fetch;

  const sessionId = "pick-session-network";
  await startSession(sessionId);
  const { output } = await runPick(
    JSON.stringify({ session_id: sessionId, tool_name: "Bash", tool_input: { command: "npm test" } }),
    dataDir,
  );
  assert.equal(output, "");

  const display = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: "Running the suite.",
  });
  assert.deepEqual(display, {
    hookSpecificOutput: { hookEventName: "MessageDisplay", displayContent: "💻 Running the suite." },
  });
});

test("runPick with print writes the pick and prints it as one line of JSON", async () => {
  process.env.EMOJITAP_DECIDER = "openai-style";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: "test_tube" }) } }] }),
      {
        status: 200,
      },
    )) as typeof fetch;

  const sessionId = "pick-print";
  await startSession(sessionId);
  const input = JSON.stringify({
    session_id: sessionId,
    tool_name: "Bash",
    tool_input: { command: "npm test" },
  });
  const { code, output } = await runPick(input, dataDir, true);
  assert.equal(code, 0);
  assert.ok(output.endsWith("\n") && !output.trimEnd().includes("\n"), "one line");
  assert.deepEqual(JSON.parse(output), { name: "test_tube", glyph: "🧪", label: "running npm" });

  // The session file holds the same pick, as a pick without print would leave it.
  const { output: line } = await runStatusline(JSON.stringify({ session_id: sessionId }), dataDir);
  assert.equal(line, "🧪 running npm");
});

test("runPick with print prints nothing when there is no model pick to show", async () => {
  const input = (sessionId: string) =>
    JSON.stringify({ session_id: sessionId, tool_name: "Bash", tool_input: { command: "npm test" } });
  // The keywords decider: the caller already has this pick.
  assert.equal((await runPick(input("print-default"), dataDir, true)).output, "");

  process.env.EMOJITAP_DECIDER = "openai-style";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: "keep" }) } }] }),
      {
        status: 200,
      },
    )) as typeof fetch;
  // A keep: there is no pick to swap in.
  assert.equal((await runPick(input("print-keep"), dataDir, true)).output, "");
});

test("`emojitap pick --print` prints the model's pick from the command line", async () => {
  // The real vocabulary is longer than one request can offer, so the stand-in answers with
  // the first option it is offered rather than a fixed one.
  let answered = "";
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const offered: string[] = JSON.parse(raw).response_format.json_schema.schema.properties.answer.enum;
      answered = offered.find((name) => name !== "keep") ?? "";
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: answered }) } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    const cli = fileURLToPath(new URL("../src/hook/cli.ts", import.meta.url));
    const env = {
      ...process.env,
      EMOJITAP_DECIDER: "openai-style",
      EMOJITAP_DECIDER_URL: `http://127.0.0.1:${port}/v1/chat/completions`,
      EMOJITAP_DECIDER_MODEL: "stand-in",
    };
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        process.execPath,
        ["--experimental-strip-types", "--no-warnings", cli, "pick", "--print"],
        { env },
        (err, out) => (err ? reject(err) : resolve(out)),
      );
      child.stdin?.end(
        JSON.stringify({ session_id: "cli-print", tool_name: "Bash", tool_input: { command: "pytest" } }),
      );
    });
    const printed = JSON.parse(stdout);
    assert.ok(answered);
    assert.equal(printed.name, answered);
    assert.equal(printed.label, "running pytest");
    assert.ok(printed.glyph);
  } finally {
    server.close();
  }
});

test("two picks for one tool call ask the model once, and both get its pick", async () => {
  // hooks.json's async `pick` and the mod's `pick --print` run for the same call when both
  // plugins are installed; the one that waits must still hand the mod the model's pick.
  process.env.EMOJITAP_DECIDER = "openai-style";
  let asked = 0;
  globalThis.fetch = (async () => {
    asked++;
    await new Promise((resolve) => setTimeout(resolve, 50));
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: "test_tube" }) } }] }),
    );
  }) as typeof fetch;

  const sessionId = "pick-race";
  await startSession(sessionId);
  const input = JSON.stringify({
    session_id: sessionId,
    tool_use_id: "toolu_1",
    tool_name: "Bash",
    tool_input: { command: "pytest" },
  });
  const [hookPick, modPick] = await Promise.all([runPick(input, dataDir), runPick(input, dataDir, true)]);
  assert.equal(asked, 1);
  assert.equal(hookPick.output, "");
  assert.deepEqual(JSON.parse(modPick.output), { name: "test_tube", glyph: "🧪", label: "running pytest" });
});

test("parallel calls on one step ask the model once, and two steps once each", async () => {
  process.env.EMOJITAP_DECIDER = "openai-style";
  let asked = 0;
  globalThis.fetch = (async () => {
    asked++;
    await new Promise((resolve) => setTimeout(resolve, 50));
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: "computer" }) } }] }),
    );
  }) as typeof fetch;

  const sessionId = "pick-parallel";
  await startSession(sessionId);
  const input = (call: string, command: string) =>
    JSON.stringify({ session_id: sessionId, tool_use_id: call, tool_name: "Bash", tool_input: { command } });
  const outputs = await Promise.all([
    runPick(input("a", "sleep 1"), dataDir, true),
    runPick(input("b", "sleep 2"), dataDir, true),
    runPick(input("c", "ls"), dataDir, true),
  ]);
  assert.equal(asked, 2);
  for (const { output } of outputs) assert.equal(JSON.parse(output).name, "computer");
});

test("a pick whose earlier holder died is decided, not skipped", async () => {
  process.env.EMOJITAP_DECIDER = "openai-style";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: "computer" }) } }] }),
    )) as typeof fetch;
  const sessionId = "pick-dead-holder";
  await startSession(sessionId);
  const holder = await acquirePickLock(sessionId, "toolu_1", 0);
  assert.ok(holder, "a zero hold expires at once, standing in for a holder that never came back");
  const input = JSON.stringify({
    session_id: sessionId,
    tool_use_id: "toolu_1",
    tool_name: "Bash",
    tool_input: { command: "ls" },
  });
  assert.equal(JSON.parse((await runPick(input, dataDir, true)).output).name, "computer");
});

test("`pick --print` with no session file (the mod alone) prints the pick and leaves no file behind", async () => {
  process.env.EMOJITAP_DECIDER = "openai-style";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: "computer" }) } }] }),
    )) as typeof fetch;
  const input = JSON.stringify({ session_id: "mod-only", tool_name: "Bash", tool_input: { command: "ls" } });
  for (let step = 0; step < 3; step++) {
    assert.equal(JSON.parse((await runPick(input, dataDir, true)).output).name, "computer");
  }
  const entries = await readdir(path.join(cacheRoot, "emojitap"));
  assert.deepEqual(
    entries.filter((name) => name.endsWith(".json")),
    [],
  );
});

test("a pick that lands after SessionEnd does not bring the session file back", async () => {
  process.env.EMOJITAP_DECIDER = "openai-style";
  let answer: () => void = () => undefined;
  globalThis.fetch = (async () => {
    await new Promise<void>((resolve) => {
      answer = resolve;
    });
    return new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: "computer" }) } }] }),
    );
  }) as typeof fetch;
  const sessionId = "late-pick";
  await startSession(sessionId);
  const pick = runPick(
    JSON.stringify({ session_id: sessionId, tool_name: "Bash", tool_input: { command: "ls" } }),
    dataDir,
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  await runHook("claude", JSON.stringify({ hook_event_name: "SessionEnd", session_id: sessionId }), dataDir);
  answer();
  await pick;
  const entries = await readdir(path.join(cacheRoot, "emojitap"));
  assert.deepEqual(
    entries.filter((name) => name.endsWith(".json")),
    [],
  );
});

test("the CLI runs when started through a symlink, as an npm bin link starts it", async () => {
  const cli = fileURLToPath(new URL("../src/hook/cli.ts", import.meta.url));
  const link = path.join(dataDir, "emojitap.ts");
  await symlink(cli, link);
  const { stdout, code } = await runCli(
    link,
    ["statusline", "copilot"],
    JSON.stringify({ session_id: "linked" }),
  );
  assert.equal(code, 0);
  assert.notEqual(stdout, "");
});

test("a hook that fails exits 0 with a systemMessage and one line on stderr", async () => {
  const sessionId = "broken-cache";
  await writeSessionState(sessionId, {});
  const emojitapDir = path.join(cacheRoot, "emojitap");
  const [file] = (await readdir(emojitapDir)).filter((name) => name.endsWith(".json"));
  await rm(path.join(emojitapDir, file));
  await symlink(path.join(cacheRoot, "elsewhere.json"), path.join(emojitapDir, file));

  const cli = fileURLToPath(new URL("../src/hook/cli.ts", import.meta.url));
  const { stdout, stderr, code } = await runCli(
    cli,
    ["hook", "claude"],
    JSON.stringify({ hook_event_name: "SessionStart", session_id: sessionId }),
  );
  assert.equal(code, 0);
  assert.match(JSON.parse(stdout).systemMessage, /^emojitap: .*symlink/);
  assert.match(stderr, /^emojitap: .*symlink.*\n$/);
  assert.equal(stderr.trimEnd().split("\n").length, 1);
});

test("runHook's PostToolUse fast path seeds the pick synchronously, once the tool finishes", async () => {
  const sessionId = "posttooluse-fast-path";
  const { output } = await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "Read",
      tool_input: { file_path: "/path/to/notes.txt" },
    }),
    dataDir,
  );
  // PostToolUse shows the step's own resolved pick as the title, not a generic status
  // label (owner ruling 2026-10-11: the title/status line show the fun lane, not just
  // progress) — the default keywords decider resolves "read" to book/"reading".
  assert.deepEqual(JSON.parse(output), { terminalSequence: "\u001b]0;📖 reading\u0007" });

  const display = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: "notes.txt contains one line.",
  });
  assert.deepEqual(display, {
    hookSpecificOutput: {
      hookEventName: "MessageDisplay",
      displayContent: "📖 notes.txt contains one line.",
    },
  });
});

test("runHook claude: PreToolUse shows the kind placeholder immediately, before any pick is decided", async () => {
  const { output } = await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: "pretooluse-placeholder",
      tool_name: "Edit",
      tool_input: { file_path: "/repo/src/index.ts" },
    }),
    dataDir,
  );
  assert.deepEqual(JSON.parse(output), { terminalSequence: "\u001b]0;✏️ editing\u0007" });
});

test("runHook claude: UserPromptSubmit shows a thinking placeholder before the first tool of a turn", async () => {
  const { output } = await runHook(
    "claude",
    JSON.stringify({ hook_event_name: "UserPromptSubmit", session_id: "userpromptsubmit-placeholder" }),
    dataDir,
  );
  assert.deepEqual(JSON.parse(output), { terminalSequence: "\u001b]0;🤔 thinking\u0007" });
});

test("runHook claude: a shell step's placeholder and resolved pick both name the program", async () => {
  const sessionId = "shell-step-label";
  const pre = await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: sessionId,
      tool_name: "Bash",
      tool_input: { command: "sleep 10" },
    }),
    dataDir,
  );
  assert.deepEqual(JSON.parse(pre.output), { terminalSequence: "\u001b]0;💻 running sleep\u0007" });

  const post = await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "Bash",
      tool_input: { command: "sleep 10" },
    }),
    dataDir,
  );
  assert.deepEqual(JSON.parse(post.output), { terminalSequence: "\u001b]0;💻 running sleep\u0007" });
});

test("runHook claude: PostToolUse with a model decider passes through the PreToolUse placeholder, not a generic label", async () => {
  // No fetch stub installed: the model decider never actually answers inside this test
  // (that is runPick's job, exercised separately below), so PostToolUse must fall back
  // to whatever PreToolUse already wrote rather than overwrite it with nothing.
  process.env.EMOJITAP_DECIDER = "openai-style";
  const sessionId = "posttooluse-passthrough";
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: sessionId,
      tool_name: "Read",
      tool_input: { file_path: "/path/to/notes.txt" },
    }),
    dataDir,
  );
  const { output } = await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "Read",
      tool_input: { file_path: "/path/to/notes.txt" },
    }),
    dataDir,
  );
  assert.deepEqual(JSON.parse(output), { terminalSequence: "\u001b]0;📖 reading\u0007" });
});

test("runHook claude: PostToolUse shows a model decider's pick once runPick has already resolved it", async () => {
  process.env.EMOJITAP_DECIDER = "openai-style";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: "computer" }) } }] }),
      { status: 200 },
    )) as typeof fetch;

  const sessionId = "posttooluse-model-resolved";
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: sessionId,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
    }),
    dataDir,
  );
  // Stands in for hooks.json's async PreToolUse `pick` entry, which would otherwise have
  // resolved and written this by the time PostToolUse fires.
  await runPick(
    JSON.stringify({ session_id: sessionId, tool_name: "Bash", tool_input: { command: "npm test" } }),
    dataDir,
  );

  const { output } = await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "Bash",
      tool_input: { command: "npm test" },
    }),
    dataDir,
  );
  assert.deepEqual(JSON.parse(output), { terminalSequence: "\u001b]0;💻 running npm\u0007" });
});

test("a 5-step turn: every message is prefixed by its own step's kind, not a stale or missing one", async () => {
  // Real tool_name/tool_input shapes (captured as PreToolUse payloads, replayed here
  // through PostToolUse — Claude Code carries the same tool_name/tool_input fields on
  // both events) and the MessageDisplay payloads they produced in one live claude -p
  // turn (scrubbed; test/fixtures/hook/post-tool-use-payloads.json and
  // message-display-turn.json). Read ran natively but search and list ran as Bash in
  // that capture (this account's claude -p has no native Grep/Glob — see the PR body),
  // so step 2 and 4 exercise this fix's shell-program table: "grep" resolves to the
  // same magnifying-glass glyph a native Grep tool call would, and "ls" to the
  // dedicated list glyph, not the generic shell one.
  const steps = JSON.parse(
    await readFile(new URL("./fixtures/hook/post-tool-use-payloads.json", import.meta.url), "utf8"),
  ) as Array<{ tool_name: string; tool_input: Record<string, unknown> }>;
  const messages = JSON.parse(
    await readFile(new URL("./fixtures/hook/message-display-turn.json", import.meta.url), "utf8"),
  ) as Array<Record<string, unknown>>;
  assert.equal(steps.length, messages.length);

  const sessionId = "five-step-turn";
  const expectedGlyphs = ["📖", "🔍", "📝", "📂", "🌐"];

  // No prefix before the first tool of the turn has run.
  const beforeAnyTool = await handleMessageDisplay(sessionId, {
    prompt_id: "p0",
    message_id: "m0",
    session_id: sessionId,
    delta: "starting",
  });
  assert.deepEqual(beforeAnyTool, {});

  for (let i = 0; i < steps.length; i++) {
    await runHook(
      "claude",
      JSON.stringify({ hook_event_name: "PostToolUse", session_id: sessionId, ...steps[i] }),
      dataDir,
    );
    const display = await handleMessageDisplay(sessionId, { ...messages[i], session_id: sessionId });
    assert.deepEqual(display, {
      hookSpecificOutput: {
        hookEventName: "MessageDisplay",
        // The first fixture reply opens with a numbered list item, which goes on its own line.
        displayContent: `${expectedGlyphs[i]}${/^\d+\)/.test(String(messages[i].delta)) ? "\n" : " "}${messages[i].delta}`,
      },
    });
  }
});

test("a reply that follows several completed tools shows the most recently completed one's emoji, not the first queued", async () => {
  // Confirmed live (2026-10-11): "search the web for X, then search this folder for Y"
  // ran the (fast) folder search before the (slow, 5s) web search finished, and the
  // single combined reply showed the folder search's emoji — the first tool to
  // complete — instead of the web search that had in fact finished last. Queuing by
  // PostToolUse order and showing only the LAST entry (see handleMessageDisplay in
  // cli.ts) fixes this: the queue only ever reflects true completion order, and a
  // message discards every entry but the newest.
  const sessionId = "several-tools-before-one-reply";
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "Grep",
      tool_input: { pattern: "hello" },
    }),
    dataDir,
  );
  // WebFetch's PostToolUse completes second, after Grep's — both before any message is
  // displayed, exactly as a single combined reply would see them.
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "WebFetch",
      tool_input: { url: "https://example.com", prompt: "What is the title of this page?" },
    }),
    dataDir,
  );

  const reply = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: 'Found "hello" in notes.txt, and the page title is Example Domain.',
  });
  assert.deepEqual(reply, {
    hookSpecificOutput: {
      hookEventName: "MessageDisplay",
      displayContent: '🌐 Found "hello" in notes.txt, and the page title is Example Domain.',
    },
  });
});

test("a message with no new pick queued reuses the last pick shown, not the running fallback", async () => {
  const sessionId = "no-new-pick";
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "Read",
      tool_input: { file_path: "/path/to/notes.txt" },
    }),
    dataDir,
  );
  await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: "read it.",
  });

  // No tool ran between these two messages, so no new pick was queued.
  const second = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m2",
    session_id: sessionId,
    delta: "one more thing.",
  });
  assert.deepEqual(second, {
    hookSpecificOutput: { hookEventName: "MessageDisplay", displayContent: "📖 one more thing." },
  });
});

test("a deferred tool's ToolSearch call never jumps ahead of the tool's own pick, even when it runs last", async () => {
  // Confirmed live (2026-10-11): Claude Code calls ToolSearch to load a deferred tool
  // (WebFetch, WebSearch, ...) right before calling it, and can call ToolSearch again
  // later in the same turn — to load the NEXT step's tool — before the reply about
  // THIS step's result has been displayed. Showing the most recently queued pick (this
  // fix's PostToolUse-order change) would show that later ToolSearch call's "think"
  // glyph instead of WebFetch's, since ToolSearch never performs a user-visible step,
  // unless it stays ignored regardless of where it lands in the queue.
  const sessionId = "tool-search-then-webfetch";
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "ToolSearch",
      tool_input: { query: "select:WebFetch", max_results: 1 },
    }),
    dataDir,
  );
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "WebFetch",
      tool_input: { url: "https://example.com", prompt: "What is the title of this page?" },
    }),
    dataDir,
  );
  // A second ToolSearch call, loading the next step's tool, completes before this
  // step's message is ever shown.
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "ToolSearch",
      tool_input: { query: "select:Read", max_results: 1 },
    }),
    dataDir,
  );
  const display = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: "The title is Example Domain.",
  });
  assert.deepEqual(display, {
    hookSpecificOutput: {
      hookEventName: "MessageDisplay",
      displayContent: "🌐 The title is Example Domain.",
    },
  });
});

test("the same ToolSearch-ahead sequence for WebSearch, captured live (2026-10-11)", async () => {
  const sessionId = "tool-search-then-websearch";
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "ToolSearch",
      tool_input: { query: "select:WebSearch", max_results: 3 },
    }),
    dataDir,
  );
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "WebSearch",
      tool_input: { query: "unicode emoji list" },
    }),
    dataDir,
  );
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: sessionId,
      tool_name: "ToolSearch",
      tool_input: { query: "select:Read", max_results: 1 },
    }),
    dataDir,
  );
  const display = await handleMessageDisplay(sessionId, {
    prompt_id: "p1",
    message_id: "m1",
    session_id: sessionId,
    delta: "Unicode defines thousands of emoji.",
  });
  assert.deepEqual(display, {
    hookSpecificOutput: {
      hookEventName: "MessageDisplay",
      displayContent: "🌐 Unicode defines thousands of emoji.",
    },
  });
});

test("runHook's new tool-kind mappings, captured live (2026-10-11) via real tool-call payloads", async () => {
  const cases: Array<{ tool_name: string; tool_input?: Record<string, unknown>; glyph: string }> = [
    // Grep/Glob already covered by the 5-step-turn test; these are the rest of the
    // table added for this fix.
    { tool_name: "NotebookEdit", tool_input: { notebook_path: "/n.ipynb", cell_id: "c0" }, glyph: "✏️" },
    { tool_name: "Agent", tool_input: { description: "read notes.txt", prompt: "..." }, glyph: "👥" },
    { tool_name: "TaskCreate", tool_input: { subject: "plan work" }, glyph: "📋️" },
  ];
  for (const { tool_name, tool_input, glyph } of cases) {
    const sessionId = `kind-${tool_name}`;
    await runHook(
      "claude",
      JSON.stringify({ hook_event_name: "PostToolUse", session_id: sessionId, tool_name, tool_input }),
      dataDir,
    );
    const display = await handleMessageDisplay(sessionId, {
      prompt_id: "p1",
      message_id: "m1",
      session_id: sessionId,
      delta: "done.",
    });
    assert.deepEqual(
      display,
      { hookSpecificOutput: { hookEventName: "MessageDisplay", displayContent: `${glyph} done.` } },
      `tool_name ${tool_name}`,
    );
  }
});

test("runStatusline prints the cached status glyph and label, defaulting to queued", async () => {
  const noSession = await runStatusline("{}", dataDir);
  assert.equal(noSession.output, "⏳ queued");

  const sessionId = "statusline-session";
  const stop = await runHook(
    "claude",
    JSON.stringify({ hook_event_name: "Stop", session_id: sessionId }),
    dataDir,
  );
  // The library's done emoji (checkered_flag) shows on the title and the status line alike.
  assert.deepEqual(JSON.parse(stop.output), { terminalSequence: "\u001b]0;🏁 done\u0007" });
  const withSession = await runStatusline(JSON.stringify({ session_id: sessionId }), dataDir);
  assert.equal(withSession.output, "🏁 done");
});

test("runStatusline shows the current step's fun pick while running, not a generic status label", async () => {
  const sessionId = "statusline-step";
  await runHook(
    "claude",
    JSON.stringify({
      hook_event_name: "PreToolUse",
      session_id: sessionId,
      tool_name: "Grep",
      tool_input: { pattern: "hello" },
    }),
    dataDir,
  );
  const { output } = await runStatusline(JSON.stringify({ session_id: sessionId }), dataDir);
  assert.equal(output, "🔍 searching");
});

test("main rejects an unknown command without writing to stdout", async () => {
  const code = await main(["nonsense"]);
  assert.equal(code, 1);
});

const cliPath = fileURLToPath(new URL("../src/hook/cli.ts", import.meta.url));

for (const args of [[], ["--help"], ["help"]]) {
  test(`emojitap ${args.join(" ") || "with no command"} prints the command list and exits 0`, async () => {
    const { stdout, stderr, code } = await runCli(cliPath, args, "");
    assert.equal(code, 0);
    assert.equal(stderr, "");
    for (const command of ["hook", "pick", "statusline"]) {
      assert.match(stdout, new RegExp(`^  ${command}\\b`, "m"));
    }
  });
}

test("emojitap --version prints the package version and exits 0", async () => {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const { stdout, code } = await runCli(cliPath, ["--version"], "");
  assert.equal(code, 0);
  assert.equal(stdout, `${pkg.version}\n`);
});

test("emojitap with an unknown command exits 1 and prints the list on stderr only", async () => {
  const { stdout, stderr, code } = await runCli(cliPath, ["bogus"], "");
  assert.equal(code, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /unknown command "bogus"/);
  assert.match(stderr, /^ {2}statusline\b/m);
});

/** What a hook plugin's SessionStart leaves: the session file the later picks write into. */
async function startSession(sessionId: string): Promise<void> {
  await runHook(
    "claude",
    JSON.stringify({ hook_event_name: "SessionStart", session_id: sessionId }),
    dataDir,
  );
}

function runCli(
  entry: string,
  args: string[],
  stdin: string,
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", entry, ...args],
      { env: { ...process.env, XDG_CACHE_HOME: cacheRoot } },
      (err, stdout, stderr) => resolve({ stdout, stderr, code: err ? (err.code as number) : 0 }),
    );
    child.stdin?.end(stdin);
  });
}

// Enrich feature coding-agent-hook: the package shows its status emoji in a coding agent's title and status line.
test("coding-agent-hook: a session start shows the queued emoji in the title and the status line", async () => {
  const { output } = await runHook("claude", JSON.stringify({ hook_event_name: "SessionStart" }), dataDir);
  assert.match(JSON.parse(output).terminalSequence, /⏳ queued/);
  const line = await runStatusline(JSON.stringify({}), dataDir);
  assert.equal(line.code, 0);
  assert.match(line.output, /⏳/);
});

test("handleMessageDisplay with an empty session id writes no state file", async () => {
  const out = await handleMessageDisplay("", { message_id: "m1", delta: "hi" });
  assert.deepEqual(out, {});
  const dir = path.join(process.env.XDG_CACHE_HOME ?? "", "emojitap");
  const names = await readdir(dir).catch(() => [] as string[]);
  assert.equal(names.filter((n) => n.endsWith(".json")).length, 0);
});

test("main prints a systemMessage when a prompt hook cannot write its cache", async () => {
  const blocker = path.join(cacheRoot, "not-a-folder");
  await writeFile(blocker, "x");
  const savedCache = process.env.XDG_CACHE_HOME;
  const savedEvent = process.env.EMOJITAP_EVENT;
  process.env.XDG_CACHE_HOME = blocker;
  process.env.EMOJITAP_EVENT = JSON.stringify({
    hook_event_name: "UserPromptSubmit",
    session_id: "s-unwritable",
    prompt: "hello",
  });
  const written: string[] = [];
  const realWrite = process.stdout.write;
  const realErr = process.stderr.write;
  process.stdout.write = ((chunk: string) => {
    written.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    assert.equal(await main(["hook", "claude"]), 0);
  } finally {
    process.stdout.write = realWrite;
    process.stderr.write = realErr;
    if (savedCache === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = savedCache;
    if (savedEvent === undefined) delete process.env.EMOJITAP_EVENT;
    else process.env.EMOJITAP_EVENT = savedEvent;
  }
  const message = JSON.parse(written.join("")).systemMessage;
  assert.match(message, /^emojitap: /);
});
