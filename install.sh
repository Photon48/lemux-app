#!/usr/bin/env bash
# lemux-app installer. Run it from a checkout, or straight from the web:
#
#   curl -fsSL https://raw.githubusercontent.com/Photon48/lemux-app/HEAD/install.sh | bash
#
# What it does, all inside your home folder and without sudo:
#   1. gets the files  — uses the checkout it is run from, else clones to ~/.lemux-app
#   2. the server      — installs its node dependencies
#   3. compacting      — tinify-claude, and jq if you have none, into its own vendor/ folder
#   4. the command     — links lemux-app into ~/.local/bin
#
# Safe to re-run (it updates in place). To undo:  install.sh --remove
set -euo pipefail

REPO="${LEMUX_APP_REPO:-https://github.com/Photon48/lemux-app.git}"
TINIFY_REPO="${TINIFY_CLAUDE_REPO:-https://github.com/Photon48/tinify-claude.git}"
DEST="${LEMUX_APP_HOME:-$HOME/.lemux-app}"
BIN_DIR="${LEMUX_BIN_DIR:-$HOME/.local/bin}"

say() { printf '%s\n' "$*"; }
die() { printf 'lemux-app: %s\n' "$*" >&2; exit 1; }

# Compact runs tinify-claude, which reads transcripts with jq. Both stay inside
# lemux-app's folder: no slash command, no line in your shell's rc file.
JQ=1.8.1
vendor() { # folder
  local dir="$1" os arch sum
  mkdir -p "$dir"
  if [[ -d "$dir/tinify-claude/.git" ]]; then
    git -C "$dir/tinify-claude" pull --ff-only --quiet || die "could not update tinify-claude"
  else
    git clone --depth 1 --quiet "$TINIFY_REPO" "$dir/tinify-claude" || die "could not clone $TINIFY_REPO"
  fi
  say "added    tinify-claude"

  command -v jq >/dev/null 2>&1 || [[ -x "$dir/jq" ]] && return 0
  case "$(uname -s)" in Darwin) os=macos ;; *) os=linux ;; esac
  case "$(uname -m)" in arm64 | aarch64) arch=arm64 ;; *) arch=amd64 ;; esac
  case "$os-$arch" in
    macos-arm64) sum=a9fe3ea2f86dfc72f6728417521ec9067b343277152b114f4e98d8cb0e263603 ;;
    macos-amd64) sum=e80dbe0d2a2597e3c11c404f03337b981d74b4a8504b70586c354b7697a7c27f ;;
    linux-arm64) sum=6bc62f25981328edd3cfcfe6fe51b073f2d7e7710d7ef7fcdac28d4e384fc3d4 ;;
    linux-amd64) sum=020468de7539ce70ef1bceaf7cde2e8c4f2ca6c3afb84642aabc5c97d9fc2a0d ;;
  esac
  curl -fsSL "https://github.com/jqlang/jq/releases/download/jq-$JQ/jq-$os-$arch" -o "$dir/jq.part" ||
    die "could not download jq"
  node -e 'const f = require("fs").readFileSync(process.argv[1]);
    process.exit(require("crypto").createHash("sha256").update(f).digest("hex") === process.argv[2] ? 0 : 1)' \
    "$dir/jq.part" "$sum" || die "the jq download is not the file it should be"
  chmod +x "$dir/jq.part"
  mv "$dir/jq.part" "$dir/jq"
  say "added    jq"
}

main() {
  local link="$BIN_DIR/lemux-app"

  if [[ "${1:-}" == "--remove" ]]; then
    [[ -L "$link" ]] && rm "$link" && say "removed  $link"
    [[ -d "$DEST/.git" ]] && say "the files are still in $DEST — delete that folder to finish"
    return 0
  fi

  command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 ||
    die "Node 20 or newer is required — https://nodejs.org"
  (($(node -p 'process.versions.node.split(".")[0]') >= 20)) ||
    die "Node 20 or newer is required, you have $(node -v)"

  command -v git >/dev/null 2>&1 || die "git is required"

  # Where are the files? Next to this script when run from a checkout;
  # otherwise (piped from curl) clone or update them.
  local here="" src="${BASH_SOURCE[0]:-}"
  if [[ -n "$src" && -f "$(dirname "$src")/lemux-app" ]]; then
    here=$(cd "$(dirname "$src")" && pwd)
  else
    if [[ -d "$DEST/.git" ]]; then
      git -C "$DEST" pull --ff-only --quiet || die "could not update $DEST"
      say "updated  $DEST"
    elif [[ -e "$DEST" ]]; then
      die "$DEST already exists and is not a lemux-app checkout — move it, or set LEMUX_APP_HOME"
    else
      # only what runs: the readme's pictures stay on GitHub
      git clone --depth 1 --filter=blob:none --sparse --quiet "$REPO" "$DEST" &&
        git -C "$DEST" sparse-checkout set web || die "could not clone $REPO"
      say "cloned   $DEST"
    fi
    here="$DEST"
  fi

  say "installing node dependencies…"
  (cd "$here/web" && npm install --include=dev --no-audit --no-fund --no-update-notifier --loglevel=error </dev/null) ||
    die "npm install failed"
  vendor "$here/vendor"

  if [[ -e "$link" && ! -L "$link" ]]; then
    die "$link exists and is not a link — move it out of the way and run this again"
  fi
  mkdir -p "$BIN_DIR"
  ln -sfn "$here/lemux-app" "$link"
  say "linked   $link → $here/lemux-app"

  command -v claude >/dev/null 2>&1 || say "note     claude not found on your PATH yet — install Claude Code to use this"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) say "note     $BIN_DIR is not on your PATH — add this to your shell's rc file:"
       say "           export PATH=\"$BIN_DIR:\$PATH\"" ;;
  esac
  say ""
  say "Done. cd into a project and run:  lemux-app"
}

# wrapped in a function and called last, so a download cut short runs nothing
main "$@"
