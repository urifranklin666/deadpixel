#!/usr/bin/env node
/* Fail CI on an order-of-magnitude performance regression.
   Budgets are deliberately generous: they catch a lost worker, a full-canvas
   rescan, or a disabled stage cache, not a few milliseconds of runner noise. */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const budgets = JSON.parse(readFileSync(new URL('./budgets.json', import.meta.url), 'utf8'));

function run(script) {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout || '');
    process.exit(result.status || 1);
  }
  process.stdout.write(result.stdout);
  return result.stdout;
}

let failed = 0;
const check = (label, actual, budget) => {
  const ok = Number.isFinite(actual) && actual <= budget;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label.padEnd(28)} ${actual.toFixed(1)} <= ${budget}`);
  if (!ok) failed++;
};

const processing = run('benchmarks/processing.bench.js');
for (const match of processing.matchAll(/^(\S+)\s+[\d.]+ MP\s+[\d.]+ ms\s+([\d.]+) ms\/MP/gm)) {
  const [, label, msPerMP] = match;
  const budget = budgets.processingMsPerMP[label];
  if (budget) check(`processing ${label} ms/MP`, Number(msPerMP), budget);
}

const browser = run('benchmarks/browser.bench.js');
const browserMatch = browser.match(/sync composite ([\d.]+) ms\s+cached tail ([\d.]+) ms\s+worker preview ([\d.]+) ms/);
if (!browserMatch) {
  console.error('FAIL could not parse the browser benchmark output');
  failed++;
} else {
  check('browser composite ms', Number(browserMatch[1]), budgets.browserMs.composite);
  check('browser cached tail ms', Number(browserMatch[2]), budgets.browserMs.cached);
  check('browser worker preview ms', Number(browserMatch[3]), budgets.browserMs.preview);
}

if (failed) {
  console.error(`\nPERFORMANCE BUDGET FAILED (${failed})`);
  process.exit(1);
}
console.log('\nperformance budgets OK');
