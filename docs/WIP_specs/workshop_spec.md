# lemux workshop spec

Status: built and installed. Every part is on the `lemux-app` branch since 2026-12-23, and the one folder in real use was migrated the same day. What was built, what was decided along the way and what is still unverified are in Appendix C. Decisions marked "(owner, date)" (or "(owner)", or "Decided by the owner") are settled. "Proposed" items are the author's and stand unless the owner says otherwise. Statements with no marker are the author's working-out of the owner's decisions and also stand unless the owner says otherwise. "Open" items need an answer.

## 1. Principle

lemux is a workshop for people building hard things by will: drones, engines, new algorithms. The builder drives. The workshop makes their hands better; it does not work in their place.

- **Only the person changes the workshop.** Sessions are cut, merged and deleted by a gesture the person made. Specs and artifacts change hands by a gesture, or by a session asking and the person confirming in the app. No agent does any of these by its own decision.
- **No loops, no standing rules.** Nothing runs in the background waiting to act. An operation starts when the person starts it and ends when it is done.
- **The machinery is under the bench.** A gesture can set off sophisticated work: sessions messaging each other to reconcile, tinify, git. That work exists only inside the operation the person started.
- **This is not sub-agents.** Claude Code already has an agent that spawns, merges and discards its own helpers. lemux is where sessions are things the person handles.

## 2. Shipping: no flag

Decided by the owner 2026-12-22: no feature flag. The workshop is lemux-app; it replaces today's view for every folder.

- **Proposed, for safety:** it is built on a branch of the lemux-app repo. The installed `lemux-app` command switches to it only after the migration of the one folder in real use (section 10) has been rehearsed on a copy and passed.
- **Other folders** need no migration. They simply open in the workshop.

## 3. Layout and gestures

The mock: https://claude.ai/artifact/EiYFQnnyJb9LSD1vstBUEA ("The workshop", top of the page). Its example project is a drone flight controller. The mock was brought in line with this spec on 2026-12-22; if the two ever differ, the spec wins.

**Left bar, top to bottom:** Ask lemux · Sessions · Specs · Artifacts. "Ask lemux" is the search bar of section 7. The Artifacts section collapses.

**Shared, a column on the right (owner, 2026-12-22):**

- Shared is not in the left bar. It is its own column at the right edge, collapsible, and collapsed most of the time.
- It has two subheadings: **Files** and **Artifacts** (the artifacts shared with every session).
- Proposed: collapsed, it is a thin rail showing "Shared" and a count. It opens when clicked, when something is dragged over it, and when the search bar points at something inside.
- What goes into Shared and its rules: section 6.

**The open session, on the right:**

- A header with its name and branch. No buttons.
- A strip listing what it has: Specs, Files, Artifacts.
- The working area, which is the real Claude Code terminal. Nothing is drawn on it or added to it.
- A spec or an artifact opens over the working area, with Close.

**One rule for every gesture: drag a thing onto a thing.**

| Drag | Onto | Does | Label at the pointer |
|---|---|---|---|
| a session | another session | Merge (asks first) | "Merge into X" |
| a spec | a session's row in the left bar | passes it: that session becomes the holder (asks first) | "Pass to X" |
| a spec | the open session's working area | gives that session read access, no write | "Let X read it" |
| a spec | a Specs group (WIP, To do, In progress, Staging, Completed) | moves its file to that folder | "Move to In progress" |
| an artifact | a session | adds that session as an owner | "Give to X" |
| an artifact | Shared | shares it with every session | "Share with every session" |

- While dragging, valid targets are outlined and the label says what dropping will do.
- Hovering a spec or artifact lights the session that has it; hovering a session lights its specs and artifacts.
- Few buttons. A thing is acted on by dragging it or clicking it, not through a toolbar.

## 4. Sessions: Merge and Cut

### Merge

- **Gesture:** drag a session onto another. Works for a side quest onto its parent and for two sessions at the same level. The one dragged folds into the one dropped on.
- **It asks first:** "Merge A into B?" with Cancel and Merge, and says plainly that a merge cannot be undone. There is no separate Merge button.
- **Refused:** a session onto its own side quest ("merge it the other way round").
- **Behind it:** the two reconcile by messaging each other: what each found and changed, whether it still holds, whose code stays on a git conflict. Then A's report lands in B, A's branch (if it has one) is merged into B's, and A leaves the list. A stays on disk and searchable.
- **What goes with it:** A's specs and artifacts now belong to B. A's side quests become B's.
- **Asking about A later (owner, 2026-12-22):** B only searches A's transcript. A is never woken.
- **A merge is final (owner, 2026-12-22).** There is no unfold.
- **The knot:** B's row shows a count of what was merged in. Clicking it opens the merged sessions read-only, to look at.

### Cut

