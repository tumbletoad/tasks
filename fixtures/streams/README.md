# Stream fixtures

Recorded output streams of `claude -p`, turned into fixture text. The print-mode stream parser is built on them and its fake agents replay them. Codex runs speak its app server, recorded in `fixtures/codex-app-server/`.

Recorded on 2026-11-12 by a lab that is now removed, with Claude Code 2.1.322 and codex-cli 0.167.2:

- `windows-*`: Windows 11. `claude -p` and `codex exec --json` with full access, both CLIs.
- `linux-*`: Ubuntu 24.04 without sudo rights. `codex exec --json` only, in the default sandbox with the probe's tools on `default_tools_approval_mode = "approve"` (no full access and no Claude Code sessions there in this step).

Every run used fixture prompts only ("Call the tool probe_echo with the text hello. Then reply with the single word done."), an empty working folder, and the lab's probe MCP server registered for that run only under the name `ttasks`.

## Files

| File | What |
|---|---|
| `claude-print/<os>-<case>.jsonl` | `claude -p --output-format stream-json --verbose` stdout, one event per line |
| `index-<os>.json` | One entry per fixture: case, exit code, signal, cancel method, whether the cancel had to be forced, stderr class (from a fixed list), line count, final-line kind |
| `fields-<os>.json` | The field inventory: for each event key (`type`, `type/subtype` or `type:item.type`), every field path seen in the raw streams with its JSON types and what the sanitiser did with it. Names and types only |

Cases (each CLI has the ones its row covers):

| Case | Claude (Windows) | Codex (Windows) | Codex (Linux) |
|---|---|---|---|
| `success-tool-call`: one probe call, then a short answer | yes | yes (persisted, later resumed) | yes (ephemeral: see below) |
| `resume`: `claude --resume <id>` or `codex exec resume <id> -`, another probe call | yes (resumes the success session) | yes (resumes the success thread) | yes (resumes a different, uncommitted run) |
| `error-model`: an invalid model name | yes | yes | yes |
| `error-no-brief`: empty stdin, no stdout at all (empty file) | yes | yes | no |
| `error-not-git`: read-only sandbox outside git without `--skip-git-repo-check`, no stdout (empty file) | | yes | no |
| `error-max-turns`: `--max-turns 1` with a tool call | yes | | |
| `cancel-ctrl-c`, `cancel-ctrl-break`: a console control event while a probe call is pending (the lab's console-attach helper) | yes | yes | |
| `cancel-ctrl-c-early`: Ctrl+C about 300 ms after the turn starts | yes | yes | |
| `cancel-terminate`: TerminateProcess while a probe call is pending | yes | yes | |
| `cancel-taskkill-tree`: `taskkill /T` without `/F`, refused, forced after 10 s with `/T /F` | yes | yes | |
| `cancel-sigint-group`, `cancel-sigterm-group`: a signal to the agent's process group while a probe call is pending | | | yes |
| `killed-truncated-final-line`: the `cancel-terminate` (or `cancel-sigterm-group`) stream with its last line cut in half and no final newline | yes | yes | yes |

The Linux `success-tool-call` and `resume` fixtures are **not a recorded pair**: the success fixture comes from an ephemeral run (`--ephemeral`), and the resume fixture continues a later persisted run of the same case (`n02l-persisted`), which is not committed. Their equal fixture thread ID only means that each is the first ID of its stream; the index says so in a `note`. On Windows both CLIs' `resume` fixtures continue the session or thread of their `success-tool-call` fixture.

No recorded run ended inside a line: both CLIs wrote whole lines, also when killed. The truncated fixtures are therefore cut by the sanitiser, to give parsers a kill in mid-write (`final_line: "cut-by-sanitiser"` in the index). A real partial line would be kept as `partial-from-run`.

## How they were made

The lab's sanitiser wrote every value by the fixture schema `tests/stream-schema.ts`: an
allow-list of fields per CLI and event type, each with one treatment and a fixed output, so no
observed value passes through. The event order, the number of lines, the field names, their
order and JSON types are the run's own; the CLI version strings stay, so a parser knows which
version a shape came from. Every fixture's session or thread ID is `…000000000001`, the first ID
of its stream.

`tests/stream-content.test.ts` scans every fixture for home paths, addresses, tokens and this
machine's names, and checks every value against the schema. The scan cannot recognise an
arbitrary private name; the schema is the guarantee, because no string field in the stream
fixtures is free.

## Regenerating

The lab that recorded and sanitised these streams is removed. A new recording needs a sanitiser that writes every value by `tests/stream-schema.ts` and passes the content check before anything is copied here. Never edit a fixture by hand to add content.
