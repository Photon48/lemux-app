# Session widgets

A widget is a small live page that cc writes on the spot to show something: a picture with a slider, a diagram you can click. Widgets appear in a bar beside the terminal, belong to the session that made them, and can share numbers, so changing one changes the others.

Built from scratch, not on the old canvas (owner, 2026-12-26). Items marked "(owner, date)" are settled. "Proposed" items stand unless the owner says otherwise.

Mock-up, which is the reference for look and behaviour: https://claude.ai/artifact/FzxULq7USUtKwcowAsLkAM. Its drone, numbers and answers are samples. Where this spec and the mock-up differ, this spec is right, and it says so at each place.

## The bar

- One bar on the right with two tabs, **Widgets** and **Specs · Shared** (owner, 2026-12-26). Not two columns. The second tab holds what the Shared column holds today, unchanged.
- No count on the tab, and no widget marks in the session list (owner, 2026-12-26). "Latest" has no count either (owner, 2026-12-26; the mock-up still shows "2 of 3").
- The bar folds to a strip with both tab names. Clicking a name opens that tab. It starts open on Widgets (proposed).
- The Widgets tab shows the open session's widgets and changes with the session.
- When a widget arrives while the tab is not in view, the tab's name lights up until it is opened. Nothing opens by itself.
- With no widgets to show, the tab says that asking something makes one land there.
- A new widget slides in at the top and the others move down. 
- While cc is making a widget, a placeholder with its title and code being typed stands where it will land, as in the mock-up (owner, 2026-12-26). The code is made up; it only shows that work is going on.
  - **Start:** cc runs `workshop widget "<title>"` before it writes the file. The app cannot tell by itself: its hook hears of a file only once the code is complete. The command must be a step of its own, not sent together with the file, or it arrives too late.
  - **While it runs:** the made-up code goes on for as long as the writing takes. For a widget that is being changed, the placeholder stands in its place and the old one returns if nothing comes.
  - **End:** the file arrives, and the placeholder turns into the widget. If cc's turn ends, is interrupted or fails without a file, the placeholder goes away.
  - If cc did not announce it, the widget just appears.
  - With reduced motion the placeholder stands still.
- In a narrow window the bar moves under the terminal, as in the mock-up (proposed).
- Something dragged over the bar to be shared brings up the Specs · Shared tab, as the Shared column opens today.

## Which widgets show

- The three latest, newest on top (owner, 2026-12-26).
- The lock keeps a widget until it is unlocked or cleared (owner, 2026-12-26). Locked ones are listed above the rest, under "Kept", and do not count toward the three (proposed).
- Kept widgets and the newest one are open; the others fold to their title and open on a click (proposed; not in the mock-up).
- A widget that cc changes counts as the newest again, in place of a second copy.

**Cleared, never deleted** (owner, 2026-12-26). A cleared widget leaves the bar and keeps its file and values. What clears one:

- **Clear**, beside "Latest": every unlocked widget.
- **×** on a widget: that one, locked or not.
- A fourth unlocked widget, whether new, reopened or just unlocked: the oldest unlocked one. Unlocking puts a widget back in its place by age, so an old one may be cleared at once.

Clear, and a widget pushed out by a fourth, show a short message saying what was cleared and that its line in the chat opens it again.

**Opening one again** (owner, 2026-12-26): scroll to where it was made in the chat and click it. It comes back as the newest, unlocked, with the values it had.

- The click also opens the bar if it is folded and switches it to Widgets.
- If the widget is still in the bar, the click scrolls to it and lights it up briefly.
- The line of a cleared widget looks different from that of one in the bar (in the mock-up: dimmed, with "open").

The chat is cc's own terminal, so what is clicked is the widget's name. cc is told to write `[widget: Flight time]` where it mentions one. The app finds that text in the terminal wherever it stands, colours it, puts a mark in the left margin as side quests have, and both can be clicked. If this proves unreliable with the real CLI, list the cleared widgets at the bottom of the tab instead, and tell the owner.

## Using a widget

- **At rest**, it can be dragged from anywhere on it (owner, 2026-12-26). Its controls do nothing and look slightly dimmed.
- **One click makes it live** (owner, 2026-12-26). That click only wakes it. It gets a bright outline and its controls work. Its title bar still drags it.
- A click elsewhere or Esc puts it to rest. One is live at a time.
- Lock, expand and × work without waking it.
- **Expand**, at the top right, opens it in a large popup (owner, 2026-12-26). It is the same widget, live at once, not a copy. ×, Esc or a click outside closes the popup and does not clear the widget.

## Mentioning one in the chat