- **Gesture:** highlight text in the terminal where the session should be cut. A "Cut here" bar appears under the highlight, in the same place as the existing "Ask cc about this". The lines that would leave are dimmed as a preview.
- **Result:** everything after the turn holding the highlight becomes its own session, named "A · part 2", at the same level and next to A. A ends at the cut, with a marker saying where it continues.
- **Specs and artifacts stay with A.**
- **Not offered** on the last turn; there is nothing below it.
- **What part 2 knows (owner, 2026-12-22):** a tinified copy of A up to the cut, then the later turns in full. It knows the background in short and its own work in detail.
- **How A ends at the cut (tested 2026-12-22, Appendix B.4):** lemux-app writes a shortened transcript that ends at the cut and swaps it in, as Compact swaps in its tiny copy. The other way, the mechanism behind "Back to here", does not work in the terminal view: the real CLI ignores a resume point outside headless mode.
- **A's CLI is closed first.** The app closes A's CLI, waits until it has exited, swaps the file, and starts it again. A CLI left running writes what it remembers back into the shortened file.
- **Files are not cut.** A file made below the cut is still in the folder, so A can come across later work there. The cut is of the conversation only.
- **Duty to test (owner, 2026-12-22):** whichever way is built must be tested in the terminal view and shown to work: after a cut, A's next message must not know anything from below the cut, and part 2 must know both the compacted background and its own turns. Cut is not done until this passes.
- **How:** the highlight is detected as it is today (the CLI's clipboard signal). The cut falls on a turn boundary.

## 5. Specs

Access rules below were set by the owner on 2026-12-22.

**Who can do what**

| | Read | Write |
|---|---|---|
| **The holder** (one session at most) | yes | yes |
| **A reader** (any number of sessions) | yes | no |
| **Every other session** | no | no |

- **One holder (owner).** Only one session at a time has both read and write. A session may hold several specs. A spec can be unheld.
- **Readers (owner).** Other sessions get read access one at a time, by the person. Read access never includes write.

**Three ways access changes**

1. **Pass it: drag the spec onto a session's row in the left bar (owner).** The app asks first: "Pass altitude-hold.md from A to B? B will be the only session that can edit it." On yes, read and write move to B. A can no longer write.
2. **Let a session read it: drag the spec into the open session's working area (owner).** That session gets read access and no write access. No confirmation, since nothing is taken from anyone. Proposed: the spec's path is also put in the prompt, as dropped files are today.
3. **A session asks to take it (owner).** When the person, in session B, asks for work on a spec that A holds, B does not just fail. B says it needs to take the spec over from A and asks if that is OK. Ownership passes only when the person agrees.

**Keeping it safe**

- **The app is the gate, not the session's word.** Proposed: B's request makes the app show the same "Pass … from A to B?" confirmation as the drag. That one confirmation is the person's OK; B cannot pass a spec to itself by claiming the person agreed.
- **How the gate is kept (built 2026-12-22).** An answer counts only when it carries a word the page holds. The page is handed that word only through a link lemux-app itself opens in the person's browser, good once; fetching the page any other way gets no word. This is a guard rail, not a wall: a session runs as the same user and could still change lemux-app's records on disk by a roundabout shell command. The lock refuses the direct ways.
- **Enforced by the program (owner).** lemux-app gives every CLI it starts a hook that runs before a spec is read or written. It refuses a write by any session but the holder, and a read by a session with no access, and says who holds it: "Refused. A holds this spec." Gaps: reads and writes through shell commands, and sessions started outside lemux-app; detect those afterwards and flag them. Tested 2026-12-22 (Appendix B.1): the hook works and refuses reliably. Two more gaps were found: a spec named with `@` in the prompt is attached without any tool call, and a search with no folder given returns lines from every file. The hook also lets a call through if the hook itself fails, so it must answer "refused" on its own errors.
- **A pass takes effect at once.** If A was mid-task, its next write to the spec is refused and it is told B now holds it.
- **Creating one:** the session that creates a spec holds it. Proposed: a new spec is created in `WIP_specs/`. An unheld spec in WIP, In progress or Staging (never held, or its holder was deleted) is given a holder by dragging, with no confirmation: nothing is taken from anyone and its status does not change.
- **Seeing it:** the Specs list shows each spec's holder. The viewer lists its readers, each with × to remove. The open session's strip shows the specs it holds and, marked "read", the ones it can read.
- **To do and Completed specs** have no holder. Proposed: no session can write them. A Completed spec stays that way; a To do spec becomes writable when it is taken into In progress. Whether every session can read them is Open (end of this section).
- **The search bar agent** can read every spec, since it has to point at them. It never writes.

**More rules**

- **Passing on Merge and Cut (owner).** Merge: the folded session's specs, and its read access to others, go to the session it merged into. Cut: they stay with the original. Deleting a session leaves its specs unheld.
- **Two sessions on one spec.** Only as two spec files. There is no split gesture: the person asks the holder to write the spec as two files, the new file belongs to the session that wrote it, and the person drags it onto the other session.
- **Percent (owner).** Shown beside the spec, updated by the holder. Proposed: a `progress:` line at the top of the file.

**Where specs live**

- **Five folders at the root of the main checkout, like a Jira board (owner, 2026-12-22).** The folder a spec is in is its status. Folder names are proposed.

  | Group | Folder | A spec is here when |
  |---|---|---|
  | **WIP** | `WIP_specs/` | the spec itself is still being written |
  | **To do** | `todo_specs/` | the spec is finished and ready to be actioned |
  | **In progress** | `in_progress_specs/` | it is being built now, or building has started and is not finished |
  | **Staging** | `staging_specs/` | it is built: the branch and its pull request exist, but the PR is not merged to main |
  | **Completed** | `completed_specs/` | the PR is merged to main |

  There is no "Parked" group: a finished spec that is waiting is To do.
- **Proposed with that:** the Specs section groups by folder in that order, WIP and In progress open, the rest collapsed. The person drags a spec onto a group to move its file. When the facts suggest a move (a PR was opened, a PR was merged), lemux-app shows a hint on the spec; the person makes the move.
- **Holders by group (proposed):** WIP, In progress and Staging specs have a holder: the session writing the spec, building it, or seeing its PR through. To do and Completed specs have none. Dragging a To do spec onto a session's row differs from giving an unheld WIP spec its first holder, because it also changes the spec's status. So the app asks first: "Start X: move it to In progress and make B its holder?" On yes, B becomes the holder and the spec moves to In progress.
- **One copy across branches (owner, 2026-12-22).** By default every branch folder has its own copy of every file in git, specs included. Instead: lemux-app leaves the spec folders out of every branch folder it makes (git sparse-checkout), tells each session the main checkout's path, and the hook refuses spec writes anywhere else. Specs are committed only from the main checkout, so merging a branch never conflicts on a spec. Tested 2026-12-22 (Appendix B.3): works.
- **Sessions started outside lemux-app** are not part of the project and get no specs (owner, 2026-12-22).

**In the app**

- **In the list:** name and percent on one line; holder and a thin bar under it. "unheld" is shown in the warning colour.
- **Viewer (owner).** Clicking a spec opens the `.md` properly rendered: headings, paragraphs, bullet and task lists, bold, inline code, code blocks. Read-only. Its header shows the name, the holder, the percent bar and Close.

**Open**

- Can every session read To do and Completed specs? This is an exception to the owner's access table, where a session with no grant cannot read. Proposed: yes, because these specs are reference material nobody is editing.
- After a pass, does A keep read access? Proposed: yes. A already has the content in its conversation, and it will usually need to follow the spec.
- **History.** Spec commits land on whatever branch the main checkout has. Proposed: the main checkout stays on the main branch, and work on other branches happens in branch folders (as lemux-app already does). Otherwise a spec committed while the main checkout is on another branch disappears when it switches back.
- ~~That a per-session hook can be handed to the CLI at start has not been tested.~~ Tested 2026-12-22: it can (Appendix B.1).

## 6. Artifacts and files

### Artifacts

- **The section lists the open session's artifacts (owner, 2026-12-23):** the ones it owns, and the ones shared with every session. An artifact that belongs to another session is not listed while this one is open. Clicking one opens it. (The first draft listed every artifact of the folder whichever session was open; the owner did not want another session's artifacts in the side bar.)
- **An artifact nobody owns is listed nowhere.** A session gets it by asking to be its owner, which the person confirms; the search bar can still point at it.
- **Owners (owner, 2026-12-22):** an artifact has one or more owning sessions. Owning means view and edit rights. Two sessions may work on one artifact, or one may use another's artifact to understand a concept. Shared means owned by every session.
- **It is a lock:** a hook refuses a session's artifact tool calls (read or edit) for an artifact it does not own. Partly tested 2026-12-22 (Appendix B.1): the hook sees a connector tool's call with its arguments and can refuse it. Not yet tried on the real artifact tools.
- **A session asks to be an owner (proposed, by the same rule as specs):** when the person asks a session to work on an artifact it does not own, it asks to be added as an owner, and the app's confirmation grants it.
- **Changing owners:** drag onto a session to add it as an owner; drag onto Shared to give every session access. Each artifact row also has a ⋯ menu (owner, 2026-12-23: the drag alone was too well hidden) whose first item is "Share with every session", or "Stop sharing" once it is shared, followed by its owners. There is no way to take an owner off (owner, 2026-12-23): some session has to own an artifact, and an × could remove the last one. The first proposal listed owners each with × to remove. The drag works from the list and from the open session's strip.
- **Merge carries them:** the folded session's ownerships pass to the session it merged into.

