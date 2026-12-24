// The app's own files are kept on the phone as one set, named by a stamp worked out from what
// is in them (see sw.js). A phone only moves to a new set when sw.js carries a new stamp, and
// only takes the set if the files it fetched really make that stamp. So:
//
//   After changing any file of the app, before committing:
//       node tests/stamp.mjs                  writes the stamp into sw.js
//
//   To check without changing anything (each ends with an error if the stamp is wrong):
//       node tests/stamp.mjs --check          the files in this folder
//       node tests/stamp.mjs --commit         the last commit (or: --commit <name of a commit>)
//       node tests/stamp.mjs --live <address> what an address hands out, e.g. the app's own
//
// Run --commit before pushing and --live a minute after: a push whose files do not make the
// stamp does no harm, but no phone will take that version, and nothing says so.
// tests/logic.test.mjs fails while the stamp in this folder is out of date.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha1 = (data) => crypto.createHash('sha1').update(data).digest('hex');

// The list of files in the set, read out of sw.js itself.
export function shellList(sw) {
  const list = /const SHELL = \[(.*?)\];/s.exec(sw);
  if (!list) throw new Error('sw.js has no SHELL list');
  return [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

export const stampIn = (sw) => /const STAMP = '([0-9a-f]*)';/.exec(sw)?.[1] ?? null;

// './' is the page itself.
const fileFor = (p) => (p === './' ? 'index.html' : p);

// The stamp for a set of files. `read(path)` gives a file's bytes.
// sw.js works out the same thing on the phone from the files it has just fetched.
export function shellStamp(sw, read) {
  const lines = shellList(sw).map((p) => `${p}:${sha1(read(fileFor(p)))}\n`);
  return sha1(lines.join('')).slice(0, 12);
}

export const readFromDisk = (p) => fs.readFileSync(path.join(ROOT, p));

// Does the sw.js that `read` gives carry the stamp that the files `read` gives make?
export function checkStamp(read) {
  const sw = read('sw.js').toString('utf8');
  const carried = stampIn(sw) || null;
  const worked = shellStamp(sw, read);
  return { carried, worked, ok: carried !== null && carried === worked };
}

async function main(args) {
  const [mode, what] = args;
  if (!mode) {
    const file = path.join(ROOT, 'sw.js');
    const sw = fs.readFileSync(file, 'utf8');
    if (stampIn(sw) === null) throw new Error("sw.js has no line: const STAMP = '...';");
    const stamp = shellStamp(sw, readFromDisk);
    if (stampIn(sw) === stamp) return console.log(`sw.js is already stamped ${stamp}`);
    fs.writeFileSync(file, sw.replace(/const STAMP = '[0-9a-f]*';/, `const STAMP = '${stamp}';`));
    return console.log(`sw.js stamped ${stamp}`);
  }

  let where, read;
  if (mode === '--check') {
    where = 'In this folder sw.js';
    read = readFromDisk;
  } else if (mode === '--commit') {
    const commit = what || 'HEAD';
    where = `In the commit ${commit} sw.js`;
    read = (p) => execFileSync('git', ['show', `${commit}:${p}`], { cwd: ROOT, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
  } else if (mode === '--live' && what) {
    const base = what.endsWith('/') ? what : what + '/';
    where = `At ${base} sw.js`;
    // fetch everything first, fresh, the way a phone does
    const get = async (p) => {
      const res = await fetch(new URL(p, base), { cache: 'no-store' });
      if (!res.ok) throw new Error(`${p}: the address answered ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    };
    const sw = await get('sw.js');
    const files = new Map([['sw.js', sw]]);
    await Promise.all([...new Set(shellList(sw.toString('utf8')).map(fileFor))].map(async (p) => files.set(p, await get(p))));
    read = (p) => files.get(p);
  } else {
    throw new Error('use: node tests/stamp.mjs [--check | --commit [name] | --live <address>]');
  }
  const { carried, worked, ok } = checkStamp(read);
  if (ok) return console.log(`${where} is stamped ${carried}, which matches its files.`);
  console.log(carried === null
    ? `${where} carries no stamp, so it is the version from before stamps (its files would make ${worked}).`
    : `${where} is stamped ${carried}, which does not match its files: they make ${worked}. No phone will take this version.`);
  process.exitCode = 1;
}

// Run only when started as a program, also when the folder is reached through a link.
const startedAs = process.argv[1] ? fs.realpathSync(process.argv[1]) : '';
if (startedAs === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exitCode = 1; });
}
