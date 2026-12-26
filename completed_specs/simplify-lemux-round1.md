# Simplify lemux, round 1

Status: built and merged into `lemux-app` 2026-12-26 (https://github.com/Photon48/lemux-app/pull/2). The scope is the two removals below and nothing else (owner, 2026-12-26). Items marked "(owner, date)" are settled. "Proposed" items stand unless the owner says otherwise.

## Goal

Make lemux-app simpler by removing features that do not earn their place. This round only takes things away; it adds nothing.

## 1. Remove: a session's files

Decided (owner, 2026-12-26): a session does not need a list of its own files. Shared files stay.

**What goes**

- The "Files" part of the strip above the terminal: the chips for files the open session made or changed, and their "+N" menu.
- Dragging one of those chips onto Shared.
- What feeds them: reading every Write and Edit call out of the session's transcript, its helpers' transcripts and its parent's, each time the page refreshes.

**What stays**

- **Shared files**: the `shared_files/` folder, its place in the Shared column, adding by dropping from Finder, removing with ×, the one-copy rule and its lock. They hold what every session should know, such as beliefs.
- The strip's Specs and Artifacts.
- Dropping a file or folder on the terminal to type its path.
- The search bar pointing at shared files.

**What is lost:** a file a session made can no longer be dragged from the strip into Shared. Instead, drop it from Finder, or ask the session to put it in `shared_files/`.

**Where in the code**

- `web/app/parts/shared.js`: `made`, `carryFile`, `fileChip`, and their use in `render` and `refresh`. `bring` and `fileIcon` stay, because shared files use them.
- `web/app/index.html`: `#strip-files`.
- `web/server/parts/shared.ts`: everything under "a session's files" (`changesIn`, `withHelpers`, `madeBy`, `filesOf`), the `/api/workshop/shared/made` route, and helpers left unused. Adding by path stays: large files dropped from Finder use it.
- `web/test/shared.test.ts`: the two tests of `madeBy`.

**Done when**

- A session that has edited files shows no Files in its strip, and a session with only files shows no strip at all.
- A shared file can still be added from Finder, clicked to type its path, found by the search bar and removed.
- Typecheck, lint and tests pass.

## 2. Remove: Cut

Decided (owner, 2026-12-26): Cut goes, because the owner does not use it. On this machine it has never been used: no session is recorded as cut and there are no cut backups, so there is nothing to migrate.

**What goes**

- "Cut here" in the bar under a highlight, and the dimming of the lines that would leave.
- The line above the terminal, "Cut here · continues in …", and keeping a cut session's parts next to each other in the list.
- The nudge about a changed topic.
- The word "cut" wherever sessions or the search agent are told what only the person does.

**What stays**

- Highlighting text and asking a side quest about it: the same bar, without the second button.
- Compact, as the way to shorten a long session, with its nudge.
- Merge.

**What is lost:** there is no way to split a session where the topic changed. A side quest from a highlight, or a new session, is what is left for that.

**Where in the code**

- Deleted: `web/app/parts/cut.js`, `web/app/parts/cut.css`, `web/server/parts/cut.ts`, `web/test/cut.test.ts`, and most of `web/server/parts/cut-transcript.ts`.
- **Moved first, because other features use them:**
  - `closed` and `openElsewhere` (in `cut.ts`): Merge needs both, and undoing a Compact needs `closed`.
  - `firstPrompt` and what it reads with (in `cut-transcript.ts`): `app.ts` uses it to find what a session was started with.
- `web/server/app.ts`: `continues` in the saved state and the session list, `cut` in `PARTS`. An old `continues` key in `app.json` is ignored. `resting` stays: Merge uses it.
- `web/server/parts/merge.ts`: the handling of `continues`, and the refusal "One of them is being cut", which should then speak of a merge.
- `web/app/app.js`: `inParts`, `cut` in the list of parts, and what only Cut used of the page (`highlight` and `unhighlight`, `term`, `convRows`, `leaveCli`).
- `web/app/parts/nudges.js`: the `cut` nudge.
- `web/agent-guide.md`, `web/search-guide.md`, `CLAUDE.md`: the mentions of cutting.

**Done when**

- Highlighting text offers only the side quest, and asking one still works.
- Merging two sessions, and Undo after Compact, still work.
- No mention of cutting a session is left in the app or its guides.
- Typecheck, lint and tests pass.

## Build record (2026-12-26)

- Two commits: session files, then Cut. Typecheck, lint, formatting and 133 tests pass (142 before; the ones gone tested what was removed).
- Checked in headless Chrome on a scratch project, with a stand-in for `claude`: no Files in the strip of a session that edited a file; a shared file added and removed; a highlight offers only "Side quest", and asking one opens it; Merge folds one session into another; undoing a Compact brings the original back; an old `continues` key does no harm.
- **Not verified:** a drop from the real Finder; Merge and side quests with the real `claude`; the search bar pointing at a shared file (its code was not changed).
- The guide's text changed, so each session's next start rewrites its prompt cache once.
- Merged together with the spec management work (pull request 1). The two clashed only in `web/agent-guide.md`, where the spec management version was kept. 184 tests pass on the combination.