### A session's files

- **A session's files** are the ones it made or changed, read from its transcript, shown in its strip. A view, not a lock.

### Shared

The Shared column (section 3) holds files and artifacts for every session. An artifact is shared by dragging it onto Shared (see Changing owners above).

- **Shared files** sit in Shared, for any session to use.
- **Getting a file into Shared (owner, 2026-12-22):** drag it from Finder, or from a session's strip, onto Shared. lemux-app keeps shared files in one folder in the main checkout.
- **Shared file lock (owner, 2026-12-22):** only one version of a shared file exists. It is left out of branch folders like the specs, and the hook refuses writes to it anywhere but the one copy. Adding a file whose name is already in Shared is refused.

## 7. The search bar

Decided by the owner 2026-12-21: the AI search bar stays. One agent sits behind it, and its job is to point.

- **What it knows:** every session, every spec (holder and percent), every artifact and its owners, and the shared files. It also covers what merged-in sessions discussed.
- **How it answers:** the matching rows light up and the rest of the left bar fades, across Sessions, Specs, Artifacts and Shared at once, with one line under the bar. Clicking a lit row opens it.
- **Example questions** appear when the bar is focused. The × or Escape clears the answer.
- **Hands-free:** it never merges, cuts, hands over, gives, shares or deletes.
- **Where its facts come from:** the app's state, read through a tool when asked, so the answer follows what the person has done since.
- **When it runs:** only when the person asks. The app sends it no event notices. A long paste at the bar is saved to a file (7.3).
- **Its context** is kept bounded by the token management in 7.1 to 7.8. The evidence behind it is in Appendix A.

### 7.1 Goal

The search bar agent runs forever on a bounded context. These rules were designed and tested for the shelved manager agent (section 13) and now apply to the search bar agent.

### 7.2 The rule

1. **Tinify after every turn.** When a reply and its actions are complete, run `tinify-claude --session <id> --no-open --no-animation`, read the new id it prints, and send the next message to that copy (`--resume <new id>`). Delete the previous copy and the HTML report tinify writes. One live transcript at a time.
2. **Trim above 80K.** Context is measured, not estimated: `input_tokens + cache_creation_input_tokens + cache_read_input_tokens` of the first API call of a turn (de-duplicated by message id). If the turn just finished started above **80,000**, drop the oldest whole turns before the next one.
3. **Cut down to 60K, not to just under 80K.** Every trim changes the start of the conversation, so the whole prompt cache is rewritten on the next turn. Cutting 20K at once keeps trims rare.
4. **Size the cut from measured growth.** Each turn's growth is its own start minus the previous turn's start (its prompt plus the previous reply); turn 1 is measured against the fixed baseline. Drop oldest turns until their growth adds up to the amount to remove. Do not size by characters (Appendix A, run 1 shows why). Run 2 tested the measure shifted one turn the other way, which worked but charged prompts to the wrong turn; this corrected form is untested.
5. **Keep the last 6 turns** whatever happens. After a trim the first remaining record must be a user record with `parentUuid: null`.

A "turn" is a real user message and everything up to the next real user message.

### 7.3 Detail is fetched, not delivered

Tinify removes what the search bar agent read with a tool. It does not remove the messages sent to it. In run 1, message text was nearly all of the growth (Appendix A).

- **Detail is fetched, not delivered.** If the agent needs detail, it opens that session's transcript (or a file the app names by path) with a tool. Tinify strips what it read after the turn.
- **A paste at the bar:** long text is saved to a file by the app and the agent is given the path.

(owner, 2026-12-20). Not tested.

### 7.4 Trim when the cache is already cold

A trim makes the next turn expensive because the prompt cache is rewritten (about 10 times a normal turn in run 2). The cache also expires by itself when the agent sits idle, and the first turn after that is expensive anyway.

- **Rule:** when the search bar agent is about to wake and it has been idle longer than the cache lasts, trim first, before sending the message. The trim then adds no extra cost and makes that turn cheaper.
- **How far:** down to LOW (60,000) at least; a deeper cut is allowed here. The last 6 turns are still kept.
- **The 80K rule stays** as the backstop for busy stretches with no idle gap.
- **Cost of doing this:** old turns are forgotten sooner than the 80K rule alone would make them. Acceptable because of 7.5.
- **To measure at build:** how long the cache lasts for the search bar agent's sessions. The idle threshold is set from that; until it is known this rule is off.

(owner, 2026-12-20). Not tested.

### 7.5 What forgetting means

Trimmed turns are gone; the test confirmed a fact told early is not recalled after a trim, while recent turns are (Appendix A, run 1). Therefore nothing that must outlive a trim may live only in the conversation:

- **Merged-child links:** stored by the app, read by the search bar agent through a tool on waking. Tool results are stripped by tinify, so re-reading them costs nothing lasting.
- **Who it is and how it behaves:** a fixed system prompt, never edited mid-run (editing it rewrites the cache).

