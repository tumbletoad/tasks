# Search

Type in the field at the top of every view, or press `/` or Ctrl+K to get there. It searches the
whole space as you type: projects, open tasks, finished ones, and the pages and sources of the
Library. A task whose notes hold the words says **In its notes**.

Open tasks come first, then finished ones, and the line above them says how many match. A search
that matches many shows fifty at a time: **Show more** reads on, through the open tasks and then
the finished ones. Add a word to narrow it, or `is:completed` to see only finished work.

Press ↓ to go into the results, and Esc to go back to where you were. **Add "…" as a task**, above
the results, opens the new task's window with what you typed. While a draft waits in the window,
it puts what you typed in the quick add instead.

## Words

Every word must be in the task, its notes or its log, in any order. A word of two letters or more
without quotes also finds longer words that start with it: `zone` finds "time zones" and `boek`
finds "boeken", and what holds the word itself comes first. So type the short form: `zones` does
not find "zone".

- `"time zones"` finds those words side by side.
- `fence OR gate` finds either.
- `-fence` leaves out what holds the word.

When nothing matches, TTasks names up to three words a search finds that are close to one you
typed: `chekout` gets `checkout`. Press one to search with it in place. It looks at words of four
letters or more and keeps their first letter, and a word it names may be only in what the search
leaves out, such as finished work. In a space with more than 5,000 words that start with one
letter, it may miss a close word among them.

## Filters

A filter narrows the search. Put it beside words or alone.

| Filter | Finds |
|---|---|
| `status:blocked` | Tasks with that status: `open`, `review`, `blocked`, `backlog`. |
| `project:garden` | Tasks in that project and every project inside it. `project:home/garden` names a path. |
| `p:1`, `p<=2` | That priority, or higher. |
| `due<7d`, `due:today`, `due:none` | Due within seven days (late ones too), today, or without a date. |
| `is:overdue`, `is:new`, `is:inbox`, `is:completed` | Late tasks, New tasks, what the Inbox shows (New tasks and those in Review), finished tasks. |
| `has:questions`, `has:notes` | Tasks with a question in their log, answered or not, or with notes. The questions that still wait for you are in the Agents view. |
| `effort:s` | That effort level. |
| `sort:effort` | The smallest work first. `sort:-effort` puts the largest first. |

A filter takes `-` too: `status:blocked -p:1`. A misspelt filter, such as `stauts:open`, is not
read as words: TTasks names the filter you meant.

A project's screen links to **Completed in this project**, a search you can change.

From a terminal, `ttasks find "fence OR gate"` takes the same words and filters, in quotes as one
argument.