- Dropping a widget on the terminal types `[widget: Flight time]` at the cursor (owner, 2026-12-26). The alias, and how cc is told what it stands for, are those of `drag_aliases_spec.md`.
- For a widget, cc is told its file and its values when the message is sent.
- Only widgets in the message are told to cc. Moving a slider sends nothing (owner, 2026-12-26).

## Linked widgets

Widgets of one session can share numbers, so that moving one changes the others (owner, 2026-12-26).

- Each session has one set of named numbers, such as `battery` and `arm`. Widgets do not talk to each other; they read and set these.
- A widget says which it sets and which it uses.
- A number worked out from others, such as total weight, has one formula that every widget uses. It cannot be set, so there are no loops.
- When a number changes, every widget that uses it is redrawn, and those that changed glow briefly. Under each widget, ⇄ names the ones in the bar it is linked to.
- A cleared widget's numbers still count.
- Links stay inside a session (proposed).

## How it is stored (proposed)

In the main checkout, `.lemux/widgets/<session id>/`:

- `<name>.html`: one file per widget. Changing the file changes the widget.
- `numbers.json`: the shared numbers and their values.
- `formulas.js`: what is worked out from them, loaded into every widget.
- What is locked, cleared and in what order is the app's own record, not cc's to write.

`.lemux/` must not be committed. Git does not ignore it today (2026-12-26), so add it to what is ignored.

A widget's file is plain HTML, CSS and JavaScript. It begins with a small block of JSON: its title, what it sets and what it uses. lemux gives every widget the app's colours, in light and dark, and three calls: read a number, set a number, be told when one changes.

## Safety

- Each widget runs in a frame with scripts allowed and nothing else: no access to the app's page, its server, files or cookies, and no network.
- The app takes messages only from the frames it made, and only the calls above. A widget can set only the numbers it said it sets.
- A widget that fails shows its error in its place in the bar, and the others go on working. cc can read the error.
- Formulas run in the frames, never in the app's page or server.

## The lock

Without a spec In progress a session cannot change the project's files. It must still be able to write in its own widget folder, and in no other session's.

## What sessions are told

In `web/agent-guide.md`, which every session in lemux gets, above "Artifacts". Not in `CLAUDE.md`, which only sessions working on lemux itself read. It says only when to make a widget. Where and how is the answer to `workshop widget "<title>"`: the file's path, how it is written, and the numbers the session already has. So the guide stays compact, and cc has the rest when it needs it.

```markdown
## Widgets

The person has a widget bar beside this terminal. To explain or diagram something for them, make a widget, not an artifact. Do so whenever you explain how something works, changes or fits together; not for a fact, a short answer or a report on your work. First run `workshop widget "<title>"`, as a step of its own: the person sees it being made, and you are told where and how to write it. To change a widget, use its title again; do that rather than add a near copy. Use an artifact only when the person asks for one, or the page must be shared or kept outside this session.
```

It goes live only together with the bar. The artifact tools tell sessions to make artifacts for explainers, so test that the guide wins.

## Nudge

One, in `web/app/parts/nudges.js`, for a session with a widget in the bar that has never had one mentioned: drag a widget onto the terminal to ask about it.

## Where in the code

- `web/app/index.html`: `#shared`, `#work`. `web/app/parts/shared.js` and `shared.css`: the column that becomes the second tab, and its folding. Widgets get a file of their own in `web/app/parts/`.
- `web/server/lock.ts`: what a session may write.
- `web/bin/workshop`: the new `widget` command, also listed at the end of the guide.
- `web/server/app.ts`: `guideFor` fills in the guide; the page is told of changes over `/api/events`.
- `web/public/js/canvas.js` has an older sealed frame that reports its height. It is worth reading, not reusing.

## Open

- Should a side quest start with its parent's widgets? Proposed: no. Its bar starts empty.
- Merging sessions: do the widgets of the merged ones come along? Proposed: yes, cleared, so that nothing is lost and the bar does not fill up.

## Done when

- cc, asked to explain something visual, writes a widget and it appears without a reload.
- Of three such requests in fresh sessions, all three make a widget and none an artifact; a plain question makes neither; "make me an artifact" makes an artifact.
- The placeholder shows before cc has written the file, turns into the widget, and does not stay behind when cc is interrupted.
- Asked to change a widget, cc changes it and no second one appears.
- The rules for three, lock, clear and reopening hold, and values are kept, also after restarting the app.
- A widget can be dragged from its slider while at rest, and its slider moves only when live.
- Expand, close and keep work, and × in the popup does not clear.
- Moving a number in one widget changes the others that use it, in the bar and after one is reopened.
- A widget cannot reach the network or the app's page; there is a test of the frame's limits.
- A session with no spec can write its own widgets and nothing else in the project.
- Typecheck, lint and tests pass.