### 7.6 Launch it lean

Fixed overhead counts against the 80K on every turn. Measured on this machine: **36,560** tokens with default flags, **5,015** lean (`--safe-mode --strict-mcp-config --disable-slash-commands --tools …`). The search bar agent is started lean, with only its own tools. Re-measure once its real tool set exists.

Note for the build: the prompt must come before `--tools` / `--allowedTools`, which otherwise swallow it.

### 7.7 The runaway catcher

Computed by the app after every turn from the measured numbers.

| | Fires when | Means |
|---|---|---|
| **A, refilling too fast** | a trim fewer than 8 turns after the previous one | something keeps bloating the context; each trim is a full cache rewrite |
| **B, fat turn** | one turn grows the context by more than 5,000 after tinify | one message or reply is too big; name the turn and its largest record |
| **C, cannot get under** | trimmed to the last 6 turns and still above 60K | the recent turns alone are too big |
| **D, fat baseline** | fixed overhead above 30,000 | too many tools, MCP servers or instructions loaded |

When one fires: write it to a log in `$LEMUX_DIR` with the turn and its largest record, and show a notice at the bar that names the cause in words (per the UI rules, no token counts).

### 7.8 Model

The search bar agent runs on the **latest Sonnet** (owner, 2026-12-23: it has to be fast; it only finds and points). The first draft said Opus. The token experiment was run on Sonnet, so its numbers apply.

## 8. What sessions are told

Decided by the owner 2026-12-22. A coding agent working inside lemux-app has to know the rules of the workshop it is in. It learns them in three layers.

**Where the guide lives**

- One guide file in the lemux-app repo (proposed: `web/agent-guide.md`), written from this spec and versioned with the app.
- Not a file in the project. A project file would be copied per branch, would go stale when lemux-app changes, and would be read by sessions started outside lemux-app, to which none of it applies.

**Layer 1: the core guide, always present**

lemux-app adds it to every session's system prompt when it starts the CLI. Being part of the system prompt, it survives Compact. Tested 2026-12-22 (Appendix B.2): this works for new sessions. A session that already exists keeps the system prompt it was first started with, so every launch must also tell the CLI not to reuse the recorded prompt (`--system-prompt-snapshot off`); with that, resumed sessions and side quests get the guide too. It is kept to a few hundred words, because every session carries it on every turn. Outline:

1. **Where you are.** You run inside lemux-app, a workshop the person operates by hand. Other sessions work in the same project.
2. **What you never do.** You do not create, merge, cut or delete sessions, and you do not move specs between status folders. Those are the person's gestures.
3. **Specs.** Where the five folders are and what each status means. A spec has one holder with read and write, and readers with read only. Before working on a spec, check that you hold it. If you do not, say so and ask the person whether you should take it over; the app asks them to confirm. Keep the `progress:` line of a spec you hold up to date.
4. **Artifacts.** An artifact has one or more owning sessions; owning means view and edit. If you are asked to work on one you do not own, ask to be added as an owner.
5. **Shared files.** Where they are, that there is one copy for every branch, and that you never make a second version.
6. **Merged sessions.** If sessions were merged into you, you may search their transcripts. You never wake them.
7. **The search bar.** The person has an agent that points at sessions, specs, artifacts and files. It is not a way to act.
8. **How to ask.** The `workshop` command of layer 3.

**Layer 2: detail at the moment it matters**

Every refusal from a lock says what happened and what to do next, so the agent does not have to remember a rule it read at the start. Examples:

- "Refused. Flight controller holds altitude-hold.md. Ask the person whether you should take it over."
- "Refused. You can read telemetry.md but not write it."
- "Refused. You do not own PID tuning chart. Ask the person whether you should be added as an owner."
- "Refused. motor-datasheet.pdf is a shared file with one copy. Edit that copy, at <path>."

**Layer 3: live facts on request**

