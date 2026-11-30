#!/usr/bin/env node
// ---------------------------------------------------------------------------
// agent-skills.mjs: build (and CI-verify) the Agent Skills discovery index at
// /.well-known/agent-skills/index.json, per the Cloudflare Agent Skills
// Discovery RFC v0.2.0 (github.com/cloudflare/agent-skills-discovery-rfc).
//
// Why this exists: mooch publishes house skills at github.com/mooch-agency/skills.
// The index answers "what skills does mooch.agency publish?" from the front
// door, without an agent having to know the GitHub repo exists.
//
// Why the skills are VENDORED here rather than linked to raw.githubusercontent:
// every index entry carries a SHA-256 `digest` that clients MUST verify. If the
// url pointed at the skills repo, any commit there would silently invalidate
// every digest we serve, and nothing in this repo could detect it. Serving our
// own copies means `--check` is self-contained (no network, no second repo) and
// therefore actually runs in CI. Same ownership split as mooch-cards/: a
// deliberate copy, refreshed on purpose via --sync.
//
// Run:
//   node scripts/agent-skills.mjs                 rebuild index.json + archives
//   node scripts/agent-skills.mjs --check         fail if either has drifted
//   node scripts/agent-skills.mjs --sync <dir>    re-copy from a skills-repo
//                                                 clone, then rebuild
//
// Distribution type follows the RFC: a skill that is SKILL.md alone ships as
// "skill-md"; one with supporting files (scripts/, references/, assets/) ships
// as a "archive" .tar.gz, so its relative references still resolve. The tar is
// written by hand below because it must be byte-for-byte reproducible: any
// nondeterminism (mtimes, uids, file order) would churn the digest on every
// build and make --check meaningless.
//
// One source of churn lives outside this file: compressed deflate output
// depends on the zlib build Node ships with (three Node versions on hand gave
// three different byte streams for the same tar at level 6), so a build on one
// machine read as "stale" in CI. The gzip is therefore written at level 0:
// stored blocks are defined by the input alone, identical across every zlib
// tested, and the archives are a few KB so compression bought nothing. The
// header's XFL and OS bytes are pinned too, since zlib writes the host OS
// into byte 9 and a Mac build would never match a Linux check.
//
// Upload zips: a skill named in UPLOAD_ZIPS also gets <name>.zip beside the
// index, holding <name>/SKILL.md, for people to download from its prompt page
// and upload in Claude (Customize, Skills, Upload a skill wants a zip with the
// skill's folder inside it). Not listed in index.json: the RFC has no zip type,
// and agents already have the file. Same reproducibility rules as the tar:
// stored entries, a fixed 1980-01-01 timestamp, sorted paths, so --check can
// verify the bytes.
// ---------------------------------------------------------------------------

import { readFileSync, writeFileSync, readdirSync, statSync, existsSync, rmSync, cpSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync, crc32 } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SKILLS_DIR = path.join(ROOT, '.well-known', 'agent-skills');
const INDEX_PATH = path.join(SKILLS_DIR, 'index.json');

// Skills that ship an upload zip for their prompt page (see the header).
const UPLOAD_ZIPS = new Set(['which-artifact']);

const SCHEMA = 'https://schemas.agentskills.io/discovery/0.2.0/schema.json';
const URL_BASE = '/.well-known/agent-skills';

const ARGV = process.argv.slice(2);
const CHECK = ARGV.includes('--check');
const syncAt = ARGV.indexOf('--sync');
const SYNC_FROM = syncAt === -1 ? null : ARGV[syncAt + 1];
if (syncAt !== -1 && !SYNC_FROM) throw new Error('--sync needs a path to a skills-repo clone');


const sha256 = (buf) => `sha256:${createHash('sha256').update(buf).digest('hex')}`;

