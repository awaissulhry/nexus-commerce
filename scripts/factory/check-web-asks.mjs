#!/usr/bin/env node
/**
 * check-web-asks — RULE: every request of the factory web is one the factory API understands: its address, its method, and each word of its query
 * and its body, held against the route's own contract. TypeScript lets an object with more fields through, the API refuses a word it does not know;
 * three pages could not do their work for that reason, one of them silently, and every test of either side was green.
 *
 * How it reads, what a line means and what web-asks-known.json holds: apps/factory-api/src/testing/asks/check.ts and calls.ts beside it.
 *
 * HEAVY: 7 GB of memory for about five minutes. run-guards runs it on GitHub (CI=true), where the guards have a machine of their own, and names it
 * as skipped elsewhere. Run it alone after changing what a page asks: node scripts/factory/check-web-asks.mjs
 * After repairs: FACTORY_WEB_ASKS_KNOWN=write writes the list again; read what it adds before you commit it.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const API = join(ROOT, 'apps/factory-api')
const folder = mkdtempSync(join(tmpdir(), 'factory-web-asks-'))
const run = (heap, script, ...args) => spawnSync(process.execPath, [`--max-old-space-size=${heap}`, '--import', 'tsx', join(API, 'src/testing/asks', script), ...args], { cwd: API, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: '' } }).status ?? 1
try {
  const asks = join(folder, 'asks.json')
  process.exitCode = run(7600, 'read.ts', join(ROOT, 'apps/factory-web'), asks) || run(6000, 'check.ts', asks, join(ROOT, 'scripts/factory/web-asks-known.json'))
} finally {
  rmSync(folder, { recursive: true, force: true })
}