The guide cannot say what this session holds, because that changes. Each session gets one small command, `workshop`, that asks the app. (The first proposal was `lemux`; that is already the terminal lemux's command, and a session working on lemux itself would get the wrong one.) It asks:

- what do I hold, what can I read, what artifacts do I own;
- who holds a given spec, who owns a given artifact;
- request to take over a spec, or to be added as an artifact's owner. This only raises the app's confirmation for the person; it grants nothing by itself.

**The search bar agent has its own guide**

Its job is different: it can read everything and change nothing. Its guide says what it may read, that it answers by pointing, and that it never acts or messages other sessions.

Open: whether the core guide is also shown to the person somewhere, so they can see what their sessions were told.

## 9. Permission

A message from one session is never the person's consent in another. A session may ask to take a spec or an artifact; only the person's confirmation in the app grants it. Deleting is always the person's own click. No agent changes the workshop by itself; a session may ask to take a spec or to own an artifact, and only the person's confirmation in the app grants it.

## 10. Migrating the folder in real use

One folder is in real use and must be migrated correctly. Other folders are not considered. What it has today (read 2026-12-22): specs in `docs/WIP_specs/` (9), `docs/completed_specs/` (7) and `docs/archive/` (1); no branch folders; lemux-app state in `~/.lemux/app.json`, which is one file for all folders (4 compacted originals, 1 side-quest link, 1 set of highlights).

**Before**
- Back up `~/.lemux/app.json`.
- No CLI may be mid-task: restarting the server closes every running CLI.
- Its main checkout is on `main` and clean.

**Specs**
- Move `docs/WIP_specs/` to `WIP_specs/` and `docs/completed_specs/` to `completed_specs/` with `git mv`, and create `todo_specs/`, `in_progress_specs/` and `staging_specs/`.
- The 9 specs from `docs/WIP_specs/` all land in `WIP_specs/`. Which of them are really To do, In progress or Staging is for the person to say, by dragging each to its group afterwards.
- Update every reference to the old paths: `CLAUDE.md`, `README.md`, two other docs, and links between specs.
- This is one change to that folder's repo and follows its own rules for changes (its changes go through a pull request).
- Every WIP spec starts unheld, with no readers. lemux-app shows, as a hint only, the session that last edited each one; the person hands each over by dragging.
- A spec with no `progress:` line shows no percent until its holder sets one.

**Sessions**
- Nothing about existing sessions changes: the list, names, side-quest links, compacted originals and highlights all keep working.
- `app.json` gains new keys (spec holders, artifact owners, shared files, merged sessions) beside the existing ones, which are not rewritten. A version number records that the migration ran, so running it twice changes nothing.

**Artifacts**
- Owners are seeded from the transcripts: every session that made or edited an artifact owns it. A session that only opened or linked one does not.

**Shared**
- Starts empty. The screenshots in that folder's `.lemux/files` stay where they are and are not shared files.

**Locks**
- A CLI that was already running has no hook. The locks apply to each session from its next start, so the migration ends with a restart of the CLIs.

**Rehearsal and checks**
- The migration is first run on a copy: a scratch clone of the folder and a copy of `app.json`, with `LEMUX_DIR` pointed at the copy.
- It passes when: the session count is the same before and after; every spec is listed in the right group; a search for the old paths finds nothing; a session that does not hold a spec is refused when it writes to it.
- Undo: restore the `app.json` backup and revert the one commit.

Open: `docs/archive/` holds one spec that also exists in `completed_specs/`. Proposed: leave `docs/archive/` alone.

## 11. Verify during the build

Each of these is assumed by the design and has not been tested. Testing it is part of building the feature that depends on it; none counts as done until its test passes.

- **Cut:** the test duty in section 4.
- **Spec lock:** a per-session hook can be handed to the CLI at start; it refuses a write by any session but the holder and a read by a session with no access.
- **A session asking to take a spec:** the request reaches the app, the app's confirmation is the only thing that passes it, and the session cannot pass it to itself.
- **Artifact lock:** the same hook refuses artifact tool calls for an artifact the session does not own.
- **One copy:** branch folders made without the spec folders and the shared-files folder (git sparse-checkout), with sessions on any branch reading and writing the single copy in the main checkout.
- **Merge:** two sessions reconciling by messages, including a session whose CLI is not running.
- **Search bar agent:** the corrected growth measure (7.2), and the token rule on Opus.
- **Migration:** the migration rehearsal and its checks (section 10).
- **The core guide:** it can be added to the system prompt of the real CLI in the terminal view, including when a session is resumed, and it is still there after Compact.
- **The `lemux` command:** a session can call it, and a take-over request made through it cannot succeed without the person's confirmation.

## 12. Build order

Proposed, for the owner to approve.

0. **Spikes first**, because they decide mechanisms. Run 2026-12-22; results in Appendix B:
   - a per-session hook handed to the CLI at start;
   - adding to the system prompt of the real CLI on start and on resume;
   - one copy of spec folders across branch folders with git sparse-checkout;
   - making a session end at a cut in the terminal view.
1. **State, the core guide and the `lemux` command.** Everything else reads and writes this state.
2. **Specs:** the five folders and groups, list, markdown viewer, holder and readers, the lock, passing with confirmation, read access by dropping on the working area, a session asking to take over. First, because the owner works from specs every day, and the lock built here is reused by steps 3 and 4.
3. **Artifacts:** the list with owners, adding and removing owners, the lock, a session asking to be an owner. Reuses the lock and the ask-first flow from step 2.
4. **The Shared column:** files and artifacts, drop from Finder, one copy. Reuses the one-copy mechanism proven in step 0 and the artifact sharing from step 3.
5. **Merge.**
6. **Cut.** Both Merge and Cut depend on the pieces above and on sessions messaging each other.
7. **The search bar agent with its token management.** The most independent piece.
8. **Rehearse the migration on a copy; then switch the installed command over.** Section 2: the command switches only after the rehearsal passes.

## 13. Dropped

Considered and removed; do not build: the wall, the test stand, Cast and jigs, Compare, Pull out, a Split button for specs, Merge and Compare buttons on the session, per-session access lists for shared artifacts, icons on terminal lines.

**The lemux manager agent.** Shelved 2026-12-20: an always-on agent that creates, splits, merges and deletes sessions is the sub-agent pattern, and the person does not want an agent doing these things. Dropped with it: the "Ask lemux" bar as a way to act, When rules, the note telling sessions a manager exists, and the derived actions (Three parts at once, Second pair of eyes, and so on). What survives (owner, 2026-12-21): the search bar agent of section 7, which points and never acts. The token management designed and tested for the manager now applies to it (7.1 to 7.8, Appendix A).

## Appendix A. The token experiment record

Referenced from section 7. The runs tested a mock of the shelved manager agent; the rules they support now apply to the search bar agent.

**Setup (2026-12-20).** A mock manager on Sonnet, started lean, in a scratch folder, driven by a script: send a message, tinify, measure, trim if needed, repeat. Scripts and data: `/private/tmp/claude-501/s/689168505593/scratchpad/mgr-exp/` (temporary).

### A.1 Run 1: 173 turns, 619 s, $4.26, no failed turn

- **Tinify every turn works without a terminal**, and every tinified or trimmed copy resumed.
- **It keeps the prompt cache.** Tinify's output for earlier turns was byte-identical on all 173 turns; normal turns read 95–99% of their context from cache.
- **Normal traffic grows slowly:** about 230–270 tokens a turn after tinify. 150 normal turns reached only 38,956, so no trim happened in normal use. First trim would come near turn 330 (extrapolated).
- **Messages sent to it were nearly all of the growth.** Tinify does not remove them: about 395 tokens of each event notice survived tinify, against about 59 for a find request.
- **A trim is expensive:** the next turn reads only the system prompt and tools from cache and rewrites 68–80K, about $0.30 on Sonnet against about $0.01 for a normal turn.
- **Sizing the cut by characters failed.** With 12 pasted logs (about 6,150 tokens each) in the conversation, the estimate was 13–21K too low, so the trim fired on almost every turn (gaps of 1–3 turns) and context sat at 73–85K instead of dropping to 60K. Prose is about 0.33 tokens per character, logs about 0.55; one factor cannot fit both. This is why 7.2 sizes by measured growth.
- **Catcher:** A fired through the log turns as intended, and kept firing afterwards because of the bad sizing. B never fired because it used the same estimate; it must use measured growth. C and D stayed silent, correctly.
- **Forgetting:** codeword from turn 2 gone after the first trim; a detail from three turns back recalled.

### A.2 Run 2: measured-growth sizing

132 turns (12 pasted logs to fill fast, then 120 normal turns with heavier notices, about 640 tokens of growth each), 592 s, $3.55, no failed turn.

- **Context stayed bounded:** after the first trim it moved between 54,670 and 80,416, a sawtooth with quiet stretches of 39 and 38 turns.
- **Three trims**, at turns 15, 54 and 92. Predicted against real context on the next turn: +1,124, +179, −4,576.
- **Catcher:** B fired on log turns 1–11 and missed turn 12. A and C never fired. The 120 normal turns were silent.
- **Cost on Sonnet at about 70K:** a normal turn about $0.02 with 97–98% read from cache; the turn after a trim about $0.21 (about 51K written fresh), once per ~38 turns here.
- **Flaw found: growth is charged one turn late.** "Next start minus own start" is this turn's reply plus the *next* turn's prompt. That is why B missed turn 12, would blame the turn before a single paste, and why the third trim was off by 4.6K. The corrected measure is written into 7.2 and is not yet tested.

### A.3 Not verified

- The corrected growth measure in 7.2 (run 2 used the one-turn-late form).
- Catcher A with correct sizing, and catcher C at all (neither was triggered in run 2).
- Trim cadence under light traffic (run 1: extrapolated to about every 88 turns; run 2 used heavier turns).
- Anything past 173 turns in one run.
- The paste rule (7.3) and the cold-cache trim (7.4), including how long the cache lasts.
- Running for days: date rollover changing the system prompt, cache expiry between rare wakes.
- Opus.
- The search bar agent running alongside live lemux-app sessions.
- Whether names lemux-app writes into transcripts are the names other sessions see; what a received message looks like in a transcript; waking a session whose CLI is not running.

## Appendix B. The spike record

Step 0 of the build order, run 2026-12-22 on Claude Code 2.1.355 with a small model, in scratch folders. "In the terminal" means confirmed in the real interactive CLI, which is what lemux-app's working area is. Scripts: `/private/tmp/claude-501/s/216733751813/scratchpad/` (`spike-hook/`, `spike-cut/`, `spike-onecopy/`; temporary).

### B.1 The lock hook: works

- **Handed over at launch** with `--settings <file>` holding a hook that runs before tool calls. No settings file of the person or the project is touched, and their own hooks keep running beside it. In the terminal.
- **Which session is calling:** the app sets `LEMUX_SESSION` on the CLI it starts and the hook inherits it. The hook's input also carries the transcript's id, correct for new, resumed and forked sessions. After `/clear` the transcript id changes and the variable does not: the variable says which session of the app, the id says which transcript.
- **Refusing:** the hook answers "deny" with a reason; the call is blocked although the CLI runs without permission prompts, and the model sees the reason, relays it and stops.
- **It fails open.** A hook that crashes or times out lets the call through. The script must catch its own errors and answer "deny" itself.
- **Covered:** Read, Write, Edit, NotebookEdit and Grep (each names its path), and connector (MCP) tools with their arguments. A sub-agent's calls go through the same hook under its parent's session.
- **Ways around it, measured:** a shell command (`cat spec.md`); `@spec.md` typed in the prompt, which attaches the file with no tool call; a search with no folder given; a symlink to the spec (the hook must resolve real paths).
- **Speed:** a shell script adds about 4 ms a call, about 12 ms when it also asks the app; a Node script about 70 ms.
- **Not tested:** sub-agents and connector tools in the terminal (headless only); background sub-agents; models other than the small one.

### B.2 The core guide in the system prompt: works with one extra flag

- **New session:** `--append-system-prompt-file` works, in the terminal.
- **Existing session:** the CLI records the system prompt on a conversation's first request and reuses it on every resume, so the guide passed at a later launch is ignored. Adding `--system-prompt-snapshot off` makes the CLI send the current text. It must be passed on every launch: leave it off once and the old record is used again. In the terminal.
- **Cost of that flag:** none in normal use. Measured over 13 turns beside a run without the flag: file edits, commits, a branch switch and relaunches all read from cache exactly as without it. The one cost: when the guide's text changes, each session's next launch rewrites its prompt cache once. So the guide must stay byte for byte the same between launches, with nothing live in it (no dates, no state).
- **After Compact:** the CLI's `/compact` keeps the guide (in the terminal). A tinify copy carries no recorded prompt, so it takes the text passed at launch.
- **Side quests:** a fork copies its parent's recorded prompt; with the flag it gets the guide.
- **Another way, kept in reserve:** a hook that prints the guide when a session starts also reached a resumed session. It arrives as conversation, not system prompt; whether it survives Compact is not tested.

### B.3 One copy across branches: works

- **Making a branch folder:** `git worktree add --no-checkout`, then `git sparse-checkout set --no-cone '/*' '!/WIP_specs/' …` (one exclusion per spec folder and for the shared folder), then `git checkout`. The folder holds everything but those folders. The setting is per branch folder; the main checkout is untouched.
- **Merging:** a branch merged into main, and main into the branch, with a spec edited and a spec moved between status folders in the main checkout in between: no conflict, and the spec folders never appeared in the branch folder.
- **A spec written into a branch folder by mistake:** git refuses to add it.
- **An existing branch folder** can be turned sparse later; a spec with uncommitted edits there is left in place with a warning.
- Tested with git 2.39.

### B.4 Cut: rewriting the transcript works; resuming at a message does not

- **Resuming at a message:** the CLI has a hidden option for it that works headless and is silently ignored in the terminal.
- **Rewriting:** A's file is shortened to the last record of the last kept turn; part 2 is a tinify copy of the shortened A with the later turns appended under a new id, the first of them linked to the last record of the copy. What matters is the file's name and an unbroken chain from each record to the one before it.
- **The owner's test, 6 turns cut after turn 3, headless and in the terminal:** A knew the codeword from turn 2 and nothing below the cut. Part 2 knew both codewords and all six turns.
- **A must not be running during the swap** (section 4).
- **Tinified or compacted before the cut:** both work, with the cut inside the shortened part or after it, and A and part 2 each knew exactly what they should. The CLI still shows the turns from before a `/compact` on screen, so they can be highlighted and cut; nothing needs refusing. Cutting before a compaction undoes it: A gets those turns back in full.
- **Part 2 holding parallel tool calls or an interrupted reply:** works. Parallel calls sit on side branches of the chain and must be carried with their results.
- **The script** passed a structural check of all 34 possible cuts across 5 saved sessions (no missing parent, no tool call without its result, no repeated id).
- **For the build:** the app's own reading of a transcript stops at a compaction, so the cut uses the script's walk to find the turn.
- **Not tested:** automatic compaction, and a session compacted more than once; sub-agents, skills and pictures in part 2; a part 2 too large for the context; code rewind in part 2 for the carried-over turns (expected not to work); deleting A after a cut.

## Appendix C. The build record

Kept as parts are built. "Checked live" means in real sessions through the app's terminal view, on a small model, in a scratch folder.

### C.1 Part 1: state, the core guide, the `workshop` command (built 2026-12-22)

- **State** is kept per folder in `app.json` under `workshop`: spec holders and readers, artifact owners, merged sessions. The rules are one file with unit tests.
- **The guide** is `web/agent-guide.md`, with the folder's path filled in at start. Checked live: a new session, a session made outside the app and then opened in it, and a session after `/compact` and after the app's Compact all knew it.
- **The command** is `workshop` (status), `workshop who <name>`, `workshop take <spec>`, `workshop own <artifact>`. `take` and `own` wait up to 100 seconds for the person's answer, then say the question is still showing. Checked live: a take-over stayed pending until answered; agreed, declined and unanswered each said so to the session.
- **Found and fixed:** a request pending during Compact now follows the session to its tiny copy; an answer is checked against the spec's status at that moment; a session could fetch the page and answer its own request (see section 5, "How the gate is kept").

### C.2 Part 2: specs (built 2026-12-22)

- **The lock** runs before Read, Write, Edit, NotebookEdit, Grep, shell commands, the artifact tools and the Docs connector. Checked live: a session that does not hold a spec was refused when it wrote to it and when it read it, relayed who holds it and asked whether to take over; read access let it read and not write; a pass took effect on the old holder's next edit; a new spec written in `WIP_specs/` made its writer the holder; one written in another status folder was refused.
- **Shell commands** are judged by the paths they name, with `cd`, `*` and upper or lower case allowed for: a spec the session cannot read is refused, so is writing to one it can only read (`sed -i`, `>`, `rm` and the like), a search over a spec folder holding specs it cannot read, and moving or copying between status folders. Still open: a command that hides the path (a variable, a script written first), `@spec.md` in the prompt, and a search with no folder named.
- **The hook** adds about 15 ms to a call and refuses when the app cannot be asked.
- **Branch folders** made by the app come without the spec folders and `shared_files/`. Checked live: a session on a branch read and edited the spec it held at the main checkout's path.
- **The page:** Specs in the left bar by status; the viewer; the open session's strip; dragging onto a session, the working area and a status group, with the label at the pointer; in-page questions; a session's request as a card. Checked in headless Chrome with real mouse drags, not yet by hand.
- **Decided while building:** a refused read tells the session it may ask to be let read, not only to take over; names of sessions are in quotes in questions and refusals (an unquoted name was misread as a phrase); a session's request card does not take the keyboard, so Enter in the terminal cannot approve it.
- **Not built:** the hint when a pull request is opened or merged; telling a session at its next message that it was given a spec (today it learns by running `workshop`).

### C.3 Parts 3 and 4: artifacts, a session's files, Shared (built 2026-12-22)

- **Artifacts** are listed for the whole folder with their owners. One met for the first time belongs to the sessions that made or changed it; after that its owners are whoever the person says. Dragging one onto a session gives it; the owner text on a row opens the owners, each with ×. The lock refuses an artifact tool call by a session that does not own it and tells it to ask.
- **A session's strip** shows its Specs, Files and Artifacts on one line; Files and Artifacts show the newest three and fold the rest.
- **The Shared column** is a rail with a count at the right edge. It opens on a click, and over the page while something is dragged onto it. Files come in from Finder or from a strip chip, and a name already there is refused. × on a shared file asks first, then moves it to the Trash.
- **Decided while building:** a file dragged from a strip is copied into Shared, not moved (moving a source file out of the project could break the code); names in Shared are compared without regard to upper and lower case; folders are refused; a session's Files leave out specs and files that no longer exist.
- **Not verified:** a drag from the real Finder (simulated in Chrome); files a session made through shell commands are not in its Files.

### C.4 Part 6: Cut (built 2026-12-22)

- "Cut here" is in the same bar as "Ask cc about this"; the lines that would leave are dimmed. There is no second question: the preview and the click are the question.
- **The owner's test, through the app's terminal view, five turns cut after the third:** A knew the blue codeword and the cat, and said no red codeword and no dog had been mentioned. Part 2 knew both codewords, both animals and the sum.
- The marker is a line above the terminal, "Cut here · continues in …", which opens part 2. Cutting again gives "part 3".
- A cut is refused while cc is working in A, and while A is also open in a terminal outside the app. A is backed up in `$LEMUX_DIR/cut-backups/` first and restored if anything fails.
- **Open:** the backups are never cleaned up and hold the full conversation; text typed and not sent in A's input box is lost when its CLI closes for the cut.
- **Not verified:** the refusals; a long or compacted session cut through the page (the transcript rules for those passed the spike's check of 34 cuts).

### C.5 Part 7: the search bar (built 2026-12-22)

- One conversation per folder, run a turn at a time only when asked, on Opus, with tools to read and none to write, in a folder of its own so it is not among the project's sessions. Before each question the app writes the folder's facts to a file and the agent reads it.
- **Run for real** on a scratch project (small model): it pointed at the right session, spec and shared file; asked to merge two sessions it pointed at them and said the person does that by hand. On the page the hits light, the rest fades and the Shared column opens.
- **Token rule, measured:** the fixed part is about 4,200 tokens; a question adds about 170 after tinify; one transcript exists at a time. With the limits lowered to force it, a trim dropped the oldest turns, the next question resumed on the trimmed conversation, an early fact was forgotten and a recent one kept, and catchers A and C fired and reached the bar in words.
- **Still unmeasured:** everything in Appendix A.3 at real size and on Opus; 7.4 stays off (cache writes are in the one-hour class, which suggests the threshold, but expiry was not tested).

### C.6 Part 8: the migration (script written, rehearsed on a copy)

- `web/migrate.ts <folder> [--dry-run]`. It checks the folder is the main checkout on `main` with no uncommitted changes to tracked files, backs up `app.json` and the specs git does not have, moves the two folders, makes the three new ones, updates every reference, stamps `app.json`, and writes an `undo.sh`. It commits nothing.
- **Rehearsal on a clone:** 11 specs in WIP and 6 in Completed; no old path left in any text file; a second run changed nothing; undo put everything back; the existing content of `app.json` byte for byte the same.
- **What section 10 did not expect:** 11 WIP specs, not 9, and 6 of them not in git; the old paths are named in 43 files (all comments and docs: no CI filter, Docker rule or lint setting depends on them); `CLAUDE.md` needs rewording by hand to describe the five folders; eight of cc's memory files for that folder name the old folders; one picture has the old path drawn in it; one spec is not a `.md` and will not be listed.
- **The real run, in order:** (1) every session finished, both lemux-app servers stopped; (2) the folder on `main`, up to date, nothing tracked uncommitted; (3) dry run, read the list, then the real run; (4) reword `CLAUDE.md`; (5) a branch, `git add -u` plus the three `.gitkeep` files (not `git add -A`, which would add the six uncommitted specs and loose images), commit, pull request; (6) stay on that branch until it is merged, then back to `main`; (7) switch the installed command to the workshop; (8) start lemux-app and reopen the sessions: the lock applies to CLIs started from then on; (9) drag each spec to its real group and holder.
- **Undo** is safe only straight away: it resets the checkout to the commit it started from.

### C.7 Part 5: Merge (built 2026-12-22)

- **Gesture:** a session dragged onto another session's row, "Merge into X", then the question with Cancel and Merge. A session onto its own side quest is refused in words.
- **Behind it:** A is asked for its report through a copy of itself that can only read, so A's own transcript is not changed and A need not be running. B gets the report as ordinary turns in its own conversation and may ask A's copy one question back. Both CLIs are closed and held shut while this runs; what was typed in B and not sent is put back when its terminal reopens.
- **Code:** a conflict is foreseen before the merge, so B decides whose version stays as part of the reconciliation; then a plain `git merge`, and on a conflict B resolves it in one more turn. The app checks A's branch really landed before it folds.
- **The fold is last.** If anything fails before it, B's transcript is put back as it was and nothing folds.
- **Run once for real,** two small sessions on branches that conflicted: A reported a rate change and a new filter setting; B kept its own rate, took the filter, asked A what a log showed; A said it had not read it; B resolved the file that way, committed the merge and flagged the open point. The spec, the side quest, the knot and the unsent draft ended up where they should.
- **Refused while:** either session is working, empty, being cut or open in another terminal; A's branch has uncommitted changes; B's folder has staged changes or is mid-merge; another merge is running.
- **A limit:** the list shows one branch at a time, so a session that was started on another branch has no row to be dragged onto B's branch. Sessions that started on B's branch and moved do have one.
- **Open:** deleting B leaves the sessions merged into it on disk and hidden, with no way to open them from the app.
- **Not verified:** a merge with no conflict; two sessions on the same branch; quitting the app mid-merge.

### C.8 All parts together (2026-12-23)

Typecheck, lint, formatting and 140 unit tests pass on the assembled build. Run once on a scratch project: the page loads with every part and no page error, a spec passed and read access given show in the list and the strip, and a session's CLI starts with the guide and the lock. Not done: a session by hand in a normal browser window, and the real migration (C.6).

### C.9 Removed (owner, 2026-12-23)

- **The Web view:** the Terminal | Web switch, the conversation drawn by the page and sent through the Agent SDK, its composer, the `/` command menu, permission questions, Rewrite, "Back to here", and `lemux-app --web`. The terminal is the only working area. A plain read-only drawing of a session's turns is kept, because Merge shows the folded-in sessions with it. With no SDK sessions, a session is working, open or idle; "needs you", "finished" and "stopped" are gone.
- **The Branches view:** the button and the map. The branch switcher at the top of the list stays.
- Merge now runs the receiving session's turns with the CLI itself, headless, not through the SDK.

### C.10 Installed, and the folder in real use migrated (2026-12-23)

- **lemux-app:** the workshop is two commits on the `lemux-app` branch (the workshop; the migration script), on top of two earlier changes that had been left uncommitted. The installed command runs it. Not pushed.
- **The folder in real use:** both old servers were stopped with no session working (seven idle CLIs closed). The script moved the two folders, made the three new ones and updated the references; `CLAUDE.md` was reworded to describe the five folders, that only the owner moves a spec, and that there is one copy in the main folder. The pull request was squash-merged after its checks (tests and lint) passed on GitHub; they could not be run locally. The folder is back on `main`.
- **After it:** the workshop started on that folder lists the same 40 sessions as before, 10 specs in WIP and 6 in Completed, 7 of the unheld ones with a last-editor hint, and 8 artifacts, 6 of them with owners.
- **cc's memory notes for that folder:** the old paths were replaced in the eight notes that named them, and the note on where specs live was brought up to date. A copy from before is in the migration's backup folder.
- **Left for the owner:** drag each WIP spec to its real status and holder; rebase the one open branch over the move; render one diagram again; one completed spec still lists the spec folders under `docs/`, as they were when it was written.
- **Backup and undo:** `~/.lemux/before-workshop/2026-12-22T13-35-50-437Z/`. The undo script no longer applies now that the move is merged.

### C.11 Status by hand (owner, 2026-12-23)

- **Every spec has a Status list** on its row and in its viewer; picking another status moves the file to that folder. Dragging onto a group still works. The drag alone was too well hidden.
- **The first status is called Draft** (it was shown as WIP): a spec still being written and not confirmed. When the owner confirms it, it goes to To do. Its folder is still `WIP_specs/`.
- **The page says "session" and "no session",** not "holder" and "unheld", for the one session that may edit a spec: "unheld" read as "not sorted into a status". Sessions are still told "holds" in the guide and in refusals.
- **Percentages:** a spec with no `progress:` line shows 0% in To do and 100% in Completed.
- **That folder's specs were sorted** from their own status lines: six stay in Draft; three are In progress with a progress line; one is Completed. The three percentages are estimates.
- **Specs are listed in the Shared column, not the left bar** (owner, 2026-12-23): they are there whichever session is open. A spec's row is its name, its percent and its bar; the Status list is only in the viewer. The left bar is Ask lemux, Sessions and the open session's Artifacts.
- **Tips** (owner, 2026-12-23): one line above the terminal says, when it applies to the open session, what can be done: compact a long session (with a Compact button), cut it where the topic changed, merge a finished side quest into its parent, share an artifact only this session has, hand over a spec no session has, use Ask lemux. One at a time, each with "Got it"; after three of one kind that kind is not said again. A session counts as long when its last request sent more than 100,000 tokens; the Compact button is outlined while it is.
- **Compact asks in a pop-up** that says what it does and keeps, not by a second click. **For ten seconds afterwards "Undo"** at the bottom throws the copy away and puts the original back in the list.
