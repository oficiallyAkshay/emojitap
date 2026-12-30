# emojitap with OpenCode v2

Status: documented, fixture-tested, not live-tested. Sources (fetched 2026-10-11): plugins
https://opencode.ai/v2/docs/build/plugins/, CLI plugins
https://opencode.ai/v2/docs/build/plugins/cli/

## What you get

The prompt footer (`prompt.footer.status` slot) shows the current step's emoji and a short
label, updated in place. OpenCode v1 has no footer slot; this plugin is v2 only.

## Install

```
npm i -g github:oficiallyAkshay/emojitap
```

Point OpenCode at the plugin folder [`plugins/opencode/`](../plugins/opencode/) from a clone of
this repository, in `opencode.json`:

```json
{
  "plugins": ["/absolute/path/to/emojitap/plugins/opencode"]
}
```

The folder's `package.json` exports the server half (`.`) and the CLI half (`./tui`), which
OpenCode loads side by side.

## How it works

- Server half (`index.ts`): the session `prompt` hook and the tool `execute.before` /
  `execute.after` hooks pass each event to `emojitap hook opencode` on stdin. They only read
  the event, so the prompt, the tool input and the result are unchanged.
- CLI half (`tui.tsx`): a footer slot runs `emojitap statusline opencode` whenever emojitap's
  session directory changes, and records the run's end from `session.execution.succeeded`.

## Limits

- OpenCode v2 documents no event for a session ending or being deleted, so the plugin uses
  its own teardown: the dispose callback the host calls at shutdown sends `session.end` for
  each session the plugin recorded, which clears that session's file and the latest-step file.
  A crash skips it, and emojitap's age sweep is the backstop: files over 7 days old are
  removed on the next write.
- The CLI half reads emojitap's files on the machine it runs on, so a remote OpenCode server
  shows nothing.
- The docs do not list a `sessionID` field on the tool hook events; when it is missing,
  `emojitap statusline opencode` shows OpenCode's most recent step.
- Each tool waits for one `emojitap` process before it runs, the same as a command hook.
