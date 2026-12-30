import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cliCandidates } from "../mods/emojitap/hooks/cli.ts";
import { deciderGlyph } from "../mods/emojitap/hooks/decider.ts";
import { pickKey } from "../mods/emojitap/hooks/redact.ts";
import {
  agentCard,
  cardRow,
  glyphForWord,
  isDelegation,
  lineFor,
  spinnerWord,
  stepFor,
  stepText,
  withModelPick,
} from "../mods/emojitap/hooks/step.ts";
import { OPTIONS } from "../mods/emojitap/hooks/vocab.ts";
import { funOptions } from "../src/core.ts";
import { DECIDER_MAX_OPTIONS, decider as makeDecider } from "../src/deciders/decider.ts";
import { keywords } from "../src/deciders/keywords.ts";
import { RUBRIC } from "../src/deciders/prompt.ts";
import { loadGlyphs, loadVocabNames } from "../src/hook/data.ts";
import {
  isIgnoredTool,
  kindLabel,
  pickKey as libraryPickKey,
  redactStep,
  redactToolName,
} from "../src/hook/redact.ts";
import { TERMINAL_SURFACE } from "../src/hook/status.ts";
import { failureNotice } from "../src/hook/step.ts";

// The mod runs where src/ and data/ cannot reach, so it carries its own copy of the
// redaction, the kind table, the fun options and the decider request. These tests hold each
// copy to the library.

const COMMANDS = [
  "sleep 10 && echo done",
  "FOO=1 BAR=2 sudo env time nohup /usr/local/bin/npm test",
  "  git   status  ",
  "rg needle src",
  "ls -la",
  "pytest -q",
  "curl https://example.com",
  "./scripts/deploy.sh --prod",
  "python3 -c 'print(1)'",
  "/bin/$(whoami)",
  "averyveryveryveryveryverylongprogramname1",
  "Tool_Value_0123 --help",
  "acme-payroll-export --month 9",
  "python3.12 -m venv .venv",
  "",
];

const CALLS: [string, Record<string, unknown>][] = [
  ...COMMANDS.map((command): [string, Record<string, unknown>] => ["Bash", { command }]),
  ["BashOutput", {}],
  ...["Read", "NotebookRead", "Edit", "MultiEdit", "NotebookEdit", "Write"].map(
    (tool): [string, Record<string, unknown>] => [tool, { file_path: "<path>/id_rsa" }],
  ),
  ["Grep", { pattern: "password" }],
  ["Glob", { pattern: "**/*.ts" }],
  ["LS", { path: "/" }],
  ["WebFetch", { url: "https://example.com/?token=abc" }],
  ["WebSearch", { query: "my bank account" }],
  ["Task", { prompt: "go" }],
  ["Agent", { prompt: "go" }],
  ["TodoWrite", { todos: [] }],
  ["TaskCreate", { subject: "x" }],
  ["mcp__gcal__list_events", { calendar: "work" }],
  ["Skill", { skill: "deploy" }],
  ...[
    "src/a.Test.TS",
    ".env.local",
    "secrets.pem.bak",
    "README",
    "<path>/.npmrc",
    ".",
    "<path>/Board.Example plan notes",
    "/x/backup.tar.my-example-token-abcdef123456",
    "C:\\Users\\<user>\\Documents\\merger plan",
    "C:\\Users\\<user>\\src\\main.RS",
  ].map((file_path): [string, Record<string, unknown>] => ["Read", { file_path }]),
  ["Grep", { glob: "*.ts" }],
];

