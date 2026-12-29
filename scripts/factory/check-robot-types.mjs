#!/usr/bin/env node
/**
 * check-robot-types — RULE: the browser golden flow's own files (apps/factory-web/tests: the spec, its stages, its harness) have no type error.
 * They stand outside the app's tsconfig, so without this a wrong type is seen only when the robot walks.
 *
 * Two programs, as the files run in two worlds: _harness/tsconfig.json (what the browser test runs) and _harness/tsconfig.stack.json (the stack and
 * its handlers, with the API's settings). Only the files of apps/factory-web/tests are checked: what they import from the web, the API and the
 * domain is read for its types, never checked again (each workspace's own typecheck does that). Every file under tests must be in one of the two.
 *
 * The stack's two files read the whole API (5 GB, half a minute), the other 58 nothing of it (0.4 GB, 3 s). So the stack is checked on GitHub, in a
 * process with the memory it needs; elsewhere it is named as left out. `--all` checks it here too: run that after a change of stack.ts or handlers.ts.
 *
 * Needs what a typecheck needs: the installed packages, and the factory-db client (npm run generate -w @nexus/factory-db).
 *
 * Run: node scripts/factory/check-robot-types.mjs [--all]
 */
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const TESTS = join(ROOT, 'apps/factory-web/tests')
const CONFIGS = ['golden-flow/_harness/tsconfig.json', 'golden-flow/_harness/tsconfig.stack.json']
const HEAP = '--max-old-space-size=7168'
const started = Date.now()

const all = !!process.env.CI || process.argv.includes('--all')
if (all && !process.execArgv.includes(HEAP)) {
  const run = spawnSync(process.execPath, [HEAP, fileURLToPath(import.meta.url), '--all'], { stdio: 'inherit' })
  if (run.status === null) console.error(`check-robot-types: ended by ${run.signal ?? run.error?.message}, so nothing is proven`)
  process.exit(run.status ?? 1)
}

const slashed = (path) => path.split(sep).join('/')
const own = readdirSync(TESTS, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
  .map((entry) => slashed(join(entry.parentPath, entry.name)))

const problems = []
const checked = new Set()
const leftOut = []
for (const [index, config] of CONFIGS.entries()) {
  const parsed = ts.getParsedCommandLineOfConfigFile(join(TESTS, config), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => problems.push(diagnostic),
  })
  if (!parsed) continue
  if (index > 0 && !all) {
    leftOut.push(...parsed.fileNames.map(slashed))
    continue
  }
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options, configFileParsingDiagnostics: ts.getConfigFileParsingDiagnostics(parsed) })
  problems.push(...program.getConfigFileParsingDiagnostics(), ...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics())
  // The program's own roots: a file that is only imported by them belongs to the other program.
  for (const name of parsed.fileNames.map(slashed)) {
    const file = program.getSourceFile(name)
    if (!file || checked.has(name)) continue
    checked.add(name)
    problems.push(...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file))
  }
}

const unique = ts.sortAndDeduplicateDiagnostics(problems)
const host = { getCanonicalFileName: (name) => name, getCurrentDirectory: () => ROOT, getNewLine: () => '\n' }
if (unique.length > 0) process.stdout.write(ts.formatDiagnostics(unique, host))
const missed = own.filter((name) => !checked.has(name) && !leftOut.includes(name))
for (const name of missed) console.log(`${slashed(relative(ROOT, name))}: in neither tsconfig of the golden flow's harness, so nobody checks its types`)

const seconds = Math.round((Date.now() - started) / 1000)
if (unique.length + missed.length > 0 || own.length === 0) {
  console.error(`check-robot-types: ${unique.length} type error(s), ${missed.length} file(s) that nobody checks, of ${own.length} files (${seconds} s)`)
  process.exit(1)
}
const names = leftOut.map((name) => slashed(relative(TESTS, name)).split('/').at(-1)).join(' and ')
console.log(`check-robot-types: ok (${checked.size} of ${own.length} files, ${seconds} s)${names ? `; left out here: ${names} (5 GB: GitHub checks them, or --all)` : ''}`)
