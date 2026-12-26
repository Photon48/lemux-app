progress: 0

# Publishing and updates spec

Status: draft. "(owner)" marks what the owner said or decided. Everything else is proposed. The questions are answered (section 8); what is left before To do is the owner reading it.

## 1. What this is for

Four things, and nothing else:

1. **Same versions for everyone (owner).** lemux-app, its dependencies and Claude Code are the versions we tested together, so a person's own Claude Code or setup cannot break lemux-app.
2. **Folders keep working (owner).** A folder already set up with lemux-app moves safely to what a newer lemux-app expects.
3. **Updating is simple (owner).** One command, run when the person chooses.
4. **The repository goes public (owner),** with nothing in it about any other project.

## 2. Where things stand (2026-12-26)

- The repository is private, has no license, no tags and no releases.
- lemux-app runs whichever `claude` is on the person's PATH, and starts it with flags that depend on the Claude Code version (`--system-prompt-snapshot off`, `--append-system-prompt-file`, `--settings`). A different version on their machine can break it.
- Node dependencies are installed with `npm install`; tinify-claude is fetched at its latest commit. Two installs of the same lemux-app can differ.
- "Update" is running the install line again. It takes the latest commit, checks nothing, and has no way back.
- A folder's version stamp does not work: `workshop.ts` writes the current number over whatever was saved, every time it reads. lemux-app cannot tell that a folder is from an older version.
- The stamp is in `~/.lemux/app.json`, on one machine. The spec folders it describes are in the project's git. A second machine, or a second person, cannot see what the folder is at.
- The only folder upgrade so far, `web/migrate.ts`, was written for one folder and is run by hand. It is careful (dry run, backup, undo script, commits nothing) and is the model for section 4.

## 3. Same versions for everyone

**lemux-app carries its own versions. No Docker (owner).**

- A release is a git tag, `v0.2.0`. It fixes the Node dependencies (lockfile, installed with `npm ci`), the Claude Code version, the tinify-claude commit and jq.
- lemux-app installs its own copy of Claude Code, inside its own folder, and runs only that one, with its self-update turned off. The person's own `claude` is not touched and no longer matters.
- Node itself stays the person's: 20 or newer, checked at install. Carrying our own Node is left for later, if versions cause trouble.
- To check when building: how the copy is installed (the agent SDK already brings one), and that sessions last used by a newer Claude Code in the person's own terminal still open in ours.

Why not Docker: the sessions are Claude Code working on the person's project, so they would run in the container too. They would lose the person's tools and logins, the project's installed dependencies would not run there, everyone would log in to Claude Code again, and existing sessions are found only if the folder has the same path inside. A sandbox for sessions is a different goal and would be its own spec.

## 4. Folders keep working

- **A stamp that works.** The folder's layout version is in a small file in the folder, committed with it. `app.json` has a version of its own. Neither is overwritten by reading.
- **Numbered steps.** `web/steps/` holds the upgrades in order, each from one version to the next. `migrate.ts` becomes step 1.
- **When a folder is opened,** lemux-app compares the stamp with what it expects:
  - the same: it opens.
  - older: it shows what would change (folders moved, files edited, folders made) and asks. Nothing is changed before the person agrees.
  - newer: it changes nothing and says to update lemux-app.
- **Before a step runs:** no session is working in the folder (lemux-app knows; `migrate.ts` could not), it is the main checkout, and the files it would touch have no uncommitted changes.
- **A way back:** a backup of `app.json` and of files git does not have, and an undo script. Nothing is committed: the commit is the person's.
- **Folders are upgraded when opened, not during the update.** The update cannot know which folders exist or are in use.
- What needs no step: the guide and the lock settings, which are written again at every start.

## 5. Updating and publishing

**Knowing a release is out (owner):** while lemux-app is open it asks GitHub at most once a day whether there is a newer release, sending nothing about the person. A setting turns it off. It is said as a nudge above the terminal and as one line in the terminal at start. Nothing is installed by itself.

**`lemux-app update`**, run by the person:

1. Shows what is new in each release since theirs.
2. Stops and changes nothing if they have edited lemux-app's own code.
3. Asks before closing a running lemux-app. Conversations are kept.
4. Switches to the release, installs its fixed versions, and starts the server once to see that it works.
5. If anything fails, puts the old version back and says why.

**`./release.sh 0.2.0`**, run by the owner:

1. Runs the checks (typecheck, lint, formatting, tests).
2. Runs the check of section 6: the release stops if a private name is found.
3. Drafts the notes from the commits.
4. Rehearses the update from the previous release in a scratch folder, with a folder at the old layout.
5. Asks, then pushes the tag.

The first release is `v0.1.0`.

## 6. Going public

The repository is made public as part of this work (owner), under the MIT license (owner). There is to be nothing in it about any other project (owner).

What was found on 2026-12-26: lemux-app's own files named a private project that lemux-app was being built and tested on, and described its work. None of it has reached a public repository.

Before it is made public, in this order:

1. **The files.** Done 2026-12-26: two mock-ups, one comment and the completed workshop spec are reworded.
2. **The history.** Done 2026-12-26: every commit was rewritten and force-pushed; a search of the whole history finds nothing. There are no pull requests or issues. The cleaned history was then pushed to a fresh GitHub repository, so no old commit is kept there. Still to do: the owner deletes the old copy, renamed `lemux-app-old` and private; the local `workshop` branch still has the old wording and must not be pushed.
3. **What a text search cannot see.** Done 2026-12-26: the README's animations are rendered from a script that uses a made-up weather app, and the script was read. `demo.gif`, the old tmux demo that showed the owner's first name, was not used anywhere and is removed.
4. **The license.** Done 2026-12-26: `LICENSE`, MIT, and a line in the README.
5. **Made public** 2026-12-26, on the owner's word.

**So it does not come back:** `release.sh` searches the files and every commit since the last release for the names in a list, and stops if it finds one. The list is on the owner's machine, in `~/.lemux/`, never in the repository. Sessions here are told the rule: an example uses a made-up project.

## 7. Building and checking

- **Order:** section 6 first, since nobody else can install until the repository is public. Then fixed versions and the update command, then the folder steps, then the first release.
- **`CLAUDE.md` stays short (owner):** two lines at most. Releases go out only through `release.sh`; a change to a folder's layout or to what is saved needs a step in `web/steps/`.
- **Tests:** every step against a folder at the version before it; a folder newer than the app left alone; a failed update put back; own edits left alone; the private-name check stopping a release.
- **By hand, before the first release:** an install and an update between two scratch releases, and a real folder upgraded and undone.

## 8. Decided (2026-12-26)

- No Docker (owner).
- lemux-app looks for a new release once a day, with a setting to turn it off (owner).
- Making the repository public is part of this work (owner).
- MIT license (owner).
- Nothing about any other project in lemux-app (owner).
- Proposed and not objected to: the person's own Node; the notice as a nudge and a terminal line; `v0.1.0` first; the tinify-claude commit fixed per release.