test("the mod redacts tool names and shell commands exactly as the library does", () => {
  const odd = [
    'VAR="a b" npm test',
    "A='x y' B=2 sudo env git status",
    'FOO="unterminated npm test',
    "/usr/bin/NPM test",
    "",
  ].map((command): [string, Record<string, unknown>] => ["Bash", { command }]);
  const oddTools = ["Bash tool", "x".repeat(41), "a/b", "mcp__srv__do thing", "mcp__a__", "list-events"].map(
    (tool): [string, Record<string, unknown>] => [tool, { command: 'V="a b" npm test' }],
  );
  for (const [tool, input] of [...CALLS, ...odd, ...oddTools]) {
    const { tool: name, detail, kind } = redactStep(tool, input);
    assert.equal(stepText(tool, input), `${name} ${detail}`, `${tool} ${JSON.stringify(input)}`);
    assert.equal(pickKey(tool, input), libraryPickKey(tool, input));
    assert.equal(isDelegation(tool), isIgnoredTool(tool) ? false : kind === "delegate");
  }
  assert.equal(stepText("Bash", { command: 'VAR="a b" npm test' }), "Bash npm");
  assert.equal(redactToolName("x".repeat(41)), "tool");
  assert.equal(redactToolName("a/b"), "tool");
  assert.equal(redactToolName("mcp__srv__list_events"), "list_events");
});

test("the mod's redaction is generated from the library's", async () => {
  const source = await readFile("src/hook/redact.ts", "utf8");
  const shared = source.match(/^\/\/ mod-shared begin.*\n([\s\S]*?)^\/\/ mod-shared end$/m)?.[1];
  const copy = await readFile("mods/emojitap/hooks/redact.ts", "utf8");
  const exported = shared?.replace("\nfunction redactDetail", "\nexport function redactDetail");
  assert.ok(
    exported && copy.endsWith(exported),
    "stale: node --experimental-strip-types mods/emojitap/scripts/gen-vocab.ts",
  );
});

test("each step's emoji is the keywords decider's pick for the library's kind", async () => {
  const glyphs = await loadGlyphs();
  const options = funOptions(TERMINAL_SURFACE, await loadVocabNames());
  const decider = keywords({ keywords: {} });
  for (const [tool, input] of CALLS) {
    const { kind } = redactStep(tool, input);
    const pick = await decider.decide({ question: "", options, context: "", kind, deadlineMs: 0 });
    assert.equal(stepFor(tool, input)?.glyph, glyphs[pick.answer], `${tool} ${JSON.stringify(input)}`);
  }
});

test("a step's words hold the redacted detail and nothing else from the call", () => {
  for (const [tool, input] of CALLS) {
    const step = stepFor(tool, input);
    assert.ok(step, tool);
    for (const secret of ["id_rsa", "password", "token", "bank", "work", "gcal", "scripts", "whoami"]) {
      assert.ok(!step.label.includes(secret), `${tool}: "${step.label}" leaks ${secret}`);
    }
  }
});

test("the thinking line reads the way the brief shows it", () => {
  const line = (tool: string, input: Record<string, unknown>) => {
    const step = stepFor(tool, input);
    return step && lineFor(step);
  };
  assert.equal(line("Bash", { command: "sleep 10 && echo done" }), "💻️ Running sleep");
  assert.equal(line("Bash", { command: "rg needle src" }), "🔍️ Running rg");
  assert.equal(line("Read", { file_path: "a.ts" }), "📖 Reading");
  assert.equal(line("Bash", { command: "./scripts/deploy.sh" }), "💻️ Running command");
  assert.equal(line("Bash", { command: "/bin/$(whoami)" }), "💻️ Running command");
  assert.equal(line("mcp__gcal__list_events", {}), "🤔 Thinking");
});

test("the desktop row's own word names its emoji, or none for a word that names no step", () => {
  const cases: [string, string | null][] = [
    ["Reading plan.md", "📖"],
    ["Searching", "🔍️"],
    ["Editing foo.ts", "✏️"],
    ["Writing bar.ts", "📝"],
    ["Fetching https://example.com", "🌐"],
    ["Listing files", "📂"],
    ["Planning", "📋️"],
    ["Delegating to a subagent", "👥"],
    ["Running agent", "👥"],
    ["Running grep", "🔍️"],
    ["Running npm install", "📦️"],
    ["Running git status", "🔀"],
    ["Running a command", "💻️"],
    ["Working", null],
  ];
  for (const [word, glyph] of cases) assert.equal(glyphForWord(word), glyph, word);
});

