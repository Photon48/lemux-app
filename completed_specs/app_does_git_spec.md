# App does git spec

Written 2026-12-27. Decisions marked "(owner, date)" are settled. "Proposed" items are the author's and stand unless the owner says otherwise.

## 1. What is wrong

- **Git is typed by hand, for every spec.** One spec costs a session about 15 typed steps: make the folder, the branch and the pull request, commit and push each piece of work, merge main in, merge the pull request, commit the spec, remove the folder.
- **Git state leaks into the conversation.** Sessions report "not committed", "still local", "needs a push". The person has to answer "commit this", "push that".
- **The percent points at nothing.** A spec at 40% does not say which code is the 40%. A session that resumes it has to work that out.

## 2. Principle

The workshop spec already says it: the machinery is under the bench. The person and the sessions speak in specs: a move and a percent. The app does the git that those imply, inside the operation that asked for it.

- Git and GitHub stay underneath. Every commit and pull request is real and can be looked at.
- Nothing runs in the background. A save happens when a turn ends, a percent is set or a spec moves.
- The three things that must stay true (spec management spec, section 5) are not changed. Each spec keeps its own folder, branch and pull request.

## 3. What each operation does

| Operation | The app does |
|---|---|
| To do → In progress | Makes a branch from main named after the spec, a folder for it, and a draft pull request. The spec remembers the branch. The reply tells the session the folder. |
| `workshop progress <spec> <n>` | A **checkpoint**: commits everything in the folder, records it with the percent, pushes. |
| A turn ends | A **save**: if the folder changed since the last save, commits and pushes. Then, if main moved, merges main in. |
| In progress → Staging | A checkpoint at 100, main merged in, pull request marked ready. Refused while a collision with main is open. |
| Staging → In progress | Pull request back to draft. |
| → Completed, by the person | Squash-merges the pull request, files the spec in `completed_specs/` and commits that on main, brings the main folder up to date, removes the spec's folder and branch. |

- **Only the person merges (owner, 2026-12-27).** The merge happens when the person moves the spec to Completed. A session's move to Completed is refused while the pull request is not merged, and a session's `gh pr merge` is refused. If the person merged the pull request on GitHub, a session that sees it may make the move, which then only files the spec and tidies up (owner, 2026-12-27).
- **Squash (owner, 2026-12-27).** A spec arrives on main as one commit. Its saves stay visible in the pull request.
- **Every save is pushed (owner, 2026-12-27).**
- **The commit's subject** follows the commit convention, so it needs a type. The session gives it at Staging (owner, 2026-12-27): `workshop move <spec> staging "feat(ui): add dark mode"`. It becomes the pull request's title and the squash commit's subject. No line naming an AI is ever added.
- **A save skips secrets (owner, 2026-12-27).** A save takes every file git does not ignore, except names such as `.env` and key files. It tells the session what it skipped.
- **A collision** is main and the spec changing the same lines. The app merges nothing, marks the spec's row, and tells the session at its next prompt. The session resolves it in its folder; the next save carries it.
- **Where the folder goes.** Proposed: where the branch switcher already puts one, `.claude/worktrees/<branch>`.
- **A branch that exists.** If the session runs the move in a folder already on a branch no spec has, that branch and folder are used and only the pull request is made. `workshop branch` stays.
- **No GitHub.** A project with no remote saves locally and skips the pull request, as the pull request check is skipped today.

## 4. Checkpoints

A checkpoint is a save that carries a percent (owner, 2026-12-27).

- **Kept in the app's records:** per spec, a list of percent, commit and time. Proposed: an optional note, `workshop progress <spec> 40 "toggle works"`.
- **Resuming.** `workshop` shows the last checkpoint of a spec the session holds. A session that takes over a paused spec finds the folder as the last save left it.
- **Going back.** `workshop back <spec> <percent>` returns the folder to that checkpoint and sets the percent. It is done with a new commit, so nothing is lost and nothing is rewritten. Proposed: the holder may do it without asking.
- **The percent is still the holder's word.** A checkpoint proves what the code was at 40%, not that 40% is done.

## 5. What the person sees

- **On a spec's row:** the status, the percent, and "saved". Never "not committed", "not pushed" or "behind main". The "not committed" mark of the spec management spec goes.
- **Two marks only:** "collision with main", and "saved, not sent" when a push failed (offline). The next save sends it.
- **One nudge**, marked `news`: a spec has a collision with main and its session needs the person.

## 6. What sessions are told

- The row "made the worktree, branch and pull request" leaves the guide. The move makes them.
- The row "merged the pull request, or seen it merged" becomes "seen the person merge it". A session at Staging says the spec is ready for the person and stops there.
- A session never commits, pushes, merges main in, opens or merges a pull request, and never reports git state. If asked whether work is saved, the answer is the last save.
- Proposed: the git commands stay allowed on the spec's branch. They are not needed, and reading (log, diff, status) is as free as now.

## 7. Not in this spec

- **Jujutsu** as the engine under the same operations.
- **One folder:** a small spec building in the main checkout with no folder of its own.
- Any change to who may make a move.

## 8. Verify during the build

- The hook at the end of a turn has ten seconds. The save must run in the app after the hook has answered.
- A session's `gh pr merge` is refused by the hook that refuses git commands today.
- Two sessions on one spec (a side quest): either turn ending saves the whole folder.
- Bringing the main folder up to date while it holds uncommitted spec files.
- `gh` missing or not signed in: the move says so and does nothing halfway.
- A new folder has no installed dependencies. The session installs them, as now.
