# Short names for what you drag in

Everything dragged or clicked into the prompt goes in as a short alias, such as `[image 1]`, instead of a long path. cc is given what the alias stands for when the message is sent.

Items marked "(owner, date)" are settled. "Proposed" items stand unless the owner says otherwise.

Mock-up: https://claude.ai/artifact/FzxULq7USUtKwcowAsLkAM. Drag from the session list and from the Specs · Shared tab.

## The aliases

The shape is `[kind: short name]`. The kind always stays (owner, 2026-12-26), because a spec, a session and a widget can share a name.

| Brought in | Typed today                                                | Alias                    | Stands for                       |
| ---------- | ---------------------------------------------------------- | ------------------------ | -------------------------------- |
| Session    | `the session “Battery pack” (its transcript: /…/8f3c.jsonl)` | `[session: Battery pack]` | the path of the snapshot made    |
| Spec       | `/…/in_progress_specs/frame_layout_spec.md`                | `[spec: frame layout]`   | the spec's path                  |
| Image      | `/…/.lemux/files/1798283550470-Screenshot_….png`           | `[image 1]`              | the image's path                 |
| File       | `/…/shared_files/parts-list.csv`                           | `[file: parts-list.csv]` | the file's path                  |
| Folder     | `/…/motors`                                                | `[folder: motors]`       | the folder's path                |
| Artifact   | nothing                                                    | `[artifact: Build log]`  | its link                         |

Widgets use the same shape, `[widget: Flight time]`. They are built in `session_widgets_spec.md`, not here; this spec only has to let a new kind be added.

## Naming rules (proposed)

- Images are numbered, counting from 1 in each session.
- Everything else keeps its own name: no folder, no upload number in front, and for a spec no `_spec.md` and spaces for underscores.
- A name longer than 30 characters is cut, ending in `…`. Square brackets and line breaks in a name are dropped.
- The same thing brought in twice in one session gets the same alias.
- A different thing whose alias is taken gets a number: `[file: notes.md 2]`.

## What cc gets

On send, each alias in the message is explained beside it, not in it:

```
What the names in this message stand for:
- [image 1] = /…/.lemux/files/1798283550470-Screenshot_….png
- [spec: frame layout] = /…/in_progress_specs/frame_layout_spec.md
```

- The person's message stays as typed.
- Only aliases that are in the message are explained, in every message that has them.
- The path is looked up when the message is sent, where it can have moved: a spec changes folder with its status. So a spec is remembered by its name, not its path.
- If what an alias stands for is gone, cc is told that instead of being given a dead path.

## Keeping them

- Aliases are kept per session and survive a restart of the app and a resumed session.
- A side quest starts with its parent's aliases, since it has the parent's conversation (proposed).
- When sessions are merged, the one that stays keeps its own aliases. The others' are not brought over (proposed).

## An alias that was edited

The prompt is cc's own terminal, so an alias is plain text and can be broken by editing. When a sent message has something shaped like an alias that is not one of the session's, cc is told that it stands for nothing and to ask, and the person sees a toast naming it. Text in brackets that does not start with one of the kinds is left alone.

The mock-up warns while typing. The app cannot be relied on to know what is in the CLI's prompt before it is sent, so the warning comes on send.

## Where in the code

- `web/app/app.js`: `insert`, `insertPath` and `refer` type into the CLI. `attach` (dropped files), `bringSpec` and `bringIn` (sessions) call them, and `bring` in `web/app/parts/shared.js` (Shared files). All of them should go through one function that asks the server for the alias.
- `web/server/app.ts`: `lockSays` already answers `UserPromptSubmit` with added context through `told` in `web/server/lock.ts`. The explanation is added there, next to the notes. Today it returns early when there are no notes.
- `web/bin/lemux-lock`: the hook that carries the prompt to the app. Check what it does when the app does not answer: the message must still go through.
- Naming is a pure function with tests of its own.

## Not in this spec

- Coloured chips in the prompt: the terminal shows text only.
- Typing an alias by hand to find something, or completing one.
- Rewriting paths in messages already sent.

## Done when

- Each kind in the table goes in as its alias, by every way it can be brought in today, and artifacts can be dragged in too.
- cc can open `[image 1]`, `[file: …]`, `[spec: …]` and `[session: …]` from a message that has only the alias.
- A spec that changed status after it was dragged in is still found.
- After restarting the app, an alias from earlier in the session still works.
- Two different files with the same name get different aliases, and the same file twice gets one.
- A broken alias shows the toast, and cc does not guess.
- Typecheck, lint and tests pass.