test("a model pick is shared by calls on the same step and never across steps", () => {
  assert.equal(pickKey("Read", { file_path: "/a/x.ts" }), pickKey("Read", { file_path: "/b/y.ts" }));
  assert.equal(pickKey("Bash", { command: "sleep 1" }), pickKey("Bash", { command: "sleep 5" }));
  assert.notEqual(pickKey("Read", { file_path: "x.ts" }), pickKey("Read", { file_path: "x.py" }));
  assert.notEqual(pickKey("Read", { file_path: "x.ts" }), pickKey("Edit", { file_path: "x.ts" }));
});

test("only a call that starts an agent draws an agent card row", () => {
  assert.deepEqual(["Agent", "Task", "Read", "mcp__x__Agent_list"].map(isDelegation), [
    true,
    true,
    false,
    false,
  ]);
});

test("the terminal line shows the step's own words, and the engine's before the first step", () => {
  const sleep = stepFor("Bash", { command: "sleep 10 && echo done" });
  assert.equal(spinnerWord("terminal", "Sauteing", null, false), null);
  assert.equal(spinnerWord("terminal", "Sauteing", sleep, false), "💻️ Running sleep");
});

test("a desktop row keeps its own word and gains only the emoji it names", () => {
  const sleep = stepFor("Bash", { command: "sleep 10" });
  const row = (word: string, step = sleep, named = false) => spinnerWord("desktop", word, step, named);
  assert.equal(row("Running sleep"), "💻️ Running sleep");
  assert.equal(row("Reading plan.md"), "📖 Reading plan.md");
  assert.equal(row("Working"), null);
  assert.equal(row("Running sleep", null), "💻️ Running sleep");
  // A model's pick for the same kind of step wins over the word's own emoji.
  assert.equal(row("Running sleep", sleep && { ...sleep, glyph: "💤" }), "💤 Running sleep");
  // The word a spawned agent was given gets the agents emoji, whatever it says.
  assert.equal(row("Swarm test agent 2", sleep, true), "👥 Swarm test agent 2");
});

test("a model pick that lands late replaces only the step it was asked for", () => {
  const step = { glyph: "💻️", label: "Running sleep", kind: "shell", call: "t1" };
  assert.deepEqual(withModelPick(step, "t1", "💤"), { ...step, glyph: "💤" });
  assert.equal(withModelPick(step, "t0", "💤"), step);
  assert.equal(withModelPick(null, "t1", "💤"), null);
});

test("an agent card lists each Agent call's row, and any other call leaves the card alone", () => {
  const call = (tool_use_id: string, description: unknown, tool = "Agent") => ({
    tool,
    tool_use_id,
    input: { description, prompt: "go" },
  });
  assert.deepEqual(agentCard([call("a", "Swarm 0"), call("b", "Swarm 1", "Task")]), [
    { call: "a", description: "Swarm 0" },
    { call: "b", description: "Swarm 1" },
  ]);
  assert.equal(agentCard([]), null);
  assert.equal(agentCard([call("a", "Swarm 0"), call("b", "x", "Read")]), null);
  assert.equal(agentCard([call("a", 7)]), null);
  assert.equal(agentCard([call("", "Swarm 0")]), null);
  assert.equal(cardRow("Swarm 0", stepFor("Grep", { pattern: "x" })), "🔍️ Swarm 0");
  assert.equal(cardRow("Late", null), "👥 Late");
});

test("the mod and the library give the same label and key for ls", () => {
  const input = { command: "ls -la" };
  const step = redactStep("Bash", input);
  assert.equal(stepFor("Bash", input)?.label.toLowerCase(), kindLabel(step));
  assert.equal(pickKey("Bash", input), libraryPickKey("Bash", input));
  assert.equal(pickKey("Bash", input), "shell:ls Bash ls");
});

