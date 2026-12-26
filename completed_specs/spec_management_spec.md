# Spec management spec

Written 2026-12-26 from the owner's bug report of that day.

**Build state, 2026-12-26.** Built on the branch `spec-management`, in the folder `lemux-app-spec-management` beside the main checkout. Merged into `lemux-app` on 2026-12-26 (pull request 1) and running since the app was restarted that day. Checked there with the project's full check (193 tests) and on a made-up project in a second copy of the app, acting as the person and as two sessions.

- **Built:** the table and the one move operation; a spec keeping its session through To do; the percent in the app's records with its migration; `workshop move`, `progress`, `override`, `branch`, and `take` with no question for a spec nobody holds; the code rule with the free hand and the side quest; history; moves made outside the app with "Put it back"; the old-path refusal; rename in the viewer; the three nudges; the "not committed" mark; the guide.
- **Cut (owner, 2026-12-26):** the mark on a branch that changed with no session building there; the viewer's mark that the text changed since To do; the read-only spike. They guarded a rare case, and what is built already covers it: changed files show in git as uncommitted, and the history shows each override. If the case ever bites, it is a new spec.
- **Not yet tried for real:** the hook on a prompt with a real CLI (tried with a stand-in program); the pull request check against GitHub. The end of a turn was seen for real on 2026-12-26: an open override closed by itself.
- **On going live:** every project's app reads its specs' `progress:` lines into its records and takes them out of the files, and every session with no In progress spec can no longer change code until it starts one or is given a free hand.

It changes parts of `completed_specs/workshop_spec.md` (sections 1, 5 and 8, and C.11); where the two differ, this one is meant to win once it is confirmed.

Markers, as in the workshop spec: "(owner, date)" is settled. "Proposed" is the author's and stands unless the owner says otherwise. The first draft left ten questions open. On 2026-12-26 the owner asked the author to choose; the choices are in section 9 and are written into the sections they touch.

The model: https://claude.ai/artifact/U8LXC5rp6sSjNw6o1EwNtj ("Spec movement simulator"). It runs these rules on a made-up project: every move can be tried as the person or as a session. If the two ever differ, the spec wins.

## 1. What went wrong

Seen on 2026-12-26 in a real project:

- **A Draft spec had a progress bar.** Nothing stops a percent being written on a spec in any status.
- **A session asked to move a spec back to Draft could not.** It changed what it could reach: it rewrote the status line in the spec's text to "draft" and deleted the `progress:` line. The file stayed in `in_progress_specs/`, so the app went on showing In progress. The session then told the person everything on its side was ready.
- **Nothing ties code to a spec's status.** A session can change a branch whether its spec is a Draft, waiting in To do, or finished.
- **A spec moved to To do and back to Draft came back held by nobody.** This spec, the same day. The session that wrote it could no longer edit it or read it, and had to ask to take it over.
- **A session said its hold on a spec "has expired", and that the app "rejected the override".** Reported by the owner the same day, from another project. Nothing in the app expires a hold, and there is no override command yet: `workshop override` is answered "no such request". What the session met is not known from here. The ways a hold really ends today are listed in section 3, and most of them are by accident.
- **A session cannot tell the statuses apart.** The guide gives each one a few words. Nothing says what a status means, who edits the spec there, or what ends it.

The causes, in the code as it is:

- **A move to To do or Completed deletes the spec's record** (`moved` in `web/server/workshop.ts`): its holder and its readers. Nothing remembers who had it, so a move back cannot return it.

- **Status has two writers that do not know each other.** The folder is moved by the person only (`moveSpec` in `web/server/app.ts`). The spec's text is edited freely by its holder and can say any status it likes.
- **Percent is a line of text.** The holder edits `progress:` like any other line, in any status. The page fills in 0% for To do and 100% for Completed when the line is missing (`sofar` in `web/app/app.js`), so a percent on screen is not always one that exists.
- **A move checks one thing:** that the target folder has no file of that name. It does not look at the percent, the session or where the spec came from.

## 2. Principle

