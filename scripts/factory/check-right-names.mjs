#!/usr/bin/env node
/**
 * check-right-names — RULE: a right that the web asks for by its name is a right that exists. The session's rights are plain texts, so a wrong name is no
 * type error: `permissions.includes('audit.view')` is false for everybody (the right is `audit.read`), and the door behind it never shows, to nobody's
 * surprise. Two such names stood in the web until 31 December 2026.
 *
 * Looked at: `permissions.includes('…')` (also `session.permissions`, `permissions?.`) and `may('…')` with a name that has a dot, in apps/factory-web/src.
 * Known: the domain's own catalogue of rights (packages/factory-domain/src/auth/permissions/catalogue.ts), read as the program reads it, with the money
 * rights in it. Better than a name in the web: the domain's constant (THREADS_GROUPS_MANAGE_OWN).
 *
 * Run: node scripts/factory/check-right-names.mjs
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tsImport } from 'tsx/esm/api'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').filter(Boolean)

const { FACTORY_PERMISSIONS } = await tsImport('./packages/factory-domain/src/auth/permissions/catalogue.ts', { parentURL: new URL('../../', import.meta.url).href })
if (!FACTORY_PERMISSIONS?.isDeclared?.('audit.read') || !FACTORY_PERMISSIONS.isDeclared('money.price') || FACTORY_PERMISSIONS.isDeclared('audit.view')) {
  console.error("check-right-names: the domain's catalogue of rights does not answer as it did: this guard would look at nothing")
  process.exit(1)
}

const ASKS = /(?:\bpermissions\??\.includes|\bmay)\('([a-z][a-zA-Z_]*(?:\.[a-zA-Z_]+)+)'\)/g
const wrong = []
let asked = 0
for (const file of git('ls-files', 'apps/factory-web/src').filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)))
  readFileSync(`${ROOT}/${file}`, 'utf8')
    .split('\n')
    .forEach((line, at) => {
      for (const [, name] of line.matchAll(ASKS)) {
        asked += 1
        if (!FACTORY_PERMISSIONS.isDeclared(name)) wrong.push(`${file}:${at + 1}  '${name}' is no right`)
      }
    })

if (wrong.length > 0) {
  console.error(`check-right-names: ${wrong.length} right(s) asked for by a name that does not exist, so nobody ever has them:\n  ${wrong.join('\n  ')}`)
  process.exit(1)
}
console.log(`check-right-names: ok (${asked} questions)`)
