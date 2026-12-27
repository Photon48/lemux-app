# The canvas's editor

lemux's fork of [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT, see `LICENSE`), copied from its commit `c2afe49b0c37eef1983e65fc6a4a15d873a1fd0c` (2026-12-22). It is the drawing board of a session, shown in a frame by `web/app/parts/session-canvas.js`.

- `lemux/`: what is ours. The frame and its messages with the page, regions, and the theme.
- `packages/`: Excalidraw's own, changed where lemux needs it. To see what was changed: `git diff <the commit that copied it in> -- excalidraw/packages`.
- `build.mjs`: builds both into `web/app/excalidraw`, which is committed. Installing lemux builds nothing.

After a change here, or to the colours in `web/app/style.css`:

```sh
npm install
npm run build     # and commit web/app/excalidraw with the change
npm run typecheck
```

A test in `web/` fails when what is built is not of this source.

## What was changed in Excalidraw

- **Colours:** lemux's, read from `web/app/style.css` by the build. A colour has its dark value given in `packages/common/src/colors.ts`; none is worked out by inverting, and one that is not listed there is drawn as it is.
- **Region:** a tool in the toolbar (`RegionToolButton.tsx`). The rest of it is in `lemux/regions.tsx`.
- **Taken out:** the Mermaid and AI dialogs, the library's panel, web embeds and the laser in the toolbar, links to Excalidraw's own pages, every language but English, the 13 MB Chinese font, and the address fonts were fetched from when they were missing.

A fix from Excalidraw is copied in by hand: there is no git history between the two.