**One operation changes a spec's status.** The drag, the Status list, a session's command and an automatic move all call it. It checks the rules, then does every part of the move, or none of it. No other code moves a spec file.

- **The rules bind everyone, the person included (owner, 2026-12-26: hard rules, kept by the program).** A drag onto Completed at 80% is refused in words, like a session's request.
- **The rules are one table** in `web/server/workshop.ts`, with a unit test for every pair of statuses, so the page, the command and the lock cannot disagree.
- **What this reverses:** the workshop spec said only the person moves a spec, and sessions are told so today. Sessions now change status through the app (owner, 2026-12-26). They still never move the file themselves; the lock keeps refusing that.
- **The program stops wrong states, not the session (owner, 2026-12-26: sessions kept telling the person to move specs, and the person does not want to be the one who has to).** A move the table allows is made by the session, at once, with no question. What is refused is refused for everyone. What a session did is recorded and shown, and the person can move it back.

## 3. Status

### The five statuses

What each one means (owner, 2026-12-26: a session has to be able to tell To do from In progress). This table is the definition. The guide carries it word for word (section 7), and the rest of this spec is how the program keeps it.

| Status | What it means | Who edits the text | Percent | Code | How it leaves |
|---|---|---|---|---|---|
| **Draft** | Still being written, not agreed yet | Its session, freely | None | Locked | The person says it is good → To do |
| **To do** | Agreed and waiting to be built | Override only | None, or kept if it was paused | Locked | A session makes the branch and pull request → In progress |
| **In progress** | One session is building it on its branch | Override only | 0 to 100, set by the holder | Open, on that branch only | It reaches 100 → Staging |
| **Staging** | Built; its pull request is open and waiting to be merged | Override only | Fixed at 100 | Locked | Pull request merged → Completed. A fix is needed → back to In progress |
| **Completed** | Merged and final | Override only | 100 | Locked | Never |

### One truth

- **The folder is the status, and the only place it is said.** `workshop` and `workshop who` already report it from the folder.
- **A spec's text says no status and no percent.** Proposed: the lock refuses an edit that would leave a `status:` or `progress:` line among the first lines of a spec, and says where each one lives: "The folder is the status. To change it, run: workshop move …".
- **A session changes status with `workshop move <spec> <status>`.** It is the same operation as the person's drag.

### Which moves are allowed

Proposed, built on the owner's rules of 2026-12-26 (marked).

| From | To | Allowed when | What the move does |
|---|---|---|---|
| Draft | To do | always | its text is agreed: from here it changes only through an override; its session and readers stay as they are |
| To do | In progress | a session is named to hold it, and its branch exists | that session becomes the holder; the percent starts at 0 if it has none |
| In progress | Staging | the percent is 100 | the percent stops changing |
| Staging | Completed | the percent is 100 (owner), and its pull request is merged if it has one | its session is dropped |
| In progress | Completed | the percent is 100 (owner), and its pull request is merged if it has one | its session is dropped |
| Staging | In progress | always | the percent can change again |
| In progress, Staging | To do | always | the percent is kept and stops changing (owner); its session and readers stay as they are |
| To do, In progress, Staging | Draft | always | the percent is removed (owner); its holder edits it freely again; its session and readers stay as they are |
| Draft | In progress, Staging, Completed | never | refused: a spec is confirmed in To do first |
| To do | Staging, Completed | never | refused: it has not been built |
| Completed | any | never | refused: Completed stays as it is |

### Who holds a spec

**The rule (owner, 2026-12-26):** a spec does not lose its session by passing through To do.

Proposed:

- **A spec keeps its session from Draft to Staging.** A move between Draft, To do, In progress and Staging leaves its holder and readers as they are. Only Completed drops them; its history says who built it.
- **A move changes the holder in two cases only:** the person starts the spec with another session, or a session moves a spec nobody holds into Draft or In progress. The session that held it becomes a reader, as when a spec is passed.
- **This reverses the workshop spec,** which gave a To do spec no holder, and the code that deletes the record on the way in.

