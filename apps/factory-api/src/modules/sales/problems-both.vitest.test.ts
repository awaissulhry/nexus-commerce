import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A preview answers its problems as a list of { path, message }, with the sentence in both languages beside it (`words`). An answer drops what its shape
 * does not name, without a word: so every such list of Sales names `words`, else the Italian never leaves the server.
 */
const ROOT = resolve(import.meta.dirname, '../../../../..')
const TREES = ['apps/factory-api/src/modules/sales', 'packages/factory-domain/src/sales']
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(join(dir, entry.name)) : /\.ts$/.test(entry.name) && !entry.name.includes('.vitest.') ? [join(dir, entry.name)] : []))

describe('the problems of an answer', () => {
  it('may carry both languages', () => {
    const without = TREES.flatMap((tree) => sources(join(ROOT, tree))).filter((file) => /output\(\{ (?:code: [^}]*?, )?path: z\.string\(\), message: z\.string\(\) \}\)/.test(readFileSync(file, 'utf8')))
    expect(without.map((file) => relative(ROOT, file))).toEqual([])
  })
})
