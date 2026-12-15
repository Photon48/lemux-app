#!/usr/bin/env bash
# lemux-app installer. Run it from a checkout, or straight from the web:
#
#   curl -fsSL https://raw.githubusercontent.com/Photon48/lemux-app/HEAD/install.sh | bash
#
# What it does, all inside your home folder and without sudo:
#   1. gets the files  — uses the checkout it is run from, else clones to ~/.lemux-app
#   2. the server      — installs its node dependencies
#   3. the command     — links lemux-app into ~/.local/bin
#
# Safe to re-run (it updates in place). To undo:  install.sh --remove
set -euo pipefail

REPO="${LEMUX_APP_REPO:-https://github.com/Photon48/lemux-app.git}"
DEST="${LEMUX_APP_HOME:-$HOME/.lemux-app}"
BIN_DIR="${LEMUX_BIN_DIR:-$HOME/.local/bin}"

say() { printf '%s\n' "$*"; }
die() { printf 'lemux-app: %s\n' "$*" >&2; exit 1; }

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

  # Where are the files? Next to this script when run from a checkout;
  # otherwise (piped from curl) clone or update them.
  local here="" src="${BASH_SOURCE[0]:-}"
  if [[ -n "$src" && -f "$(dirname "$src")/lemux-app" ]]; then
    here=$(cd "$(dirname "$src")" && pwd)
  else
    command -v git >/dev/null 2>&1 || die "git is required to download lemux-app"
    if [[ -d "$DEST/.git" ]]; then
      git -C "$DEST" pull --ff-only --quiet || die "could not update $DEST"
      say "updated  $DEST"
    elif [[ -e "$DEST" ]]; then
      die "$DEST already exists and is not a lemux-app checkout — move it, or set LEMUX_APP_HOME"
    else
      git clone --depth 1 --quiet "$REPO" "$DEST" || die "could not clone $REPO"
      say "cloned   $DEST"
    fi
    here="$DEST"
  fi

  say "installing node dependencies…"
  (cd "$here/web" && npm install --include=dev --no-audit --no-fund --no-update-notifier --loglevel=error </dev/null) ||
    die "npm install failed"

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