### A session does not lose its spec

**The rule (owner, 2026-12-26):** sessions must not keep losing their specs.

How a hold ends today, and what becomes of each:

| Today a hold ends when | After this spec |
|---|---|
| the spec is moved to To do | it stays |
| the spec is renamed | it stays (section 6) |
| the session is compacted and the copy takes its place | it stays: everything goes to the copy (below) |
| the person passes the spec to another session | it ends: the person chose it. The session that had it becomes a reader |
| the spec is Completed | it ends: there is nothing left to hold |
| the session is deleted | it ends. The app names the specs it holds before the person confirms, and each row then says "last held by …" |

Proposed:

- **Compacting passes everything to the copy (owner, 2026-12-26).** What the session holds and can read, its open override, and what it is asking for go to the compacted copy, and come back if the compact is taken back. A merge does the same for the session merged into. Today the code does this for held specs and readers (`replaced` in `workshop.ts`), but a spec the session had in To do is lost, because To do keeps no record. A test covers a compact with a spec in each status.
- **A hold has no timer.** Nothing ends it but the three events above that the person causes or the work finishes.
- **Taking a spec nobody holds asks no question.** `workshop take` on it is granted at once: it is taken from no one. Today it waits for the person's click, and after 100 seconds with no answer the session is told "No answer yet", which reads as a refusal.
- **A session that loses a spec is told at its next turn,** in one line: which spec, who has it now, and why. It does not find out from a refused edit.
- **`workshop` says what changed:** "You held ci_cd until 14:02. The person passed it to Storm alerts."
- **An override is refused for two reasons only:** the spec does not exist, or no reason was given. It is never refused because of who holds the spec.

### When the text can change

**The rule (owner, 2026-12-26):** a spec has to stay changeable while it is built: at 90% something in it may need updating. The owner asked which was best, free edits or an explicit override the session has to run. Chosen: the override (section 9, choice 7).

| Status | How its text changes |
|---|---|
| Draft | its holder edits it freely |
| To do, In progress, Staging, Completed | through an override only, the holder included |

Proposed:

- **One rule for a session to learn:** a Draft is open; after that the text is agreed, and changing it is a step the session takes on purpose, with a reason.
- **Why not free edits while it is built:** a session at 90% could rewrite the spec to match what it built, and nobody would see it. With an override each change after Draft is a line in the spec's history: who, when and why.
- **It costs one command and no question.** The person is never asked.
- **The refusal names it:** "Refused. ci_cd is In progress, and its text is agreed. To change it, run: workshop override ci_cd "<why>"."
- **A change to what is to be built is followed by the percent.** The holder sets it again: a spec at 90% that gains a section is no longer at 90%. In Staging that means moving it back to In progress first.
- **A spec that is being rethought goes back to Draft,** where its holder edits freely and its percent is removed.

### Who can make a move

There are three triggers, and all three go through the one operation (owner, 2026-12-26).

- **The person, by hand:** any allowed move, by dragging or from the Status list. A refused move says why at the pointer.
- **A session, for its own spec:** any allowed move of a spec it holds, or of one no session holds, with `workshop move`. At once, with no question to the person (section 9, choice 1). Moving a spec no session holds into Draft or In progress makes that session its holder.
- **A session, as the last step of an action.** The moves that follow from work are made by the session that did the work, and the app checks the fact at that moment:

  | The session has just | It moves the spec to | The app checks |
  |---|---|---|
  | been told by the person that the draft is good | To do | nothing: this one rests on the person's word |
  | made the worktree, branch and pull request | In progress | the branch exists |
  | finished building | Staging | the percent is 100 |
  | merged the pull request, or seen it merged | Completed | the percent is 100 and the pull request is merged |

  A fact is looked up when the move is asked for. Nothing watches in the background.
- **Not a session's to move:** a spec another session holds. It asks to take it over with `workshop take`, which the person confirms. This and deleting are the only questions left.
- **The person sees every move a session made:** a line in the spec's history, and a nudge above the terminal ("Storm alerts moved storm_alerts to Staging") with a button that moves it back.