// ---------------------------------------------------------------------------
// Reproducible tar.gz
// ---------------------------------------------------------------------------
// A minimal ustar writer. Everything that would otherwise vary between machines
// or runs is pinned: mtime 0, uid/gid 0, fixed mode, files sorted by path. Node's
// gzipSync writes a zero mtime into the gzip header, so the whole artifact is a
// pure function of its contents.
function tarHeader(name, size, mode) {
  const h = Buffer.alloc(512);
  const put = (str, offset, len) => h.write(str.slice(0, len), offset, 'ascii');
  const oct = (num, offset, len) => put(num.toString(8).padStart(len - 1, '0') + '\0', offset, len);

  if (Buffer.byteLength(name) > 100) throw new Error(`path too long for ustar: ${name}`);
  put(name, 0, 100);
  oct(mode, 100, 8);      // mode
  oct(0, 108, 8);         // uid
  oct(0, 116, 8);         // gid
  oct(size, 124, 12);     // size
  oct(0, 136, 12);        // mtime (epoch 0, deliberately)
  h.write('        ', 148, 8, 'ascii'); // checksum placeholder: 8 spaces
  put('0', 156, 1);       // typeflag: regular file
  put('ustar\0', 257, 6);
  put('00', 263, 2);

  // Checksum is the sum of all header bytes with this field read as 8 spaces,
  // stored as 6 octal digits, NUL, space. It must not spill into the typeflag
  // byte at 156.
  let sum = 0;
  for (const byte of h) sum += byte;
  oct(sum, 148, 7);
  h.write(' ', 155, 1, 'ascii');
  return h;
}

function makeTarGz(files) {
  const parts = [];
  for (const { name, mode, data } of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    parts.push(tarHeader(name, data.length, mode), data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024)); // two empty blocks terminate the archive
  // level 0 on purpose: see the header. Any real compression level makes the
  // bytes, and so the digest, depend on which zlib built them.
  const gz = gzipSync(Buffer.concat(parts), { level: 0 });
  // The gzip header also carries two bytes zlib fills in from the build: XFL
  // (byte 8, varies with level) and OS (byte 9: 3 on Linux, 19 on macOS). Both
  // are informational to every decoder, so pin them, or a Mac-built archive
  // reads as stale in CI forever.
  gz[8] = 0;
  gz[9] = 3;
  return gz;
}

// ---------------------------------------------------------------------------
// Reproducible zip (stored, no compression)
// ---------------------------------------------------------------------------
// Entries are written uncompressed so the bytes never depend on a zlib build,
// with DOS time 00:00 and date 1980-01-01 (the format's epoch), Unix modes in
// the external attributes and paths sorted. A directory entry comes first so
// tools that expect the folder to exist find it.
function makeZip(files) {
  const DOS_TIME = 0;
  const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01
  const entries = [];
  const dirs = new Set();
  for (const f of files) {
    const parts = f.name.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/') + '/');
  }
  for (const d of [...dirs].sort()) entries.push({ name: d, data: Buffer.alloc(0), mode: 0o40755 });
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) entries.push({ ...f, mode: 0o100000 | f.mode });

  const local = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);            // version needed
    lh.writeUInt16LE(0x0800, 6);        // flags: UTF-8 names
    lh.writeUInt16LE(0, 8);             // method: stored
    lh.writeUInt16LE(DOS_TIME, 10);
    lh.writeUInt16LE(DOS_DATE, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(e.data.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    local.push(lh, name, e.data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE((3 << 8) | 20, 4); // made by: Unix, spec 2.0
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(DOS_TIME, 12);
    ch.writeUInt16LE(DOS_DATE, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(e.data.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt16LE(0, 30);            // extra
    ch.writeUInt16LE(0, 32);            // comment
    ch.writeUInt16LE(0, 34);            // disk
    ch.writeUInt16LE(0, 36);            // internal attrs
    ch.writeUInt32LE(((e.mode << 16) | (e.name.endsWith('/') ? 0x10 : 0)) >>> 0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);

    offset += lh.length + name.length + e.data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}

// ---------------------------------------------------------------------------
// Reading skills off disk
// ---------------------------------------------------------------------------
function walk(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const abs = path.join(dir, entry);
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(abs).isDirectory()) out.push(...walk(abs, rel));
    else out.push({ name: rel, abs });
  }
  return out;
}

// Pull `name` and `description` out of the SKILL.md YAML frontmatter. The RFC
// says the index description SHOULD match the frontmatter, so we never retype
// it: one source of truth, in the skill itself.
function frontmatter(md, rel) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) throw new Error(`${rel}: no YAML frontmatter`);
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  for (const key of ['name', 'description']) {
    if (!fields[key]) throw new Error(`${rel}: frontmatter is missing "${key}"`);
  }
  return fields;
}

