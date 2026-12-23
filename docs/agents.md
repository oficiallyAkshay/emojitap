# Coding agents

Which terminal coding agents can show emojitap's current-step emoji in one spot that updates
in place, and how. Researched 2026-10-11 from each agent's own docs; desktop and IDE apps are
being researched separately and are not listed here.

"Documented, fixture-tested, not live-tested" means: the config and the event payloads match
the agent's published docs, tests replay those documented payloads, and nobody has run the
integration inside the real agent.

| Agent | Where the emoji shows | Verdict | Recipe |
| --- | --- | --- | --- |
| Claude Code | window title, status line, reply prefix | supported, live-tested | [guide](guides/claude-code.md) |
| Grok Build | status-line row, rerun while a turn runs | supported: documented, fixture-tested, not live-tested | [grok](../recipes/grok.md) |
| GitHub Copilot CLI | status line below the input box | supported: documented, fixture-tested, not live-tested | [copilot](../recipes/copilot.md) |
| Cursor CLI (`agent`) | prompt footer status line | supported: documented, fixture-tested, not live-tested; `statusLine` keys partly confirmed | [cursor](../recipes/cursor.md) |
| Amp | plugin status item in the CLI status line | supported: documented, fixture-tested, not live-tested | [amp](../recipes/amp.md) |
| OpenCode v2 | plugin slot in the prompt footer | supported: documented, fixture-tested, not live-tested | [opencode](../recipes/opencode.md) |
| Codex CLI | none in one spot | not built: hook output (`systemMessage`) scrolls as a new line per step; the status line and title take built-in items only | none |
| Gemini CLI | none in one spot | not built: hook output (`systemMessage`) scrolls as a new line per step; the footer takes built-in items only | none |
| Cline CLI | none in one spot | not built: hook output shows as a scrolling block per hook run | none |
| Goose | none | not possible: hook stdout is read only as a decision and never shown | none |
| Kiro CLI | none | not possible: hook output goes to the agent, and the status line has built-in segments only | none |
| Aider | none | not possible: no hooks; the one notification command fires once per reply, with no event data | none |
| Grok CLI (community, superagent-ai) | none | not possible: no documented hooks; use Grok Build | none |

## Shape every supported agent shares

- `emojitap hook <agent>` reads the agent's own event on stdin, updates the same per-session
  file the Claude Code hook uses, and prints exactly what the agent treats as "no decision",
  so approvals and flow are never affected.
- `emojitap statusline <agent>` prints the current step for the agent's status-line command
  or plugin.
- A running step shows its tool's emoji from the keywords decider (no network). The model
  deciders (`EMOJITAP_DECIDER=decider|openai-style`) apply to Claude Code only.

## Sources

Codex https://learn.chatgpt.com/docs/hooks and https://learn.chatgpt.com/docs/config-file/config-reference;
Gemini https://geminicli.com/docs/hooks/reference/ and https://geminicli.com/docs/reference/configuration/;
Cline https://cline.bot/blog/cline-v3-36-hooks; Goose
https://goose-docs.ai/docs/guides/context-engineering/hooks/; Kiro https://kiro.dev/docs/cli/v3/hooks-migration/
and https://kiro.dev/docs/cli/chat/settings/; Aider https://aider.chat/docs/config/options.html;
community Grok CLI https://github.com/superagent-ai/grok-cli. The supported agents' sources are
in their recipes.
