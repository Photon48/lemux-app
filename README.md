<p align="center">
  <img src="assets/banner.svg" alt="lemux-app: every Claude Code session of a folder, in one window" width="100%">
</p>

<p align="center">
  <img src="assets/open.webp" alt="Six terminals all called claude. Typing lemux-app turns each one into a row of a single list." width="100%">
</p>

<p align="center">
  Run <code>lemux-app</code> in a project. Its <a href="https://claude.com/claude-code">Claude Code</a> sessions are on the left,<br>
  and the real <code>claude</code> CLI for the one you pick is on the right.
</p>

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/Photon48/lemux-app/HEAD/install.sh | bash
```

Then, in any project:

```sh
lemux-app
```

<details>
<summary>Or clone it yourself</summary>

```sh
git clone https://github.com/Photon48/lemux-app.git
cd lemux-app
./install.sh
```

</details>

**Needs:** [Claude Code](https://claude.com/claude-code), Node 20 or newer, and
`git`. Built and used on macOS. On Linux, the terminal library is compiled
during the install, which takes `python3`, `make` and a C++ compiler.

> [!WARNING]
> Sessions run **without permission prompts**, as with
> `claude --dangerously-skip-permissions`. Use it in projects where you are
> happy for Claude to run commands and edit files unasked. The server listens on
> your own machine only.

## What you can do

### Ask a side quest

Select words in an answer and ask about them. A new session opens that knows
everything the first one did, while the first one carries on with its work. The
words stay lit, with a link to the side quest.

<p align="center">
  <img src="assets/side-quest.webp" alt="Words selected in an answer, a question typed under them, and a side quest opening under its session in the list." width="100%">
</p>

### Let one session read another

Drag a session into the terminal. It goes in as a short name, such as
`[session: Battery pack]`, and Claude is told where its transcript is when you
send the message, so it can read what was decided there. Files, folders, images,
specs and artifacts work the same way.

<p align="center">
  <img src="assets/refer.webp" alt="A session dragged from the list into another one, which reads it and applies the same fix." width="100%">
</p>

### Draw it, and point at part of it

**Canvas** opens a drawing board beside the terminal, one for each session.
Draw a loop around part of it with **Region** and drag its name into the
terminal: Claude gets a picture and a list of what is inside. It looks each
time, so what you draw there later is seen too. Claude never draws on it.

### Give a bigger change its own branch

Each git branch gets its own folder (a git worktree) and its own list of
sessions, so work there leaves `main` alone. The switcher at the top moves
between branches.

A spec gets all of that by itself. Starting one makes its branch, folder and
pull request; its work is saved and pushed as the session goes, and each percent
is a point it can go back to. Drag it to **Completed** to merge it into `main`
as one commit.

<p align="center">
  <img src="assets/branches.webp" alt="The branch switcher opened, a branch picked, and its session running in a worktree of its own." width="100%">
</p>

### Compact a long session

**Compact** keeps every message, drops the tool output, and puts the small copy
in the original's place. It runs
[tinify-claude](https://github.com/Photon48/tinify-claude), which comes with
the install.

<p align="center">
  <img src="assets/compact.webp" alt="/context shows 587k tokens, Compact runs, /context shows 69.5k tokens, and the conversation carries on." width="100%">
</p>

### And the rest

- **Keep sessions running.** Each one you open keeps going while you look at
  another. A pulsing dot means Claude is working.
- **Keep the list tidy.** Rename, archive, or delete to the Trash.

```sh
lemux-app ~/code/app  # another folder
```

## Update or remove

Run the install line again to update. To remove it:

```sh
~/.lemux-app/install.sh --remove && rm -rf ~/.lemux-app
```

## How it works

Claude Code already saves every session as a transcript in `~/.claude`.
lemux-app lists the ones that belong to your folder and runs `claude --resume`
on the one you pick, in a terminal inside the page. It has no database. The few
things it remembers itself, such as what you archived, are in
`~/.lemux/app.json`.

## Credits

Grown out of [lemux](https://github.com/Photon48/lemux), which does this from
tmux. The canvas is a fork of
[Excalidraw](https://github.com/excalidraw/excalidraw), in
[excalidraw/](excalidraw/README.md).

## License

MIT. See [LICENSE](LICENSE). Excalidraw is MIT too, with a licence of its own:
[excalidraw/LICENSE](excalidraw/LICENSE).
