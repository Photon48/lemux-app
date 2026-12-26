# lemux-app

## Nudges

A nudge is one line above the terminal that tells the person, at the moment it applies, about something they can do: compact a long session, cut it where the topic changed, merge a finished side quest, share an artifact, ask lemux. They exist because the big features are gestures (drag, highlight) that nobody finds by looking.

- **Where:** `web/app/parts/nudges.js`. Each nudge is one entry in `NUDGES`: a `kind`, an `about(session)` that is its trigger (it returns what the nudge is about, or nothing), what it `says`, and optionally one button.
- **Rules:** one at a time, in the order of the list; "Got it" silences it for the thing it was about; three of one kind and that kind is never shown again, unless it is marked `news` (it reports something that happened, such as a session moving a spec).
- **When you add a big feature that is hard to find, or worth a reminder on some condition, add a nudge for it.** Give it a trigger that is a fact the page already has (ask the server for a new one only if it must, as `long` is), and say in one sentence what the person can do and how.
- A nudge never acts by itself and never explains how the app works in general: it is about the open session, now.
