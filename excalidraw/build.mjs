// Builds the fork into web/app/excalidraw: one script, one stylesheet, the fonts and the frame's
// page. What it builds is committed, so that installing lemux builds nothing; built-from.txt says
// which source it is of, and a test in web/ fails when that is not the source beside it.
//   node build.mjs            build
//   node build.mjs --inputs   the files the bundle is made of, as JSON
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import sass from 'sass';
import { HERE, colors, sourceHash } from './source.mjs';

const PACKAGES = path.join(HERE, 'packages');
const OUT = path.join(HERE, '..', 'web', 'app', 'excalidraw');
const asked = process.argv.includes('--inputs');
const vars = (o) =>
  Object.entries(o)
    .map(([k, v]) => `--${k}: ${v};`)
    .join('');

const sources = {
  name: 'sources',
  setup(b) {
    // @excalidraw/element is packages/element/src/index.ts; @excalidraw/element/types a file beside it
    b.onResolve({ filter: /^@excalidraw\// }, ({ path: p }) => {
      const [, name, rest] = /^@excalidraw\/([a-z-]+)(?:\/(.+))?$/.exec(p);
      const base = path.join(PACKAGES, name, 'src', rest ?? 'index');
      const file = ['.ts', '.tsx', '/index.ts'].map((x) => base + x).find((f) => fs.existsSync(f));
      return file ? { path: file } : { errors: [{ text: `no source for ${p}` }] };
    });
    // lemux's own colours, light and dark, as web/app/style.css has them
    b.onResolve({ filter: /^lemux-colors\.css$/ }, (a) => ({ path: a.path, namespace: 'lemux' }));
    b.onLoad({ filter: /.*/, namespace: 'lemux' }, () => ({
      contents: `:root{${vars(colors.light)}color-scheme:light}@media (prefers-color-scheme:dark){:root{${vars(colors.dark)}color-scheme:dark}}`,
      loader: 'css',
    }));
    b.onLoad({ filter: /\.scss$/ }, ({ path: file }) => {
      const { css, loadedUrls } = sass.compile(file, { logger: sass.Logger.silent });
      for (const url of loadedUrls) styles.add(url.pathname);
      return { contents: css, loader: 'css', resolveDir: path.dirname(file) };
    });
  },
};
const styles = new Set(); // what a stylesheet takes in, which esbuild does not see

const { metafile } = await build({
  entryPoints: { canvas: path.join(HERE, 'lemux', 'frame.tsx') },
  outdir: OUT,
  absWorkingDir: HERE,
  write: !asked,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  jsx: 'automatic',
  plugins: [sources],
  loader: { '.woff2': 'file' },
  assetNames: 'fonts/[name]',
  metafile: true,
  define: {
    'import.meta.env': JSON.stringify({ MODE: 'production', DEV: false, PROD: true }),
    'process.env.NODE_ENV': '"production"',
    __LEMUX_COLORS__: JSON.stringify(colors),
  },
  logLevel: 'warning',
});
if (asked) {
  console.log(JSON.stringify([...Object.keys(metafile.inputs).map((f) => path.resolve(HERE, f)), ...styles]));
} else {
  fs.copyFileSync(path.join(HERE, 'lemux', 'frame.html'), path.join(OUT, 'frame.html'));
  fs.writeFileSync(path.join(OUT, 'built-from.txt'), `${sourceHash()}\n`);

  // a font no longer used is not left behind
  const fonts = path.join(OUT, 'fonts');
  const made = new Set(Object.keys(metafile.outputs).map((f) => path.resolve(HERE, f)));
  for (const f of fs.readdirSync(fonts)) if (!made.has(path.join(fonts, f))) fs.rmSync(path.join(fonts, f));
  const kb = (f) => Math.round(fs.statSync(f).size / 1024);
  for (const f of ['canvas.js', 'canvas.css']) console.log(f, kb(path.join(OUT, f)), 'KB');
  console.log(fs.readdirSync(fonts).length, 'fonts');
}