test("the mod's words and key for every call are the library's", () => {
  for (const [tool, input] of CALLS) {
    const step = stepFor(tool, input);
    if (step) assert.equal(step.label.toLowerCase(), kindLabel(redactStep(tool, input)), tool);
  }
});

test("the mod's model call aborts at the library's deadline when the server hangs", async () => {
  const { DEADLINE_MS } = await import("../mods/emojitap/hooks/constants.ts");
  assert.equal(DEADLINE_MS, makeDecider().defaultDeadlineMs);
  let aborted = false;
  const started = Date.now();
  const glyph = await deciderGlyph(
    (_url, init) =>
      new Promise(() => {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
        });
      }),
    "k",
    "Bash sleep",
  );
  assert.equal(glyph, null);
  assert.ok(aborted, "the request was aborted");
  assert.ok(Date.now() - started < DEADLINE_MS + 1000, "returned at the deadline, not after");
});

test("a model call that never answers gives the keywords emoji at the deadline and names the cause", async () => {
  const { DEADLINE_MS } = await import("../mods/emojitap/hooks/constants.ts");
  const reasons: string[] = [];
  const started = Date.now();
  const glyph = await deciderGlyph(
    () => new Promise(() => undefined),
    "k",
    "Bash sleep",
    undefined,
    (reason) => reasons.push(reason),
  );
  assert.equal(glyph, null, "null leaves the keywords emoji in place");
  assert.deepEqual(reasons, ["timeout"]);
  assert.ok(Date.now() - started < DEADLINE_MS + 1000);
});

test("the mod's rubric and option cap are the library's", async () => {
  const mod = await import("../mods/emojitap/hooks/constants.ts");
  const stale = "stale: node --experimental-strip-types mods/emojitap/scripts/gen-vocab.ts";
  assert.equal(mod.RUBRIC, RUBRIC, stale);
  assert.equal(mod.MAX_OPTIONS, DECIDER_MAX_OPTIONS, stale);
});

test("a tool that only loads other tools is never a step", () => {
  assert.ok(isIgnoredTool("ToolSearch"));
  assert.equal(stepFor("ToolSearch", { query: "select:WebFetch" }), null);
});

test("a model decider reads the same text of a call from the mod as from the hook", () => {
  for (const [tool, input] of CALLS) {
    const { tool: name, detail } = redactStep(tool, input);
    assert.equal(stepText(tool, input), `${name} ${detail}`.trim(), `${tool} ${JSON.stringify(input)}`);
  }
});

test("the mod's options are the hook's fun options, with the library's glyphs and subgroups", async () => {
  const glyphs = await loadGlyphs();
  const { subgroups } = JSON.parse(await readFile("data/subgroups.json", "utf8"));
  const expected = funOptions(TERMINAL_SURFACE, await loadVocabNames()).map((name) => [
    name,
    glyphs[name],
    subgroups[name] ?? "other",
  ]);
  assert.deepEqual(
    OPTIONS,
    expected,
    "stale: node --experimental-strip-types mods/emojitap/scripts/gen-vocab.ts",
  );
});

type Reply = { status: number; body: unknown };
const pick = (choice: string, probabilities?: Record<string, number>): Reply => ({
  status: 200,
  body: { model: "decider-model", answers: { pick: { type: "choice", choice, probabilities } } },
});

// Each script is the decider's replies in order: the subgroup question, then the emoji question.
const SCRIPTS: Record<string, Reply[]> = {
  "a ranked subgroup pick": [
    pick("computer", { computer: 0.6, tool: 0.3, science: 0.1, emotion: 0 }),
    pick("hammer_and_wrench"),
  ],
  "a subgroup pick with no ranking": [pick("tool"), pick("hammer_and_wrench")],
  "a ranking with non-numbers in it": [
    pick("tool", { tool: "high", science: 0.2 } as never),
    pick("alembic"),
  ],
  "an unknown subgroup": [pick("not-a-group")],
  "an answer outside the options": [pick("tool"), pick("not_an_emoji")],
  "out of credit": [{ status: 402, body: { error: { message: "Account is out of credit." } } }],
  "a server error on the second call": [pick("tool"), { status: 500, body: {} }],
  "a reply with no pick": [{ status: 200, body: { model: "decider-model", answers: {} } }],
};

