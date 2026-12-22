import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ListFilterSpec } from '@nexus/factory-domain/views/filters/spec'

/**
 * N33 — no filter bar shows a word's key ("field.keeper", "users.status.INACTIVE"): every page's `listFilter(SPEC, {…})` is read from its
 * file. A field has its name in list-filters or in the page's `labels`; a fixed value drawn with one plain key (`status.${value}`) has its
 * word, in both languages, in one file of words that knows all the values. A value the page says in another way is the page's own test.
 */

const SRC = fileURLToPath(new URL('../../', import.meta.url))
const LISTS = fileURLToPath(new URL('../../../../../packages/factory-domain/src/views/filters/lists/', import.meta.url))
type Words = { readonly [key: string]: Words | string | undefined }
const wordsOf = (locale: string): Record<string, Words> => {
  const folder = join(SRC, '../messages', locale)
  return Object.fromEntries(readdirSync(folder).map((file) => [file, JSON.parse(readFileSync(join(folder, file), 'utf8')) as Words]))
}
const WORDS = { en: wordsOf('en'), it: wordsOf('it') }
const word = (words: Words | undefined, path: string): unknown => path.split('.').reduce<unknown>((at, key) => (at as Words | undefined)?.[key], words)

/** Where a page's `t` may stand: a file of words, or one page's part of it (planning-demand's `mps`). */
const places = (files: Record<string, Words>): Words[] => Object.values(files).flatMap((words) => [words, ...Object.values(words).filter((part): part is Words => typeof part === 'object')])

const filesOf = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesOf(join(folder, entry.name)) : /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? [join(folder, entry.name)] : []))

/** The text of a call, from its name to its closing bracket. */
function callAt(text: string, from: number): string {
  let depth = 0
  for (let i = text.indexOf('(', from); i < text.length; i += 1) {
    if (text[i] === '(') depth += 1
    if (text[i] === ')' && (depth -= 1) === 0) return text.slice(from, i + 1)
  }
  return text.slice(from)
}

describe('N33 — every filter has its words', () => {
  it('the name of every field, and every fixed value drawn with a plain key, in English and Italian', async () => {
    const specs = new Map<string, ListFilterSpec[]>()
    for (const file of readdirSync(LISTS).filter((name) => name.endsWith('.ts') && !name.includes('.test.')))
      for (const [name, value] of Object.entries((await import(join(LISTS, file))) as Record<string, unknown>))
        if ((value as ListFilterSpec | null)?.fields && (value as ListFilterSpec).list) specs.set(name, [...(specs.get(name) ?? []), value as ListFilterSpec])

    const faults: string[] = []
    let calls = 0
    // The office's pages and the portal's (N33 at the customer's door).
    for (const file of [...filesOf(join(SRC, 'areas')), ...filesOf(join(SRC, 'portal'))]) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/listFilter\(\s*([A-Z0-9_]+)\s*,/g)) {
        const named = specs.get(match[1]!) ?? []
        // Two lists of two areas may share a constant's name: the page's import says which area, and one that has every word is enough.
        const call = callAt(text, match.index)
        const at = file.slice(SRC.length)
        const wrong = named.map((spec) =>
          spec.fields.flatMap((field) => {
            const missing: string[] = []
            for (const locale of ['en', 'it'] as const)
              if (typeof word(WORDS[locale]['list-filters.json'], `field.${field.key}`) !== 'string' && !new RegExp(`labels:[\\s\\S]*\\b${field.key}\\b`).test(call)) missing.push(`${at}: ${spec.list} has no name for "${field.key}" (${locale})`)
            const plain = new RegExp(`\\b${field.key}: \\((\\w+)\\) => \\w+\\(\`([\\w.-]*)\\$\\{\\1\\}\`\\)`).exec(call)
            if (field.kind === 'choice' && field.values && plain)
              for (const locale of ['en', 'it'] as const)
                if (!places(WORDS[locale]).some((words) => field.values!.every((value) => typeof word(words, `${plain[2]}${value}`) === 'string'))) missing.push(`${at}: ${spec.list} "${field.key}" has a value without its word under ${plain[2]} (${locale})`)
            return missing
          }),
        )
        if (named.length > 0) calls += 1
        if (wrong.length > 0 && wrong.every((list) => list.length > 0)) faults.push(...wrong[0]!)
      }
    }
    expect(faults).toEqual([])
    expect(calls).toBeGreaterThan(150)
  }, 60_000)
})
