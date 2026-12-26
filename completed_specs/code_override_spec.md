# Code override spec

Written 2026-12-27 from the owner's questions of that day.

It changes parts of `completed_specs/spec_management_spec.md` (section 5, and choice 2 in section 9); where the two differ, this one is meant to win once it is confirmed.

Markers, as in the other specs: "(owner, date)" is settled. "Proposed" is the author's and stands unless the owner says otherwise.

## 1. What went wrong

Seen on 2026-12-27, after a pull request was merged:

- **A session was asked to bring the main checkout up to date and push a commit of one spec.** Its spec was Completed, so it held nothing that was In progress, and `git pull --ff-only` was refused.
- **It tried `workshop override`,** which opens a spec's text and no code. Nothing else was open to it.
- **The person had to find "Give a free hand" in the session's ⋯ menu,** say "go", and then remember to take it back. The change itself was three git commands that built nothing.
- **The session could not tell whether its change was the kind the lock is there to stop.** The guide says code is locked. It does not say why.

## 2. Principle

- **Sessions are told why code is locked (owner, 2026-12-27),** so that a session can tell a change that breaks the reason from one that does not.
- **A session opens code for a change outside a spec by itself, with a reason (owner, 2026-12-27).** The person is not asked: no pop-up, no click (owner, 2026-12-27).
- **The free hand goes (owner, 2026-12-27).** The person should not have to deal with a switch in a menu.
- **The program holds what it can check, and records the rest.** It cannot judge a reason. It can require one, keep it, show it, and refuse the cases a rule can name.

## 3. Why code is locked

Never written down until now. Proposed, from what the spec management spec set out to fix. Three things have to stay true:

1. **Nothing is built before the person agreed to it.** A spec is agreed in To do, and built after that.
2. **Every change has one spec, one session and one branch.** Sessions share one folder. This keeps them out of each other's work, and lets the person tell why a file changed.
3. **What the person reviewed is what gets merged.** A branch in Staging does not change under its pull request, and Completed work is not reopened.

The guide carries these three word for word (section 7).

## 4. The code override

Proposed.

- **The command:** `workshop override code "<why>"`, run in the folder of the branch to be changed, then `workshop override code done`. The reason is required.
- **What it opens:** that one session's changes to the project's files on that one branch, and the git commands that change it.
- **When it closes:** on `done`, or when the session's turn ends. It has no timer. The next turn needs a new one, with its own reason.
- **It is separate from a spec's override.** `workshop override <spec> "<why>"` still opens that spec's text and no code.

**A good reason is one that leaves the three true.** The session checks this itself before it runs the command:

| Good | Not good, and what to do instead |
|---|---|
| Bringing a folder up to date with what was merged | Building any part of a spec: start it, or move it back from Staging |
| Pushing a commit of specs | More work on something Completed: that is a new spec |
| Removing test files the session left behind | A change the person did not ask for |
| A small fix the person asked for in the conversation, which needs no agreeing: a typo, a value | |

**What the program refuses, for everyone:**

| Case | It says |
|---|---|
| No reason given | "Refused. An override needs a reason. Run: workshop override code "<why>"" |
| Another session is building a spec on that branch (reason 2) | "Refused. ci_cd is being built on this branch by "Storm alerts". Its code is that session's to change." |
| A spec on that branch is in Staging (reason 3) | "Refused. ci_cd is in Staging on this branch. To change it, move it back: workshop move ci_cd in-progress" |
| The session is already building a spec on that branch | "You are building ci_cd here. No override is needed." |

**What the person sees, with nothing to do:**

- **While it is open:** the session's Code chip says "open · override", and its hover gives the reason.
- **Afterwards:** the app keeps each one: session, branch, reason, when. The Code chip's hover lists that session's last five.
- **No nudge and no pop-up.** If a session misuses it, the reason is on the record and the changed files show in git.

## 5. The free hand is removed

- **From the page:** "Give a free hand" in the ⋯ menu, the "free hand" mark on a session's row, and the "Give a free hand" button on the `locked` nudge.
- **From the program:** the `free` list in the records, `/api/workshop/free`, and the free-hand case in the code rule. A `free` list in older records is dropped when they are read.
- **The `locked` nudge stays, shorter:** "This session holds no spec that is In progress, so it cannot change code. Drag a To do spec onto it to start one." It has no button.
- **The cost:** a session doing a run of small spec-less fixes opens an override each turn, with a reason each time, where a free hand was given once.

## 6. Refusals

Every refusal under the code rule ends with the same sentence, so a session meets the override at the moment it matters:

"For a change that builds nothing and leaves the three reasons true, run: workshop override code "<why>""

The exception is a branch another session is building on, where the override is refused too.

## 7. What sessions are told

In `web/agent-guide.md`, the section "Code follows the spec" keeps its first paragraph. Its last sentence, about the free hand, is taken out. Two parts are added:

> ### Why code is locked
>
> Three things have to stay true:
>
> 1. **Nothing is built before the person agreed to it.** A spec is agreed in To do, and built after that.
> 2. **Every change has one spec, one session and one branch.** Sessions share one folder. This keeps them out of each other's work, and lets the person tell why a file changed.
> 3. **What the person reviewed is what gets merged.** A branch in Staging does not change under its pull request, and Completed work is not reopened.
>
> ### A change outside a spec
>
> Some changes break none of the three: bringing a folder up to date with what was merged, pushing a commit of specs, removing test files you left behind, a small fix the person asked for that needs no agreeing. For one of these, run `workshop override code "<why>"` in the folder of the branch, make the change, then run `workshop override code done`. It closes by itself when your turn ends. The person is not asked. Your reason is kept and shown to them.
>
> It is never a way to build. To build a spec, start it, or move it back from Staging. More work on something Completed is a new spec. The app refuses a code override on a branch another session is building on, and on a branch in Staging.

The command list gains one line: `workshop override code "<why>"`, then `workshop override code done`: change code outside a spec, for a reason that leaves the three true.

`workshop` with no arguments says when code is open under an override, on which branch and why.

## 8. Choices

The author's. Each stands unless the owner says otherwise.

1. **Nobody approves a reason.** The session judges it against the three, and the program records it. Asking the person each time is what the owner ruled out.
2. **One turn, one branch.** The narrowest opening that still covers every case in section 1.
3. **Two cases are refused by the program** (section 4), because a rule can name them. Everything else rests on the session's judgement and the record.
4. **The list of always-allowed commands does not grow.** `git pull --ff-only` could be let through with no override. Left out: the kept reasons will show which changes come up often, and those can be allowed outright in a later spec.
5. **No nudge for it.** It is a tool for sessions, and the person has nothing to do when it is used.
6. **The word `code` is not a spec's name here.** A spec file called `code.md` is named with its `.md`.

## 9. Verify during the build

- A turn that ends in the middle of a change closes the override, and the next write is refused with the sentence in section 6.
- A compact, and a merge, carry an open override to the session that takes the place of the first, as they do for a spec's override.
- A side quest opens its own override; it does not get its parent's.
- A session deleted with one open leaves nothing open.
- `workshop override code.md "<why>"` still reaches a spec of that name.
- Older records with a `free` list load, and the list is gone after the first save.

## 10. Build order

Proposed.

1. The rule and its tests in `web/server/workshop.ts`: open, close, the four cases in section 4, the end of a turn, compact and merge.
2. The lock lets an open override through; `workshop override code` and `done`; the sentence on every refusal.
3. The free hand taken out: the records, the route, the menu, the row mark, the nudge's button, and their tests.
4. The Code chip and its hover; `workshop` with no arguments.
5. The guide.
