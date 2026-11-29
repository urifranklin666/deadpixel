#!/usr/bin/env node
/* DEADPIXEL version single-source of truth.
 *
 * Root package.json owns the version. This script derives every other place a
 * version is displayed or cached:
 *   - site/js/version.js       runtime constants (app version, build, URLs)
 *   - site/version.json        update-check endpoint
 *   - site/sw.js               service-worker cache name (via marker)
 *   - desktop/package.json     Electron/electron-builder packaging version
 *   - both package-lock.json   lockfile root versions
 *
 * Build-specific values (BUILD_ID / BUILD_DATE / SW_CACHE suffix) are stamped
 * at deploy time. `--check` intentionally ignores them so a committed tree can
 * pass CI and still be restamped by the deploy job.
 *
 * Usage:
 *   node tools/version.mjs           write generated files
 *   node tools/version.mjs --check   fail if version surfaces are stale
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const check = process.argv.slice(2).includes('--check');
const REPO = 'urifranklin666/deadpixel';
const SITE = 'https://deadpixel.deadplug.digital';

const fail = (message) => { console.error(`version: ${message}`); process.exit(1); };
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const json = (rel) => JSON.parse(read(rel));
const stable = (value) => JSON.stringify(value, null, 2) + '\n';

function git(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return ''; }
}

const pkg = json('package.json');
const version = String(pkg.version || '');
if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`package.json version "${version}" is not x.y.z`);

const build = git(['rev-parse', '--short', 'HEAD']) || 'source';
const buildDate = git(['log', '-1', '--format=%cI']) || new Date().toISOString();
const releaseUrl = `https://github.com/${REPO}/releases/tag/v${version}`;
const installerUrl = `https://github.com/${REPO}/releases/download/v${version}/DeadPixel-Setup-${version}.exe`;
const swCache = `dp-v${version}-${build}`;

/* Changelog bullets for this version become the in-app update notes. */
function releaseNotes(target) {
  let changelog = '';
  try { changelog = read('CHANGELOG.md'); } catch { return []; }
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === `## ${target}`);
  if (start < 0) return [];
  const notes = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) break;
    const match = lines[i].match(/^-\s+(.+)$/);
    if (!match) continue;
    let note = match[1]
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (note.length > 320) {
      note = note.slice(0, 320);
      const cut = note.lastIndexOf(' ');
      note = note.slice(0, cut > 200 ? cut : 320).trimEnd() + '…';
    }
    notes.push(note);
    if (notes.length === 8) break;
  }
  return notes;
}

const notes = releaseNotes(version);

/* ---------------------------------------------------------------- check */

function expect(rel, predicate, description) {
  if (!check) return;
  let value;
  try { value = read(rel); } catch { fail(`${rel} is missing`); }
  if (!predicate(value)) fail(`${rel} is stale — run \`npm run version\` (${description})`);
}

function expectVersion(rel, expectedName) {
  if (!check) return;
  const manifest = json(rel);
  if (manifest.version !== version) fail(`${rel} version ${manifest.version} != ${version}`);
  if (expectedName && manifest.name !== expectedName) fail(`${rel} name is not ${expectedName}`);
  if (manifest.packages?.[''] && manifest.packages[''].version !== version) {
    fail(`${rel} lockfile root version is stale`);
  }
}

if (check) {
  expect('site/js/version.js', (text) =>
    text.includes(`APP_VERSION = '${version}'`) &&
    text.includes(`RELEASE_URL = '${releaseUrl}'`) &&
    text.includes(`INSTALLER_URL = '${installerUrl}'`) &&
    text.includes(`UPDATE_ENDPOINT = '${SITE}/version.json'`) &&
    new RegExp(`SW_CACHE = 'dp-v${version.replaceAll('.', '\\.')}-`).test(text),
  'site/js/version.js');

  expect('site/version.json', (text) => {
    let meta;
    try { meta = JSON.parse(text); } catch { return false; }
    return meta.version === version &&
      meta.url === releaseUrl &&
      Array.isArray(meta.notes) &&
      JSON.stringify(meta.notes) === JSON.stringify(notes);
  }, 'site/version.json');

  expect('site/sw.js', (text) => new RegExp(`const VERSION = 'dp-v${version.replaceAll('.', '\\.')}-[^']*'; // dp:version`).test(text), 'site/sw.js');

  expectVersion('package-lock.json', 'deadpixel-workspace');
  expectVersion('desktop/package.json', 'deadpixel');
  expectVersion('desktop/package-lock.json', 'deadpixel');

  console.log(`version: ${version} is consistent (build stamp is applied at deploy time)`);
  process.exit(0);
}

/* ---------------------------------------------------------------- write */

const files = new Map();

files.set('site/js/version.js', `/* Generated by tools/version.mjs — edit package.json or CHANGELOG.md instead. */
export const APP_VERSION = '${version}';
export const BUILD_ID = '${build}';
export const BUILD_DATE = '${buildDate}';
export const RELEASE_URL = '${releaseUrl}';
export const INSTALLER_URL = '${installerUrl}';
export const SW_CACHE = '${swCache}';
export const UPDATE_ENDPOINT = '${SITE}/version.json';
`);

files.set('site/version.json', stable({
  version,
  build,
  url: releaseUrl,
  notes,
}));

/* Service worker cache name lives behind a marker so this stays idempotent. */
const sw = read('site/sw.js');
if (!/const VERSION = '[^']*'; \/\/ dp:version/.test(sw)) fail('site/sw.js is missing the `const VERSION = \'...\'; // dp:version` marker');
files.set('site/sw.js', sw.replace(/const VERSION = '[^']*'; \/\/ dp:version/, `const VERSION = '${swCache}'; // dp:version`));

/* Desktop packaging carries its own manifest and lockfile. */
function syncManifest(rel, expectedName) {
  const manifest = json(rel);
  if (manifest.name !== expectedName) fail(`${rel} name changed unexpectedly`);
  manifest.version = version;
  files.set(rel, stable(manifest));
}
function syncLock(rel, expectedName) {
  const lock = json(rel);
  if (lock.name !== expectedName) fail(`${rel} name changed unexpectedly`);
  lock.version = version;
  if (lock.packages?.['']) lock.packages[''].version = version;
  files.set(rel, stable(lock));
}

syncLock('package-lock.json', 'deadpixel-workspace');
syncManifest('desktop/package.json', 'deadpixel');
syncLock('desktop/package-lock.json', 'deadpixel');

const stale = [];
for (const [rel, expected] of files) {
  let actual = '';
  try { actual = read(rel); } catch { /* missing counts as stale */ }
  if (actual === expected) continue;
  stale.push(rel);
  writeFileSync(join(root, rel), expected);
}

console.log(stale.length
  ? `version: wrote ${version} (${build}) to\n  ${stale.join('\n  ')}`
  : `version: ${version} (${build}) already current`);