// RFC + Agent Skills spec: 1-64 chars, lowercase alphanumeric and hyphens, no
// leading, trailing or consecutive hyphens.
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function build() {
  const dirs = readdirSync(SKILLS_DIR)
    .filter((d) => statSync(path.join(SKILLS_DIR, d)).isDirectory())
    .sort();

  const skills = [];
  const archives = new Map(); // relative artifact path -> bytes

  for (const dir of dirs) {
    const skillPath = path.join(SKILLS_DIR, dir, 'SKILL.md');
    if (!existsSync(skillPath)) throw new Error(`${dir}/: no SKILL.md`);

    const files = walk(path.join(SKILLS_DIR, dir));
    const md = readFileSync(skillPath);
    const { name, description } = frontmatter(md.toString('utf8'), `${dir}/SKILL.md`);

    if (name !== dir) throw new Error(`${dir}/SKILL.md: frontmatter name "${name}" does not match its directory`);
    if (!NAME_RE.test(name) || name.length > 64) throw new Error(`"${name}": invalid skill name per the Agent Skills spec`);
    if (description.length > 1024) throw new Error(`"${name}": description exceeds the 1024-char limit`);

    // SKILL.md alone ships as a plain file; anything with supporting resources
    // ships as an archive, so its relative references still resolve.
    if (files.length === 1) {
      skills.push({ name, type: 'skill-md', description, url: `${URL_BASE}/${name}/SKILL.md`, digest: sha256(md) });
    } else {
      const tgz = makeTarGz(files.map((f) => ({
        name: f.name,
        // Scripts stay executable inside the archive; everything else is 0644.
        mode: f.name.startsWith('scripts/') ? 0o755 : 0o644,
        data: readFileSync(f.abs),
      })));
      archives.set(`${name}.tar.gz`, tgz);
      skills.push({ name, type: 'archive', description, url: `${URL_BASE}/${name}.tar.gz`, digest: sha256(tgz) });
    }

    if (UPLOAD_ZIPS.has(name)) {
      archives.set(`${name}.zip`, makeZip(files.map((f) => ({
        name: `${name}/${f.name}`,
        mode: f.name.startsWith('scripts/') ? 0o755 : 0o644,
        data: readFileSync(f.abs),
      }))));
    }
  }

  const index = JSON.stringify({ $schema: SCHEMA, skills }, null, 2) + '\n';
  return { index, archives };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
if (SYNC_FROM) {
  const src = path.resolve(SYNC_FROM.replace(/\/+$/, ''));
  const from = existsSync(path.join(src, 'skills')) ? path.join(src, 'skills') : src;
  if (!existsSync(from)) throw new Error(`--sync: no such directory: ${from}`);
  for (const d of readdirSync(SKILLS_DIR)) {
    if (statSync(path.join(SKILLS_DIR, d)).isDirectory()) rmSync(path.join(SKILLS_DIR, d), { recursive: true });
  }
  cpSync(from, SKILLS_DIR, { recursive: true });
  console.log(`Synced skills from ${from}`);
}

const { index, archives } = build();
const count = JSON.parse(index).skills.length;

if (CHECK) {
  const problems = [];
  const onDisk = existsSync(INDEX_PATH) ? readFileSync(INDEX_PATH, 'utf8') : null;
  if (onDisk !== index) problems.push('.well-known/agent-skills/index.json is stale');
  for (const [rel, bytes] of archives) {
    const abs = path.join(SKILLS_DIR, rel);
    if (!existsSync(abs)) problems.push(`.well-known/agent-skills/${rel} is missing`);
    else if (!readFileSync(abs).equals(bytes)) problems.push(`.well-known/agent-skills/${rel} is stale`);
  }
  if (problems.length) {
    console.error('Agent skills index is out of date:');
    for (const p of problems) console.error(`  - ${p}`);
    console.error('\nRun `pnpm skills:build` and commit the result.');
    process.exit(1);
  }
  console.log(`Agent skills index up to date (${count} skills).`);
} else {
  writeFileSync(INDEX_PATH, index);
  for (const [rel, bytes] of archives) writeFileSync(path.join(SKILLS_DIR, rel), bytes);
  console.log(`Wrote .well-known/agent-skills/index.json (${count} skills, ${archives.size} archive(s) incl. upload zips).`);
}
