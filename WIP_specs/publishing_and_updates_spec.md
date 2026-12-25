progress: 0

# Publishing and updates spec

Status: draft, not agreed. "(owner)" marks what the owner said. Everything else is proposed. Section 9 has the questions that need an answer before this goes to To do.

## 1. Why

- People may be using the open source project as their own workstation while we keep changing it (owner).
- Whatever we build needs an update script, so that people can update cleanly, when they decide to (owner).

## 2. Where things stand (2026-12-23)

- `Photon48/lemux-app` is private on GitHub, with no tags and no releases. The install line in the README only works for people with access. It has to be made public before anyone else can install or update.
- "Update" today means running the install line again. It pulls whatever was committed last, finished or not.
- lemux-app runs straight from its checkout, and the page is read from disk on every load. Changing the files under a running lemux-app gives a new page talking to an old server.
- Nothing checks that a new version starts, and there is no way back if it does not.
- What lemux-app remembers is in `~/.lemux/app.json`. A key it lacks gets a default. There is no way to change something already saved when its meaning changes.

## 3. What a person sees

1. lemux-app tells them that a version is out. Nothing is installed by itself.
2. They run `lemux-app update` in a terminal, when it suits them.
3. It shows what is new in every release since theirs.
4. If lemux-app is open, it says for how many folders and asks before closing it. Sessions working at that moment are stopped; conversations are kept.
5. It ends on the new version, or back on the old one with the reason.

Also `lemux-app update --check` (only look), `lemux-app update --yes` (do not ask) and `lemux-app --version`.

## 4. Releases

- A release is a git tag, `v0.2.0`. Its message is the release notes. People get releases, never the commits in between.
- A new install gets the newest release too, not the latest commit.
- A published tag is never moved or deleted. A bad release is fixed by the next one.

## 5. The update

In order. Until step 4, nothing has been touched.

1. Fetch the releases from the official repository, also for someone whose copy is a fork.
2. Stop, and change nothing, if they have edited lemux-app's own files or have commits of their own. Say which files, or give the merge command. A `package-lock.json` that npm rewrote does not count as an edit.
3. Show the notes and close lemux-app (section 3). Refuse if the command was run from a session inside lemux-app that would be closed with it.
4. Set aside the installed dependencies and a copy of `app.json`, and switch to the release.
5. Run the **new** release's `install.sh`: dependencies, starting the server once on an empty folder to see that it works, and any change to `app.json` (section 6).
6. If anything in 4 or 5 fails, or is interrupted, put back the code, the dependencies and `app.json`.
7. If the machine died halfway, lemux-app says so instead of starting, and the next `lemux-app update` puts things back before it goes on.

Step 5 has to be right in the first release: the update script that runs is always the one people already have, so anything a later release needs must be reachable through that release's own `install.sh`.

## 6. Changing what is already saved

- `web/steps.ts` holds a list of numbered changes to `app.json`, empty at first. Each runs once per machine and keeps a copy of the file from before.
- A step is needed only when something already saved moves, is renamed or changes meaning.
- They run during the update, or when lemux-app starts if someone updated by hand with git.
- Not covered: changes to people's own project folders, as the first migration was. If a release ever needs that, it gets its own spec.

## 7. Publishing

`./release.sh 0.2.0`, run by the owner:

1. Checks that the branch is `lemux-app`, committed, and not behind GitHub, and that typecheck, lint, formatting and tests pass.
2. Drafts the notes from the `feat` and `fix` commit subjects since the last release, or takes a file.
3. Sets the version, commits and tags, on this machine only.
4. **Rehearses:** installs the previous release in a scratch folder with a copy of the owner's `app.json`, and updates it to the new one. If that fails, the commit and tag are taken back.
5. Shows the notes, asks, then pushes the branch and the tag together and makes the GitHub release page.

`--dry-run` stops after the rehearsal and takes everything back.

## 8. Building and checking

- **Files:** new `update.sh`, `release.sh`, `web/steps.ts`, `web/server/parts/update.ts`; changes to `install.sh`, `lemux-app`, `app.ts`, `nudges.js` and the README.
- **`CLAUDE.md` stays short (owner):** two lines at most. Releases go out only through `release.sh`; a change to something already saved needs a step in `web/steps.ts`.
- **Tests:** a normal update across several releases; a failing install put back; a cut-off update recovered; own edits and own commits left alone; a copy without history; steps run once.
- **By hand, before the first release:** closing a running lemux-app, a real install and update between two scratch releases, and the notice in the page.

## 9. Open questions

1. **Looking for new versions.** The workshop spec says nothing runs in the background. The proposal: ask GitHub at most once a day while lemux-app is open, sending nothing about the person, with a setting to turn it off. The alternative is to look only when someone runs `lemux-app update --check`; then most people will not know a release exists. *Proposed: once a day.*
2. **Where it is said.** *Proposed: a nudge above the terminal, plus a line in the terminal at start.* By the rule for nudges, someone who has pressed "Got it" for three releases gets no more of them in the page; the terminal line stays.
3. **People who changed the code.** *Proposed: stop and give them the merge command.* The alternative is to try the merge for them, which can leave them with conflicts.
4. **Making the repository public.** When, and is it part of this work or separate? The first release depends on it.
5. **The first version number.** *Proposed: 0.1.0, which `package.json` already says.*
6. **tinify-claude** is fetched at its latest commit on every install, so a release can change after it was tested. *Proposed: leave it for now; pin it to a commit later if it causes trouble.*
