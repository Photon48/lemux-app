// Which session last edited each spec, read from the transcripts: a hint for
// the person when a spec has no holder. It counts edits made with the file
// tools; one made through a shell command is not seen.
import fs from 'node:fs';
import path from 'node:path';
import { munge, PROJECTS } from './transcript.js';
import { GROUPS } from './workshop.js';

export type Last = { session: string; at: string };
type Block = {
  type?: string;
  id?: string;
  name?: string;
  input?: { file_path?: unknown };
  tool_use_id?: string;
  is_error?: boolean;
};
const TOOLS = new Set(['Write', 'Edit', 'MultiEdit']);
// where specs are, and where they were before the workshop
const FOLDERS = [...GROUPS.map((g) => g.folder), 'docs/WIP_specs', 'docs/completed_specs'];

// By spec name (its path inside its status folder). `replaced`: original → its
// tiny copy, as app.json keeps it; the answer is the session the person sees.
export function lastEdited(
  main: string,
  replaced: Record<string, string> = {},
  projects = PROJECTS
): Record<string, Last> {
  const nameOf = (file: string) => {
    // a branch folder's copy is the same spec
    const rel = path.relative(main, file).replace(/^\.claude\/worktrees\/[^/]+\//, '');
    const dir = FOLDERS.find((f) => rel.startsWith(`${f}/`));
    return dir ? rel.slice(dir.length + 1) : '';
  };
  const home = munge(main);
  const files = (fs.existsSync(projects) ? fs.readdirSync(projects) : [])
    .filter((d) => d === home || d.startsWith(`${home}--claude-worktrees-`))
    .flatMap((d) =>
      fs
        .readdirSync(path.join(projects, d))
        .filter((f) => f.endsWith('.jsonl'))
        .map((f) => path.join(projects, d, f))
    )
    // a side quest begins with a copy of its parent's records: the oldest file is the one that did the work
    .sort((a, b) => fs.statSync(a).birthtimeMs - fs.statSync(b).birthtimeMs);
  const last: Record<string, Last> = {};
  for (const file of files) {
    const made = new Map<string, { name: string; at: string }>();
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.includes('_specs/') && !line.includes('"is_error":true')) continue;
      let r: { timestamp?: string; message?: { content?: unknown } };
      try {
        r = JSON.parse(line) as typeof r;
      } catch {
        continue; // cut off while being written
      }
      if (!Array.isArray(r.message?.content)) continue;
      for (const b of r.message.content as Block[]) {
        if (b.type === 'tool_result' && b.is_error && b.tool_use_id) made.delete(b.tool_use_id);
        if (b.type !== 'tool_use' || !b.id || !TOOLS.has(b.name ?? '')) continue;
        if (!r.timestamp) continue; // the CLI also files a second copy of some records, with no time on it
        const name = typeof b.input?.file_path === 'string' ? nameOf(b.input.file_path) : '';
        if (name) made.set(b.id, { name, at: r.timestamp });
      }
    }
    let session = path.basename(file, '.jsonl');
    for (let n = 0; replaced[session] && n < 50; n++) session = replaced[session];
    for (const { name, at } of made.values())
      if (!last[name] || at > last[name].at) last[name] = { session, at };
  }
  return last;
}