/** Runs one script against a caller and records what it sent. */
function deciderServer(script: Reply[]) {
  const sent: { url: string; method?: string; headers: unknown; body: unknown }[] = [];
  const reply = (url: string, init: { method?: string; headers?: unknown; body?: unknown }) => {
    sent.push({ url, method: init.method, headers: init.headers, body: JSON.parse(String(init.body)) });
    const { status, body } = script[sent.length - 1] ?? { status: 500, body: {} };
    return { status, ok: status >= 200 && status < 300, text: JSON.stringify(body) };
  };
  return { sent, reply };
}

test("the mod asks the decider exactly as the library's decider does and reads the same answer", async () => {
  const glyphs = await loadGlyphs();
  const { subgroups } = JSON.parse(await readFile("data/subgroups.json", "utf8"));
  const options = funOptions(TERMINAL_SURFACE, await loadVocabNames());
  for (const [name, script] of Object.entries(SCRIPTS)) {
    const library = deciderServer(script);
    const decider = makeDecider({
      apiKey: "k",
      subgroups,
      fetchImpl: async (url, init) => {
        const { status, text } = library.reply(String(url), init ?? {});
        return new Response(text, { status });
      },
    });
    const result = await decider.decide({ question: "", options, context: "Bash sleep", deadlineMs: 60_000 });

    const mod = deciderServer(script);
    const glyph = await deciderGlyph(async (url, init) => mod.reply(url, init), "k", "Bash sleep").catch(
      () => null,
    );

    assert.deepEqual(mod.sent, library.sent, name);
    assert.equal(glyph, result.answer === "keep" ? null : glyphs[result.answer], name);
  }
});

