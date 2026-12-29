# Focus: fewer sessions, side quests answered in place, a highlight that keeps up

Items marked "(owner, date)" are settled. "Proposed" items stand unless the owner says otherwise.

The pictures of the result are two boards on the Web UI page of the brand concepts canvas:

- "Web UI: focus (try it)": https://claude.ai/artifact/HadHM91WWUGqKaEn8MvMdw#artboard-WebUiFocus
- "Side quest and highlight, step by step": https://claude.ai/artifact/HadHM91WWUGqKaEn8MvMdw#artboard-SideQuestSteps

Where this text and a board disagree, this text wins. The boards use a made-up drone project.

## Goal

The person sees only the sessions they are working on, asks a quick question without leaving the session, and highlights text without lag. Colours, fonts and layout stay as they are.

## 1. Sessions: only what is being worked on

Decided (owner, 2026-12-29): "I care about sessions I'm actually actively working on. I don't care about the others."

- The list is headed "Working on". A session is in it when one of these is true:
  - it is the open session;
  - cc is working in it;
  - cc is waiting on the person in it;
  - the person used it in the last 2 hours.
- A row where cc is working says "working" at its right, and its square pulses. A row where cc is waiting says "your turn", in Peach.
- Proposed: "cc is waiting on the person" means cc has finished or asked something in that session and the person has not opened it since.
- Every other session is under one line, "Older", below the list (owner, 2026-12-29: "some drop down that still breaks down, x days ago"; "no need to give a number").
  - It is folded until clicked, and shows no count.
  - Inside, sessions are grouped by day, newest first: "Earlier today", "Yesterday", "3 days ago", and so on.
  - Opening one puts it in the list, as any used session.
- Proposed: Older goes back 30 days. Anything before that is found by Search only, as today.
- Search is unchanged: it finds every session, whatever its age.
- The nudge "Older sessions are not listed. Type in Search to find one." is reworded to point at Older.

**What is lost:** a session used yesterday is no longer in view without a click.

**Where in the code:** `web/app/parts/listed.js` (`isListed`, `RECENT`), the list's render in `web/app/app.js`, `web/app/parts/nudges.js`.

## 2. A side quest is answered where it was asked

Decided (owner, 2026-12-29): "I don't want to open a whole session for them. When they ask the question, we give the answer right there with a hover to see. If they decide to make it a session, it opens as a new session."

**Asking**

- Highlighting words cc wrote opens a field directly under them, already focused. Enter asks. Escape, or a click elsewhere, closes it.
- The "Side quest" button goes. Enter on an empty field asks "tell me more about this", as today.
- Highlighting what the person is typing themselves offers nothing, as today.

**The answer**

- The answer opens in a card under the highlighted words. Until it arrives the card says "cc is answering…".
- The session the question was asked in keeps working. Nothing is typed into it and it is not interrupted.
- A card holds one question and its answer. There is no second question in a card (owner, 2026-12-29: "follow up does mean continue in a session").
- The card has two actions: "Continue in a session" and "Close".
- After the card closes, the words stay marked in Tuscan Sun. Pointing at them shows the card again.
- Marks and their answers are kept: they are there after a reload and after the app restarts.

**Continuing**

- "Continue in a session" opens a new session under the one it came from. It already holds the question and the answer, and the person carries on from there.
- From then on it is a side quest as today: listed under its parent, and merged back the same way. Its marked words open that session.
- An answer that was not continued is not a session: it is not in the list, not in Older and not in Search.

**Proposed**

- An answer in a card only reads. It changes no file and moves no spec. Changing something is a reason to continue in a session.
- How it is answered: the server makes the same copy of the conversation a side quest gets today (`--resume <parent> --fork-session`), without a terminal, asks the one question and returns the text. "Continue in a session" opens that same copy in a terminal, so nothing is asked twice.
- Deleting a session deletes its cards' answers too, as it deletes its side quests today.
- Side quests made before this change stay as the sessions they are.
- Any nudge that explains side quests is reworded to match.

**What is lost:** starting a side quest that opens at once as a full session. It now takes the first answer, then one click.

**Where in the code:** `web/app/app.js` (`#askbar`, `offer`, `$('#ask-go').onclick`, `spots`, `lightCli`), `web/server/app.ts` (the fork in the terminal's start, `parent` and `marks` in the saved state), `web/app/parts/nudges.js`.

## 3. A highlight that keeps up

Decided (owner, 2026-12-29): "highlighted text is slow and highlight is not nicely following text."

Today cc draws the highlight itself. Each move of the mouse goes to cc and back before the highlight is redrawn, so it trails the pointer, lands between letters and stays where it was when the text scrolls.

- The highlight is under the pointer at once, with no visible lag.
- It covers whole letters, from the letter the drag began on to the one under the pointer.
- It moves with the text when the terminal scrolls.
- Cmd+C copies it. Nothing is put on the clipboard without that, as today.
- It is in Electric Aqua, with dark letters.
- Proposed: the page draws it, with the terminal's own selection (what an Option-drag does today), and keeps the drag from cc. Clicks and the wheel still go to cc.

**A trial comes first.** The first step of the build is to try this in the real terminal. If the drag cannot be kept from cc without breaking clicks or scrolling inside cc, the build stops there and the owner is told, before parts 1 and 2 are affected.

**Where in the code:** `connect` in `web/app/app.js` (the mouse handlers, the OSC 52 handler, `selectionBackground`).

## Out of scope

- Colours, fonts, layout and motion: as built in `simpler_web_ui_spec.md`.
- cc's own "Jump to bottom" label.
- More than one question in a card.
- Ask lemux, widgets, specs and merging.
