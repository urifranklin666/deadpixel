#!/usr/bin/env node
/* DEADPIXEL deploy build.
 *
 * Copies site/ to dist/ and stamps a release query (?v=<version>-<sha>) onto
 * every local module, stylesheet, worker, and font reference. The site is
 * served from an unhashed layout, so without this an edge cache can pair a new
 * index.html with a stale module from the previous release.
 *
 * The rewrite is deliberately conservative: only relative/local specifiers
 * under js/, css/, vendor/, fonts/, or icons/ are touched, and existing query
 * strings are replaced rather than nested.
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const source = join(root, 'site');
const target = join(root, 'dist');

const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
let build = 'dev';
try {
  build = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() || 'dev';
} catch { /* exporting a tarball */ }
const release = `${pkg.version}-${build}`;

const LOCAL = /^(?:\.{1,2}\/|js\/|css\/|vendor\/|fonts\/|icons\/|sw\.js(?:$|\?))/;
const SKIP = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i;

const TEXT = new Set(['.html', '.js', '.mjs', '.css', '.webmanifest']);
const LOCAL_ASSET = /(['"])([^'"\s]+?\.(?:js|css))(?:\?[^'"]*)?\1/g;
const HTML_ASSET = /\b(src|href)="([^"]+?\.(?:js|css))(?:\?[^"]*)?"/g;
const CSS_ASSET = /url\(\s*(['"]?)([^)'"]+?\.(?:woff2?|png|svg|webp|ico))(?:\?[^)'"]*)?\1\s*\)/g;

function eligible(spec, extensions) {
  if (!spec || SKIP.test(spec) || spec.includes('?') || !LOCAL.test(spec)) return false;
  const ext = spec.slice(spec.lastIndexOf('.'));
  return extensions.test(ext);
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else files.push(path);
  }
  return files;
}

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });

let rewritten = 0;
for (const file of await walk(target)) {
  const ext = extname(file);
  if (!TEXT.has(ext)) continue;
  let text = await readFile(file, 'utf8');
  const before = text;

  if (ext === '.html') {
    text = text.replace(HTML_ASSET, (match, attr, spec) =>
      eligible(spec, /^\.(?:js|css)$/) ? `${attr}="${spec}?v=${release}"` : match);
  } else if (ext === '.css') {
    text = text.replace(CSS_ASSET, (match, quote, spec) =>
      eligible(spec, /^\.(?:woff2?|png|svg|webp|ico)$/) ? `url(${quote}${spec}?v=${release}${quote})` : match);
  } else {
    text = text.replace(LOCAL_ASSET, (match, quote, spec) =>
      eligible(spec, /^\.(?:js|css)$/) ? `${quote}${spec}?v=${release}${quote}` : match);
  }

  if (text !== before) {
    await writeFile(file, text);
    rewritten++;
  }
}

const files = await walk(target);
console.log(`build: dist/ = ${files.length} files, ${rewritten} rewritten with ?v=${release}`);