### What one move does

In this order, and all undone if a step fails:

1. Checks the table. A refusal says the rule and the next step: "Refused. ci_cd is at 80%. A spec is Completed only at 100%."
2. Moves the file.
3. Updates the app's records: the session, the readers, the percent.
4. Writes one line to the spec's history (section 6).
5. Tells the page, and tells the session the spec's new path.

### Override: changing an agreed spec, or one that is not yours

**The rule (owner, 2026-12-26):** a session changes the text of a spec it cannot edit freely through an override: its own once it has left Draft, a Completed one, or one that is not its own, for an update while it is built, for bookkeeping, or to bring an older spec in line with a newer one. The person is not stopped because the spec belongs to someone else. An override is for changing the spec when that is needed. It is never a way to act on a spec.

Proposed:

- **The command:** `workshop override <spec> "<why>"`. The reason is required. No click from the person.
- **Which specs:** every spec except a Draft the session holds: its own from To do on, a Completed one, and one another session holds, a Draft included.
- **A spec another session holds** stays that session's. That session is told at its next turn that the text changed, by whom and why, so it reads the spec again before building on.
- **What it opens:** that one session's edits to that one spec's text. It closes when the session runs `workshop override <spec> done`, when the spec moves, or when the session's turn ends. It has no timer: an edit is never refused halfway through a turn because time ran out.
- **What it does not do, each refused by the program:** move the spec, change its percent, make the session its holder, or unlock code. A Completed spec stays Completed at 100. A status or percent line in the text is still refused.
- **The session is told so at the moment it matters.** The refusal on a Completed spec names the override and its limit: "Refused. units is Completed. If its text has to be changed, run: workshop override units "<why>". An override changes the text only. It does not reopen the spec or let you build from it: new work is a new spec." An override adds the text and nothing else: a move or a code change the session could not make without it is still refused, with "An override is for the spec's text only." The holder of an In progress spec goes on building while its override is open.
- **The person sees it.** While it is open, the spec's row shows which session is editing under an override. Each one is a line in the spec's history with the session, the reason and when.

## 4. Progress

Rules from the owner, 2026-12-26:

- A percent exists only once a spec has entered In progress.
- It changes only while the spec is In progress.
- In To do and Staging it stays as it was and cannot change.
- A spec is never Completed below 100.
- A spec that goes back to Draft loses its percent.

**How they are kept (proposed):**

- **The percent is the app's record, not a line in the file.** It is kept beside the spec's session in the app's records. A session cannot edit it, so the rules cannot be got round by editing text, and a percent change no longer leaves an uncommitted edit in the main checkout.
- **The holder sets it with `workshop progress <spec> <0-100>`.** The app refuses unless the caller holds the spec and it is In progress: "Refused. ci_cd is in Staging, where its percent does not change. Move it back to In progress first."
- **Migration:** each existing `progress:` line is read into the records once and taken out of the file. A line on a Draft spec is dropped.
- **The cost:** the percent is no longer in git. It is on this machine with the rest of the workshop's records.

**What the page shows:**

| Status | Percent |
|---|---|
| Draft | nothing: no number, no bar |
| To do, never started | nothing (today it shows 0%) |
| To do, paused | the kept percent, bar dimmed |
| In progress | the percent, live |
| Staging | 100, bar dimmed |
| Completed | 100 |

## 5. Code follows the spec

**The rule (owner, 2026-12-26):** a session cannot change the project's code unless the spec it is building is In progress.

**Proposed, in the program's terms:** a session's write to a file of the project is refused unless that session holds a spec that is In progress, and the file is on the branch that spec remembers.

