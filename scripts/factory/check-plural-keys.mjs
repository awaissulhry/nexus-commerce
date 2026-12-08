#!/usr/bin/env node
/**
 * check-plural-keys — RULE: a catalogue key that has plural forms (`X_one`, `X_other`, … next to it) is never ALSO a plain key `X`.
 * The translator (apps/factory-web/src/lib/i18n/messages.ts `createTranslator`) reads the plain key first: with `X` present,
 * `t('X', { count })` never reaches `X_one` / `X_other`, so the count words never show (S5's walk, glitch hunt 2026-12-07:
 * E9 lays.plies, E10 ncr containmentTime.hours). Fix: rename the plain key (a heading, a label) or drop it.
 * Reads apps/factory-web/messages/{en,it,ur}/*.json. Run: node scripts/factory/check-plural-keys.mjs
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps', 'factory-web', 'messages')
const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other']
const wrong = []
for (const locale of readdirSync(ROOT).sort()) {
  let files
  try {
    files = readdirSync(join(ROOT, locale)).filter((name) => name.endsWith('.json')).sort()
  } catch {
    continue
  }
  for (const file of files) {
    const tree = JSON.parse(readFileSync(join(ROOT, locale, file), 'utf8'))
    const walk = (node, path) => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return
      const keys = new Set(Object.keys(node))
      for (const key of keys) {
        if (typeof node[key] === 'object') walk(node[key], [...path, key])
        else if (typeof node[key] === 'string' && FORMS.some((form) => keys.has(`${key}_${form}`))) wrong.push(`${locale}/${file}: ${[...path, key].join('.')}`)
      }
    }
    walk(tree, [])
  }
}
if (wrong.length > 0) {
  console.error(`check-plural-keys: ${wrong.length} key(s) are plain AND have plural forms (the plain one wins; the count words never show):`)
  for (const line of wrong) console.error(`  ${line}`)
  process.exit(1)
}
console.log('check-plural-keys: ok (no plain key next to its plural forms)')
