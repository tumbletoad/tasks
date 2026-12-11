# The command line

Everything you do every day is in TTasks's window. The `ttasks` command is for what happens
around it: opening, your spaces, agent apps, the service and the program itself.
`ttasks help` lists every command, and `ttasks help <command>` explains one.

Commands that change your spaces or your agent apps run only from a terminal, in your own
session: an agent cannot run them.

## Open and look

| Command | Does |
|---|---|
| `ttasks open` | Open TTasks in its window. `--browser` opens it in your browser, `--task M-14` on a task. |
| `ttasks find "<words>"` | Search the open tasks, with the same words and filters as the page. `--scope all` adds finished ones. See [Search](./search.md). |
| `ttasks doctor` | Check the install, the service, your spaces and your agent apps, and name the command that fixes what it finds. |
| `ttasks version` | Print the version. |

## Your spaces

| Command | Does |
|---|---|
| `ttasks space list` | Your spaces, with their state and folder. |
| `ttasks space create <name>` | Make a space. `--path` chooses its folder. |
| `ttasks space open <folder>` | Open a space folder you have. |
| `ttasks space close <space>` | Close a space, for example before you copy its folder. |
| `ttasks space use <space>` | Make it your default space: the one a new window and a command open. |
| `ttasks space backup`, `backups` | Make a backup now, or list them; `backups --all` lists every space's. See [Backups and restore](./backups.md). |
| `ttasks space export` | Write a copy to keep off this computer into the space's `exports/` folder. |
| `ttasks space restore latest --to <folder>` | Restore the newest backup into a new folder, as a read-only copy. Going back in place is in [Backups and restore](./backups.md). |
| `ttasks view rebuild` | Refresh the space's readable files in `view/`. |

## Agents

| Command | Does |
|---|---|
| `ttasks setup agents` | Show what giving your agent apps the TTasks tools would change, and the command that applies it. |
| `ttasks setup instances` | Show the agent apps Open can start a task in, and the command that adds them. |
| `ttasks setup t3` | Pair TTasks with T3 Code. |
| `ttasks brief <task> --instance <id>` | Open a task in an agent app. Without `--instance`, print the prompt to copy. |
| `ttasks run <task>` | Start a background run. `run list`, `run show` and `run stop` follow it. See [Let an agent work in the background](./background-runs.md). |
| `ttasks skills` | List the skills your agents follow. `skills copy <name>` gives you one to edit. |

## The service and the program

| Command | Does |
|---|---|
| `ttasks service status` | Whether the service runs, its spaces and the page's address. |
| `ttasks service restart` | Stop and start the service. It ends background runs. |
| `ttasks service install` | Start the service each time you sign in. The install does this for you. |
| `ttasks update` | Update TTasks. See [Update or remove TTasks](./update-and-remove.md). |
| `ttasks uninstall` | Remove TTasks, and keep your spaces and backups. |

## What agents use

`add`, `show`, `set`, `done`, `log`, `tree`, `read` and `page` do what the TTasks tools do, for an
agent that works from a shell. Each asks for what an agent must give, such as an outcome when it
finishes a task. In a shell TTasks did not start, an agent works in the one space you have open;
with more than one open, it names the space with `--space`.