- **Always allowed:** reading anything it may read; writing a Draft spec; shared files; files outside the project (its scratch folder, its memory).
- **Refused without an In progress spec:** the file tools (Write, Edit, NotebookEdit) on any file in the main checkout or a branch folder; shell commands that write to a path they name; and the git commands that change a branch (commit, merge, rebase, cherry-pick, revert, reset, checkout, restore, stash, apply, push, pull).
- **The refusal says what to do:** "Refused. You hold no spec that is In progress, so you cannot change the project. ci_cd is in To do: ask the person to start it."
- **A spec remembers its branch:** the branch of the folder its session works in when it is started. Shown on the spec's row. Code is unlocked on that branch only.

**What follows from the rule:**

- **Staging is closed too.** To fix something a review found, the session moves the spec back to In progress (one command, no question) and to Staging again when done.
- **A side quest holds nothing.** It may change code while its parent holds a spec that is In progress, and it cannot edit the spec (section 9, choice 3).
- **After a Cut, part 2 holds nothing** until the person passes it the spec.
- **A session with no spec cannot fix a typo,** unless the person has given it a free hand (section 9, choice 2).

**How strong it is.** The file tools are refused reliably. A shell command is judged by the paths and git commands it names, so one that hides them (a script written first, `npm run …`) gets through: the same gap the spec lock has.

**The gap is accepted (owner, 2026-12-26).** Two backstops were proposed and cut: a mark on a branch that changed with no session building there, and a spike on starting a session with the project folder read-only. The case is rare, and files changed that way still show in git as uncommitted.

## 6. Keeping it true

- **A history for every spec.** Each move is recorded: when, from, to, the percent, and who: the person, a session, or the app. Shown at the foot of the viewer. It answers "why is this here?" and keeps the percent a move to Draft removed.
- **Moves made outside the app** (Finder, `git mv` in a terminal, a `git pull`). The app reads the folders fresh every time, so it sees them, but no rule was checked. Proposed: the app remembers where it last saw each spec. A spec found somewhere the table does not allow from there is marked on its row with the reason and a "Put it back" button. It is never moved back without the click.
- **The same check marks:** a spec whose text carries a status or percent line that got in through the shell; two specs with one name in two folders; an In progress spec with no session.
- **A session using the old path after a move** is told the new one. Today a write to the old path is answered with "A new spec starts in WIP_specs/", which is the wrong advice.
- **Renaming a spec.** Records are kept by file name. The rule for carrying them over exists (`renamed` in `workshop.ts`) and nothing calls it, so a renamed spec loses its session, and would now lose its percent. Proposed: the lock refuses a rename by shell, and the viewer gets a rename that keeps the records.

## 7. What sessions are told

`web/agent-guide.md` changes in these places:

- The list of five folders, a few words each, becomes the table of the five statuses in section 3, word for word.
- New: you edit a spec freely only while it is a Draft you hold. After that its text is agreed: change it with `workshop override <spec> "<why>"`, and set the percent again if what is to be built changed. Do not ask the person to move it for you.

- "You never move a spec from one status folder to another" becomes: the folder is the status; change it only with `workshop move`; never write a status or a percent into a spec's text. Move your own spec yourself when the work calls for it (section 3), and never ask the person to move one for you.
- "Keep the `progress:` line … up to date" becomes: set the percent with `workshop progress`, which works only while the spec is In progress.
- New: you change the project's files only while you hold a spec that is In progress.
- New: `workshop override` opens the text of an agreed spec, or of one you do not hold, for a change that is needed. It is not a way to act on a spec: it moves nothing and unlocks no code.

`workshop` with no arguments also says each held spec's percent, and whether the session can change code now and under which spec.

Nudges, by the rule in `CLAUDE.md`: "X is at 100%. Move it to Staging." with a button, shown to the session that holds it; and, after a refused write, "This session holds no spec that is In progress, so it cannot change code."

## 8. What else is missing

Asked for by the owner: gaps in spec management beyond the ones reported. Each is handled above or by a choice in section 9.

