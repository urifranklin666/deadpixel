#!/usr/bin/env node
/* Parse every first-party JS module in CI. Catches syntax errors in files the
   unit or browser suites never import (generators, fixtures, tools). */
import { readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const roots = ['site/js', 'tools', 'tests', 'benchmarks', 'desktop'];
const skip = new Set(['node_modules', 'dist', 'test-results', 'playwright-report']);
const extensions = new Set(['.js', '.mjs']);

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (skip.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else if (extensions.has(path.slice(path.lastIndexOf('.')))) files.push(path);
  }
  return files;
}

const files = [];
for (const dir of roots) {
  const full = join(root, dir);
  try { files.push(...await walk(full)); } catch { /* optional root */ }
}

let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (error) {
    failed++;
    console.error(`syntax: ${relative(root, file)}`);
    console.error(String(error.stderr || error.message).split('\n').slice(0, 6).join('\n'));
  }
}
if (failed) {
  console.error(`syntax: ${failed} file(s) failed`);
  process.exit(1);
}
console.log(`syntax: ${files.length} files parsed`);
