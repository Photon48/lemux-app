<p align="center">
  <img src="assets/banner.svg" alt="lemux-app: every Claude Code session of a folder, in one window" width="100%">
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

- **Switch between sessions.** Each one you open keeps running while you look
  at another. A pulsing dot means Claude is working.
- **Start a side quest.** Select words in an answer and ask about them. A new
  session opens that knows everything the first one did, and the words stay lit
  with a link to it.
- **Work across branches.** Each git branch gets its own folder (a git
  worktree) and its own list of sessions. The switcher at the top moves between
  branches; **Branches** shows them all as a map.
- **Compact a long session** down to just the conversation. This uses
  [tinify-claude](https://github.com/Photon48/tinify-claude), which you install
  separately.
- **Point one session at another.** Drag a session, file or folder into the
  terminal and its path is typed in for you.
- **Keep the list tidy.** Rename, archive, or delete to the Trash.

```sh
lemux-app --web       # conversations drawn as a web page, instead of the terminal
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
tmux.