test("the mod finds the library's command in a checkout and beside a marketplace install", async () => {
  // In this checkout the mod sits at mods/emojitap, the command at plugins/emojitap/bin.
  const [inCheckout] = cliCandidates(path.resolve("mods/emojitap"));
  await access(inCheckout);

  // A marketplace install copies each plugin alone: <cache>/<marketplace>/<plugin>/<version>.
  const cache = await mkdtemp(path.join(os.tmpdir(), "emojitap-plugins-"));
  try {
    const mod = path.join(cache, "emojitap", "emojitap-mod", "0.1.0");
    const hook = path.join(cache, "emojitap", "emojitap", "0.1.0", "bin", "emojitap");
    await mkdir(mod, { recursive: true });
    await mkdir(path.dirname(hook), { recursive: true });
    await writeFile(hook, "");
    const found = await Promise.all(
      cliCandidates(mod).map((candidate) =>
        access(path.normalize(candidate)).then(
          () => candidate,
          () => null,
        ),
      ),
    );
    assert.deepEqual(
      found.filter(Boolean).map((candidate) => path.normalize(String(candidate))),
      [hook],
    );
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

test("the mod's kind tables are generated from data/kinds.json", async () => {
  const glyphs = await loadGlyphs();
  const kinds = JSON.parse(await readFile("data/kinds.json", "utf8"));
  const vendored = await import("../mods/emojitap/hooks/kinds.ts");
  const stale = "stale: node --experimental-strip-types mods/emojitap/scripts/gen-vocab.ts";
  assert.deepEqual(
    vendored.KIND_GLYPHS,
    Object.fromEntries(Object.entries(kinds.glyphs).map(([kind, name]) => [kind, glyphs[name as string]])),
    stale,
  );
  assert.deepEqual(vendored.PROGRAM_KINDS, kinds.programs, stale);
  assert.deepEqual(vendored.TOOL_KINDS, kinds.tools, stale);
});

test("the mod's decider failure notices are generated from the hook's failureNotice", async () => {
  const { FAILURE_NOTICES } = await import("../mods/emojitap/hooks/notice.ts");
  for (const reason of ["out_of_credit", "rejected"] as const) {
    assert.equal(
      FAILURE_NOTICES[reason],
      failureNotice(reason),
      "stale: node --experimental-strip-types mods/emojitap/scripts/gen-vocab.ts",
    );
  }
});

test("the mod reports a lasting decider failure by its status and a single miss not at all", async () => {
  for (const [status, expected] of [
    [402, "out_of_credit"],
    [401, "rejected"],
    [403, "rejected"],
    [500, undefined],
  ] as const) {
    const reasons: string[] = [];
    const glyph = await deciderGlyph(
      async () => ({ status, ok: false, text: "{}" }),
      "k",
      "Bash sleep",
      (reason) => reasons.push(reason),
    );
    assert.equal(glyph, null);
    assert.deepEqual(reasons, expected ? [expected] : [], String(status));
  }
});

test("the mod stops asking after a 402 and shows its notice once", async () => {
  const { register: hook } = await import("node:module");
  const stub =
    "export const atom=(k)=>k;export const memberOf=(f,m)=>({f,m});" +
    "const store=new Map();const id=(x)=>JSON.stringify(x);" +
    "export const read=async(_,m)=>store.get(id(m))??null;" +
    "export const update=async(_,m,fn)=>{store.set(id(m),fn(store.get(id(m))??null))};";
  const loader =
    "export async function resolve(s,c,n){if(s==='claude-code')return{url:'data:text/javascript,'+encodeURIComponent(" +
    JSON.stringify(stub) +
    "),shortCircuit:true};try{return await n(s,c)}catch(err){if(s.startsWith('.'))return n(s+'.ts',c);throw err}}";
  hook(`data:text/javascript,${encodeURIComponent(loader)}`);
  const { register } = await import("../mods/emojitap/hooks/register.ts");
  const handlers: Record<string, (...a: unknown[]) => Promise<{ props: { word: unknown } }>> = {};
  register(
    ((name: string, a: unknown, b?: unknown) => {
      handlers[`${name}:${typeof a === "function" ? "" : (a as { component: string }).component}`] = (
        typeof a === "function" ? a : b
      ) as never;
    }) as never,
    { deciderKey: "k" } as never,
  );
  let calls = 0;
  const $ = {
    http: {
      fetch: async () => {
        calls++;
        return { status: 402, ok: false, text: "{}" };
      },
    },
    session: { id: async () => "s" },
    // Both set: the mod follows EMOJITAP_DECIDER, so the one network call is the only call.
    env: { get: async (name: string) => (name === "EMOJITAP_DECIDER" ? "decider" : undefined) },
    process: {
      run: async () => {
        throw new Error("the library's command must not run as well");
      },
    },
  };
  const next = async (e: unknown) => e;
  for (const file of ["a.ts", "b.py", "c.md"]) {
    await handlers["tool.call:"]($, { tool: "Read", file_path: file, tool_use_id: file }, next);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(calls, 1, "one decider call over 3 steps");
  const words: unknown[] = [];
  for (let i = 0; i < 3; i++) {
    const out = await handlers["ui.render:Spinner"](
      $,
      { surface: "terminal", requestId: "s", props: { message: null, word: "Thinking" } },
      next,
    );
    words.push(out.props.word);
  }
  const { FAILURE_NOTICES } = await import("../mods/emojitap/hooks/notice.ts");
  assert.equal(words.filter((w) => w === FAILURE_NOTICES.out_of_credit).length, 1);
});

test("the mod reads a tool's kind with the library's case rule, and keys MCP tools apart", () => {
  assert.equal(stepFor("READ", { file_path: "a.ts" })?.kind, "read");
  assert.equal(isDelegation("task"), true);
  assert.notEqual(pickKey("mcp__a__list_events", {}), pickKey("mcp__b__create_event", {}));
});
