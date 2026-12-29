#!/usr/bin/env node
/**
 * run-guards — RULE: every factory guard passes. Runs each scripts/factory/check-*.mjs (found by name, so a new guard
 * joins without editing this file), one after another, shows each one's output, and exits 1 when any guard fails.
 * A guard that only warns (for example the lane-ownership check) exits 0 and so never fails the run.
 *
 * Static guards only: a check that needs the local PostgreSQL (NEEDS_DATABASE) is listed as skipped and run alone, as a
 * schema check (`node scripts/factory/check-migrations-replay.mjs`).
 *
 * A guard that takes gigabytes for minutes (HEAVY) runs on GitHub, where the guards have a machine of their own; elsewhere it is listed as skipped and run
 * alone after a change of what it looks at.
 *
 * Run: node scripts/factory/run-guards.mjs
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = fileURLToPath(new URL('.', import.meta.url))
const NEEDS_DATABASE = new Set(['check-migrations-replay.mjs'])
const HEAVY = new Set(process.env.CI ? [] : ['check-web-asks.mjs'])
const found = readdirSync(DIR)
  .filter((name) => /^check-.+\.mjs$/.test(name))
  .sort()
const guards = found.filter((name) => !NEEDS_DATABASE.has(name) && !HEAVY.has(name))
for (const name of found.filter((name) => NEEDS_DATABASE.has(name))) {
  console.log(`SKIP  ${name} (needs the local PostgreSQL: run it alone)`)
}
for (const name of found.filter((name) => HEAVY.has(name))) {
  console.log(`SKIP  ${name} (7 GB for five minutes: GitHub runs it, or run it alone)`)
}

if (guards.length === 0) {
  console.error('run-guards: no scripts/factory/check-*.mjs found')
  process.exit(1)
}

const results = guards.map((name) => {
  const run = spawnSync(process.execPath, [join(DIR, name)], { encoding: 'utf8' })
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`.trimEnd()
  const passed = run.status === 0
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}${output ? `\n${output.replace(/^/gm, '      ')}` : ''}`)
  return passed
})

const failed = results.filter((passed) => !passed).length
console.log(`\nrun-guards: ${guards.length - failed} of ${guards.length} factory guards passed`)
process.exit(failed === 0 ? 0 : 1)
