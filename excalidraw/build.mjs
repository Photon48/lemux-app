// Builds the fork into web/app/excalidraw: one script, one stylesheet, the fonts and the frame's
// page. What it builds is committed, so that installing lemux builds nothing.
//   node build.mjs           build
//   node build.mjs --check   fail when what is committed is not what the source builds
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import sass from 'sass';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACKAGES = path.join(HERE, 'packages');
const OUT = path.join(HERE, '..', 'web', 'app', 'excalidraw');
const check = process.argv.includes('--check');
const to = check ? fs.mkdtempSync(path.join(os.tmpdir(), 'lemux-excalidraw-')) : OUT;

// lemux's own colours, from the one place they are written
const styles = fs.readFileSync(path.join(HERE, '..', 'web', 'app', 'style.css'), 'utf8');
const [day, night] = [...styles.matchAll(/:root \{([^}]*)\}/g)].map(([, body]) =>
  Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
);
const colors = { light: day, dark: { ...day, ...night } };
const vars = (o) => Object.entries(o).map(([k, v]) => `--${k}: ${v};`).join('');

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
    b.onResolve({ filter: /^lemux-colors\.css$/ }, () => ({ path: 'lemux-colors.css', namespace: 'lemux' }));
    b.onLoad({ filter: /.*/, namespace: 'lemux' }, () => ({
      contents: `:root{${vars(day)}color-scheme:light}@media (prefers-color-scheme:dark){:root{${vars(night)}color-scheme:dark}}`,
      loader: 'css',
    }));
    b.onLoad({ filter: /\.scss$/ }, ({ path: file }) => ({
      contents: sass.compile(file, { logger: sass.Logger.silent }).css,
      loader: 'css',
      resolveDir: path.dirname(file),
    }));
  },
};

const result = await build({
  entryPoints: { canvas: path.join(HERE, 'lemux', 'frame.tsx') },
  outdir: to,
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
fs.copyFileSync(path.join(HERE, 'lemux', 'frame.html'), path.join(to, 'frame.html'));

const listed = (dir) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
        .sort()
    : [];
if (check) {
  const [now, was] = [listed(to), listed(OUT)];
  const off = [...new Set([...now, ...was])].filter(
    (f) =>
      !now.includes(f) ||
      !was.includes(f) ||
      !fs.readFileSync(path.join(to, f)).equals(fs.readFileSync(path.join(OUT, f)))
  );
  fs.rmSync(to, { recursive: true });
  if (off.length) {
    console.error(`web/app/excalidraw is not what excalidraw/ builds. Run npm run build there.\n  ${off.join('\n  ')}`);
    process.exit(1);
  }
  console.log('web/app/excalidraw is what excalidraw/ builds');
} else {
  // a font no longer used is not left behind
  const made = new Set([...Object.keys(result.metafile.outputs).map((f) => path.resolve(f)), path.join(to, 'frame.html')]);
  for (const f of listed(to)) if (!made.has(path.join(to, f))) fs.rmSync(path.join(to, f));
  for (const f of listed(to).filter((x) => !x.startsWith('fonts')))
    console.log(f, Math.round(fs.statSync(path.join(to, f)).size / 1024), 'KB');
  const fonts = listed(path.join(to, 'fonts'));
  const size = fonts.reduce((n, f) => n + fs.statSync(path.join(to, 'fonts', f)).size, 0);
  console.log(fonts.length, 'fonts', Math.round(size / 1024), 'KB');
}
