// What a shell command writes. The lock judges a command by the files it
// changes, so this reads one the way the shell does: step by step, with the
// folder each step runs in, the words of each, and where its output goes. Text in quotes
// and in heredocs is text, not commands. It runs nothing.
//
// What cannot be told without running it (a variable from elsewhere, the output
// of another command) is UNKNOWN inside the word; a path is then known only as
// far as the folder before it, and with no such folder it is not known at all.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const UNKNOWN = '\0';
const MOST = 500; // the most files one pattern is filled in with
// The app waits while this reads, so a command that would take long is read only so far:
// commands inside commands, steps, and letters that variables add up to in one word.
const DEEPEST = 50;
const STEPS = 5000;
const LONGEST = 200_000;
class Enough extends Error {}
// a pattern the disk is asked about: not one that looks through whole trees, or stands for thousands
const quick = (t: string) => !t.includes('**') && (t.match(/[*?[{]/g) ?? []).length <= 4;

export type Step = {
  words: string[]; // the command and what it is given, quotes taken off
  dir: string; // the folder it runs in; UNKNOWN when that cannot be told
  into: string[]; // the files its output goes into, as said
  before: Step[]; // the steps whose output it is given, first to last
};
type Word = { texts: string[]; glob: boolean; quoted: boolean };

// words that come before a command and are not it
const LEADS = new Set('if then elif else do while until ! { } time sudo command nohup exec env'.split(' '));
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const ASSIGNS = /^([A-Za-z_]\w*)=([\s\S]*)$/;

export function steps(command: string, cwd: string): Step[] {
  const out: Step[] = [];
  const vars = new Map<string, string[]>([['HOME', [os.homedir()]]]);
  if (process.env.TMPDIR) vars.set('TMPDIR', [process.env.TMPDIR]);
  let dir = cwd;
  let last = cwd; // where "cd -" goes

  const enter = (to: string) => {
    last = dir;
    dir = at(to, dir) ?? UNKNOWN;
  };

  let deep = 0;
  function read(src: string) {
    if (++deep > DEEPEST) throw new Enough();
    let i = 0;
    let heredocs: { end: string; tabs: boolean }[] = [];

    // the text between ${ and }, or $(( and )), with what is nested in it
    const skip = (open: string, close: string) => {
      for (let deep = 1; i < src.length && deep; i++)
        if (src[i] === open) deep++;
        else if (src[i] === close) deep--;
    };
    // $( … ): its steps are commands too. What it prints is known for the two that name a folder.
    const inner = (): string[] => {
      const [was, before, n] = [dir, last, out.length];
      const waiting = heredocs;
      heredocs = [];
      if (++deep > DEEPEST) throw new Enough();
      list(true);
      deep--;
      heredocs = waiting;
      const only = out.length === n + 1 ? out[n].words.join(' ') : '';
      [dir, last] = [was, before];
      return [only === 'pwd' || only === 'git rev-parse --show-toplevel' ? dir : UNKNOWN];
    };
    const dollar = (): string[] => {
      i++; // the $
      if (src.startsWith('((', i)) {
        i++;
        i++;
        skip('(', ')');
        if (src[i] === ')') i++;
        return [UNKNOWN];
      }
      if (src[i] === '(') {
        i++;
        return inner();
      }
      if (src[i] === '{') {
        const from = ++i;
        skip('{', '}');
        return value(src.slice(from, i - 1));
      }
      const name = /^(\w+|[?$!#@*-])/.exec(src.slice(i, i + 80))?.[0];
      if (!name) return ['$'];
      i += name.length;
      return value(name);
    };
    const value = (name: string) => (name === 'PWD' ? [dir] : (vars.get(name) ?? [UNKNOWN]));
    const ticks = (): string[] => {
      const from = ++i;
      while (i < src.length && src[i] !== '`') i += src[i] === '\\' ? 2 : 1;
      const [was, before] = [dir, last];
      read(src.slice(from, i++));
      [dir, last] = [was, before];
      return [UNKNOWN];
    };

    function word(): Word | undefined {
      const w: Word = { texts: [''], glob: false, quoted: false };
      const from = i;
      const add = (more: string[]) => {
        w.texts = w.texts.flatMap((t) => more.map((m) => t + m)).slice(0, MOST);
        const long = more.length > 1 || more[0].length > 1;
        if (long && w.texts.reduce((n, t) => n + t.length, 0) > LONGEST) w.texts = [UNKNOWN];
      };
      while (i < src.length && !/[\s;|&<>()]/.test(src[i])) {
        const c = src[i];
        if (c === '\\') {
          if (src[i + 1] !== '\n') add([src[i + 1] ?? '']);
          i += 2;
        } else if (c === "'") {
          const end = src.indexOf("'", i + 1);
          add([src.slice(i + 1, end < 0 ? undefined : end)]);
          w.quoted = true;
          i = end < 0 ? src.length : end + 1;
        } else if (c === '"') {
          w.quoted = true;
          for (i++; i < src.length && src[i] !== '"';) {
            if (src[i] === '$') add(dollar());
            else if (src[i] === '`') add(ticks());
            else if (src[i] === '\\') {
              const next = src[i + 1] ?? '';
              if (next !== '\n') add(['"\\$`'.includes(next) ? next : `\\${next}`]);
              i += 2;
            } else add([src[i++]]);
          }
          i++;
        } else if (c === '$' && src[i + 1] === "'") {
          i++; // $'…' is read as '…'
        } else if (c === '$') add(dollar());
        else if (c === '`') add(ticks());
        else {
          if (/[*?[{]/.test(c)) w.glob = true;
          if (c === '~' && i === from && /^~(\/|[\s;|&<>()]|$)/.test(src.slice(i, i + 2)))
            add([os.homedir()]);
          else add([c]);
          i++;
        }
      }
      return i > from ? w : undefined;
    }
    // a word as the shell hands it on: patterns filled in from the disk
    const filled = (w: Word): string[] =>
      w.texts.flatMap((t) => {
        if (!w.glob || t.includes(UNKNOWN) || dir.includes(UNKNOWN)) return [t];
        // known as far as the folder the pattern begins in
        if (!quick(t)) return [t.replace(/^(?!\/)/, './').replace(/[*?[{][\s\S]*$/, UNKNOWN)];
        try {
          const found = fs.globSync(t, { cwd: dir }).slice(0, MOST);
          return found.length ? found : [t];
        } catch {
          return [t]; // the folder is not there, or it is not a pattern
        }
      });
    const blanks = () => {
      while (i < src.length && (/[ \t\r]/.test(src[i]) || src.startsWith('\\\n', i)))
        i += src[i] === '\\' ? 2 : 1;
    };
    // the text of the heredocs begun on the line that ended here
    const bodies = () => {
      for (const { end, tabs } of heredocs)
        while (i < src.length) {
          const nl = src.indexOf('\n', i);
          const line = src.slice(i, nl < 0 ? undefined : nl);
          i = nl < 0 ? src.length : nl + 1;
          if ((tabs ? line.replace(/^\t+/, '') : line) === end) break;
        }
      heredocs = [];
    };

    // steps up to the end, or to the ")" that closes what this was called for
    function list(closes: boolean) {
      const outside: string[] = []; // the folders the "(" around here were met in
      let words: string[] = [];
      let into: string[] = [];
      let before: Step[] = [];
      let bare = true; // nothing but assignments and leading words so far
      const done = (piped: boolean) => {
        const step = words.length || into.length ? run(words, into, before) : [];
        before = piped ? [...before, ...step] : [];
        words = [];
        into = [];
        bare = true;
      };
      while (i < src.length) {
        blanks();
        const c = src[i];
        if (c === undefined) break;
        if (c === '#') {
          while (i < src.length && src[i] !== '\n') i++;
        } else if (c === '\n') {
          i++;
          done(false);
          bodies();
        } else if (c === ';') {
          i++;
          done(false);
        } else if (c === '|') {
          i++;
          const or = src[i] === '|';
          if (or || src[i] === '&') i++;
          done(!or);
        } else if (c === '&' && src[i + 1] !== '>') {
          i++;
          if (src[i] === '&') i++;
          done(false);
        } else if (c === '(') {
          i++;
          if (src[i] === '(' && bare && !words.length) {
            i++; // (( … )) is a sum
            skip('(', ')');
            if (src[i] === ')') i++;
          } else {
            done(false);
            outside.push(dir);
          }
        } else if (c === ')') {
          i++;
          done(false);
          if (outside.length) dir = outside.pop()!;
          else if (closes) return;
        } else if (c === '<' || c === '>' || c === '&') {
          const op = /^(&>>?|<<<|<<-?|<>|<&|<|>>|>\||>&|>)/.exec(src.slice(i, i + 3))![0];
          i += op.length;
          if ((op === '<' || op === '>') && src[i] === '(') {
            i++; // <( … ): a file with what the command prints
            inner();
            words.push(UNKNOWN);
            continue;
          }
          blanks();
          const w = word();
          if (!w) continue;
          if (op === '<<' || op === '<<-') heredocs.push({ end: w.texts[0], tabs: op === '<<-' });
          else if (op.includes('>') && op !== '<>' && !(op === '>&' && /^(\d+|-)$/.test(w.texts[0])))
            if (words[0] !== '[[') into.push(...filled(w));
        } else {
          const w = word();
          if (!w) {
            i++;
            continue;
          }
          const [text] = w.texts;
          // the 2 of "2>file"
          if (/^\d+$/.test(text) && !w.quoted && (src[i] === '>' || src[i] === '<')) continue;
          if (bare && !w.quoted && LEADS.has(text)) continue;
          const set = bare && ASSIGNS.exec(text);
          if (set) {
            vars.set(
              set[1],
              w.texts.map((t) => t.slice(set[1].length + 1))
            );
            continue;
          }
          bare = false;
          words.push(...filled(w));
        }
      }
      done(false);
    }

    // a step is whole: what it does to the steps after it, and what it runs itself
    function run(words: string[], into: string[], before: Step[]): Step[] {
      const [name, ...args] = words;
      const said = args.filter((a) => !a.startsWith('-') || a === '-');
      const step = { words, dir, into, before };
      if (out.push(step) > STEPS) throw new Enough();
      if (name === 'cd' || name === 'pushd') enter(said[0] === '-' ? last : (said[0] ?? os.homedir()));
      else if (name === 'popd') enter(last);
      else if (name === 'for' && args[1] === 'in') vars.set(args[0], args.slice(2));
      else if (name === 'read') for (const v of said) vars.set(v, [UNKNOWN]);
      else if (name === 'export' || name === 'local' || name === 'declare' || name === 'readonly') {
        for (const a of said) {
          const set = ASSIGNS.exec(a);
          if (set) vars.set(set[1], [set[2]]);
        }
      } else if (name === 'eval') read(args.join(' '));
      else if (SHELLS.has(path.basename(name ?? ''))) {
        const c = args.findIndex((a) => /^-[a-z]*c$/.test(a));
        if (c >= 0 && args[c + 1]) {
          const [was, prev] = [dir, last];
          read(args[c + 1]);
          [dir, last] = [was, prev];
        }
      }
      return [step];
    }

    list(false);
    deep--;
  }

  try {
    read(command);
  } catch (e) {
    if (!(e instanceof Enough)) throw e; // what was read of it is judged
  }
  return out;
}

// a path a step names, whole; of one that is known in part, the folder it is in
export function at(said: string, dir: string): string | undefined {
  if (!said) return undefined;
  const n = said.indexOf(UNKNOWN);
  const known = n < 0 ? said : said.slice(0, said.lastIndexOf('/', n) + 1);
  if (!known || (dir.includes(UNKNOWN) && !path.isAbsolute(known))) return undefined;
  return path.resolve(dir, known);
}

// ---------- git ----------
// a git step: what it does, what that is given, and the folder it does it in
export function git(s: Step): { does: string; args: string[]; dir: string | undefined } | undefined {
  if (path.basename(s.words[0] ?? '') !== 'git') return undefined;
  let dir: string | undefined = s.dir.includes(UNKNOWN) ? undefined : s.dir;
  let i = 1;
  for (; s.words[i]?.startsWith('-'); i++) {
    if (s.words[i] === '-C') dir = at(s.words[i + 1] ?? '', dir ?? UNKNOWN);
    if (s.words[i] === '-C' || s.words[i] === '-c') i++;
  }
  return { does: s.words[i] ?? '', args: s.words.slice(i + 1), dir };
}

// ---------- what a step writes ----------
// `from`: for a step that copies or moves, what it takes; `moves` when that is then gone from there
export type Writes = { files: string[]; from: string[]; moves: boolean };

const isDir = (f: string) => fs.statSync(f, { throwIfNoEntry: false })?.isDirectory() ?? false;
// the words that are no option. `valued`: the options that take the word after them
function plain(args: string[], valued: string[] = []): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++)
    if (valued.includes(args[i])) i++;
    else if (args[i] && (!args[i].startsWith('-') || args[i] === '-')) out.push(args[i]);
  return out;
}
const after = (args: string[], flag: string) =>
  args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;

export function writes(s: Step): Writes {
  const said = commandWrites(s.words, s);
  const whole = (all: string[]) => all.flatMap((f) => at(f, s.dir) ?? []);
  return { files: [...whole(s.into), ...said.files], from: said.from, moves: said.moves };
}
function commandWrites(words: string[], s: Step): Writes {
  let name = path.basename(words[0] ?? '');
  let args = words.slice(1);
  if (name === 'git') {
    const g = git({ ...s, words })!;
    if (g.does !== 'mv' && g.does !== 'rm') return { files: [], from: [], moves: false };
    [name, args] = [g.does, g.args];
    s = { ...s, dir: g.dir ?? UNKNOWN };
  }
  const whole = (all: string[]) => all.flatMap((f) => at(f, s.dir) ?? []);
  const only = (files: string[]): Writes => ({ files: whole(files), from: [], moves: false });
  switch (name) {
    case 'rm':
    case 'tee':
      return only(plain(args));
    case 'truncate':
      return only(plain(args, ['-s', '-r', '--size', '--reference']));
    case 'dd':
      return only(args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3)));
    case 'patch': {
      const files = plain(args, ['-d', '-i', '-o', '-r', '-p', '-B', '--directory', '--input']);
      const dir = after(args, '-d') ?? after(args, '--directory') ?? '.';
      return only(files.length ? [path.join(dir, files[0])] : [dir]);
    }
    case 'sed': {
      const flag = args.find((a) => /^-[nErsuz]*i|^--in-place/.test(a));
      if (!flag) return only([]);
      const files = plain(args, ['-e', '-f', '--expression', '--file']);
      if (flag.endsWith('i') && /^\.\w+$/.test(files[0] ?? '')) files.shift(); // -i .bak
      const script = args.some((a) => /^(-[a-zA-Z]*[ef]$|-e|--expression|--file)/.test(a) && a !== flag);
      return only(script ? files : files.slice(1));
    }
    case 'perl': {
      if (!args.some((a) => /^-[a-zA-HJ-LN-Z0-9]*i/.test(a))) return only([]);
      const scripts = args.filter((a) => /^-[a-zA-Z0-9]*[eE]$/.test(a));
      const files = plain(args, scripts);
      return only(scripts.length ? files : files.slice(1));
    }
    case 'cp':
    case 'mv':
    case 'rsync':
    case 'ln':
    case 'install': {
      const folder =
        after(args, '-t') ??
        after(args, '--target-directory') ??
        args.find((a) => a.startsWith('--target-directory='))?.slice('--target-directory='.length);
      const names = plain(args, ['-t', '--target-directory', '-m', '-o', '-g', '-S', '-e', '--exclude']);
      if (name === 'rsync' && /^[^/]+:/.test(names.at(-1) ?? '')) return only([]); // another machine
      const to = folder ?? (names.length > 1 ? names.pop()! : name === 'ln' ? '.' : '');
      const from = whole(names);
      const moves = name === 'mv';
      const dest = at(to, s.dir);
      const files = !dest
        ? []
        : name !== 'rsync' && from.length && isDir(dest)
          ? from.map((f) => path.join(dest, path.basename(f)))
          : [dest];
      return { files: [...(moves ? from : []), ...files], from, moves };
    }
    // these run another command on files they find, or are given
    case 'xargs': {
      const n = args.findIndex((a, i) => !a.startsWith('-') && !/^-[InPLsEd]$/.test(args[i - 1] ?? ''));
      return n < 0 ? only([]) : onFound(args.slice(n), s, named(s.before));
    }
    case 'find': {
      const n = args.findIndex((a) => a.startsWith('-') && !/^-[HLPEXdsx]+$/.test(a));
      const roots = whole(plain(args.slice(0, n < 0 ? undefined : n)));
      const found = roots.length ? roots : whole(['.']);
      if (args.includes('-delete')) return { files: found, from: [], moves: false };
      const x = args.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a));
      if (x < 0) return only([]);
      const end = args.findIndex((a, i) => i > x && (a === ';' || a === '+'));
      return onFound(args.slice(x + 1, end < 0 ? undefined : end), s, found);
    }
    default:
      return only([]);
  }
}
// A command run on files that are not named: it writes among those in `found`, if it writes.
function onFound(words: string[], s: Step, found: string[]): Writes {
  const mark = `${UNKNOWN}found`;
  const given = words.some((w) => w.includes('{}'))
    ? words.map((w) => w.replaceAll('{}', mark))
    : [...words, mark];
  const inside = SHELLS.has(path.basename(given[0]))
    ? steps(after(given, '-c') ?? '', s.dir).map((x) => ({ ...x, words: [...x.words, mark] }))
    : [{ ...s, words: given }];
  const some = inside.some((x) => {
    const probe = commandWrites(
      x.words.map((w) => (w === mark ? '/found' : w)),
      x
    );
    return probe.files.some((f) => f === '/found' || probe.from.includes('/found'));
  });
  const known = inside.flatMap((x) => writes(x).files);
  const copies = ['cp', 'ln', 'install', 'rsync'].includes(path.basename(given[0]));
  return { files: [...known, ...(some && !copies ? found : [])], from: [], moves: false };
}
// the files and folders that steps name, or the folder they run in when they name none
function named(all: Step[]): string[] {
  const files = all.flatMap((s) =>
    s.words
      .slice(1)
      .filter((w) => !w.startsWith('-'))
      .flatMap((w) => at(w, s.dir) ?? [])
      .filter((f) => fs.existsSync(f))
  );
  return files.length ? files : all.slice(-1).flatMap((s) => at('.', s.dir) ?? []);
}