| Gap | Where |
|---|---|
| The rules were not checked for the person's own moves | section 2 |
| Moves outside the app skip every rule | section 6 |
| No record of who moved a spec, when, or why | section 6 |
| A session keeps using a spec's old path after a move | section 6 |
| Renaming a spec drops its session | section 6 |
| A spec moved to To do and back comes back held by nobody | section 3 |
| A session is not told what each status means | sections 3 and 7 |
| A session loses a spec by accident, and learns it from a refusal | section 3 |
| Taking a spec nobody holds waits for a click | section 3 |
| An agreed spec can be rewritten with no record of why | section 3, choice 7 |
| Two specs with one name share one record | section 6 |
| Side quests, Cut and spec-less sessions under the code rule | section 5, choices 2 and 3 |
| 100% is whatever the session says it is | choice 4 |
| Completed is not tied to the pull request really being merged | choice 5 |
| A move leaves an uncommitted change in the main checkout, and nobody owns committing it | choice 6 |
| A spec's text can be rewritten while it is being built, after the person approved it in To do | choice 7 |
| A Completed spec moved by mistake cannot be reopened | choice 8 |
| Sessions started outside the app, and the person's own terminal, are bound by none of this | accepted: they are not part of the workshop |
| A spec named with `@` in the prompt, and a shell command that hides its path, still get past the lock | known since the workshop spec; not solved here |

## 9. Choices

The author's, made at the owner's request on 2026-12-26. Each stands unless the owner says otherwise.

1. **A session makes every allowed move of its own spec by itself.** No click from the person. The first draft of this spec made three moves wait for a click; the owner did not want to be asked (2026-12-26). The program refuses what is wrong, for everyone, and shows the person what a session moved, with a button to move it back. The one thing this gives up: a session can call its own draft ready. That is cheap to undo and shown at once.
2. **Work with no spec: a free hand.** The person can let one session change the project without a spec. Off by default, shown on the session's row, switched by the person only. A typo should not need a spec, and the exception stays visible.
3. **A side quest works under its parent's spec.** It may change code while its parent holds a spec that is In progress. It cannot edit the spec.
4. **The holder sets the percent.** Counting it from task boxes was the other choice. The check on a claimed 100 is the pull request: Completed needs it merged.
5. **Pull request facts are checked at the move, not watched.** The session that opens or merges the pull request makes the move itself; the app asks git and GitHub at that moment and refuses a move to Completed whose pull request is not merged. A project with no pull requests skips the check.
6. **The app does not commit.** A moved spec is marked "not committed" on its row until someone commits it. Spec folders are outside the code rule, so a session can always commit a spec.
7. **After Draft, a spec's text changes only through an override, its holder included.** The other choice was free edits by the holder until Staging. The override is one command with a reason and no question, so an update at 90% is not held up, and it is the only one of the two that leaves a record of why an agreed spec changed.8. **Completed is final in status, not in text.** It never moves again and stays at 100; a follow-up is a new spec. Its text can be changed through an override (section 3), with a reason, on the record.
9. **Staging needs 100.** This goes further than the owner's rule, which lets a percent stay in Staging: "built" means all of it, and below 100 a spec would sit in Staging with no way to reach Completed.
10. **Code is unlocked on one branch:** the one the spec remembers from when it was started.

## 10. Verify during the build

- The lock can work out a spec's text after an Edit and refuse a status or percent line, without slowing other calls.
- The code rule does not get in the way of a session that only reads, runs tests or writes a Draft spec.
- The list of git commands in section 5 against what sessions really run.
- A session whose CLI gets a new session id outside the app (resumed in a terminal) keeps what it held.
- A move is all or nothing: a failure after the file has moved puts it back.
- A move while the holder's CLI is in the middle of an edit to the spec.
- The migration of `progress:` lines, on a copy of a folder in real use first.

## 11. Build order

Proposed.

1. The table and its tests; the one move operation, which keeps a spec's session through To do; the page's drag, Status list and pass go through it and show refusals.
2. Percent in the records: `workshop progress`, the migration, the page, the lock on status and percent lines.
3. `workshop move` with its fact checks, the nudge with "move it back", `workshop override`, the guide.
4. The code rule.
5. History, the checks on outside moves, old paths, rename, the nudges.
6. The free hand and the "not committed" mark.
