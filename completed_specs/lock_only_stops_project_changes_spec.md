# The lock only stops changes to the project

Items marked "(owner, date)" are settled. "Proposed" items stand unless the owner says otherwise.

## Goal

Decided (owner, 2026-12-29): the lock must not stop sessions from basic checks, reads, or changes to files in `/tmp` and the like. It is there to stop the project's code being changed without a proper spec.

## What is wrong now

22 harmless shell commands were run through the lock as a session that holds no spec. It refused 18. There are two causes, both in `shell()` and `named()` in `web/server/lock.ts`.

**1. Naming a spec folder counts as reading every spec in it.** If one of them is another session's, the whole command is refused, even when the folder is only listed or is being left out:

- `ls WIP_specs | head`
- `grep -rn foo . --exclude-dir=WIP_specs`

**2. The lock does not know which file a command writes to.** If a command writes anywhere, every word in it is judged as a file being written, and as if it were in the project folder:

- `cp src/a.ts /tmp/a.ts` only reads the project
- `rm /tmp/page.html; cat src/a.ts` removes a file in `/tmp`
- `cd /tmp && echo hi > new.html` is judged as writing `new.html` in the project
- `python3 -c 'print(1 if a > b else 2)'` has a `>` in quotes, read as writing a file
- a page written to `/tmp` with a heredoc is refused if its text has a `>` in it

## 1. Reading is never refused

- Decided (owner, 2026-12-29): any session may read, list and search every spec, whoever holds it. Read, Grep and the shell are treated the same.
- So the right to let one session read another's spec has no purpose after this, so it goes from the app, and the guide says every session can read every spec.

**What is lost:** a session is no longer kept from reading another's unfinished Draft and acting on it. It still cannot change that Draft, or build from it.

## 2. A write is judged by the file it writes

- A command is read step by step (`&&`, `||`, `;`, `|`, new line). `cd` changes the folder for the steps after it, and only that folder is used.
- In each step only the files written are judged:
  - `>` and `>>`: the file after it
  - `cp`, `rsync`, `ln`, `install`: the destination
  - `mv`: the source and the destination, since the source is removed
  - `rm`, `truncate`, `tee`, `patch`, `sed -i`, `perl -i`: the files named
  - `dd`: the file after `of=`
- Text in quotes and in heredocs is not searched for `>` or for commands. A quoted path that is a command's target still counts.
- A git command that changes a branch is judged in the folder it runs in, including one the same command has just made. Outside the project it is let through.
- A target outside the project is always let through.
- A simple variable set in the same command (`D=/tmp/x; echo hi > $D/a`) is filled in. Proposed: a target that still cannot be told is let through. The guide already forbids hiding a path, and the lock has never caught every such case.

## 3. What stays refused

- Changing the project's code without a spec that is In progress on that branch, or a code override.
- The git commands that change a branch of the project, on the same terms.
- Changing the text of a spec that is not the session's to change, and moving or renaming a spec by hand.
- Merging a spec into main.
- Changing the app's own records, or another session's widgets.
- Making a second copy of specs or shared files in a branch folder.
- Using a claude.ai artifact the session does not own. This is about published artifacts, not files in `/tmp`.

## Where in the code

- `web/server/lock.ts`: `shell`, `named`, `search`, `file`, `merges`
- `web/server/workshop.ts`: `access`, `refusal`, `letRead`, `stopReading`
- `web/server/app.ts` and `web/app/app.js`: where letting a session read is offered
- `web/agent-guide.md`: who can read a spec
- `web/test/lock.test.ts`

## Done when

- Each example above, and the rest of the 22, is a test that is let through.
- Each line of part 3 has a test that is still refused, including writes that reach the project from elsewhere: `cd /tmp && cd <project> && rm src/a.ts`, and `cp /tmp/a.ts src/a.ts`.
