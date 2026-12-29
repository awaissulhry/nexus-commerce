import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * A page's container that says a word itself (the bar after a press, a window it opens, the name of a file) loads that page's words around itself.
 * The office's layout brings only the shell's words; a view that loads its own words below does not help the container above it, which then says the
 * key ("site.done.address") instead of the sentence.
 */
const SRC = resolve(__dirname, '../..')
const OFFICE = join(SRC, 'app/(office)')

const pagesIn = (folder: string): string[] =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    return statSync(path).isDirectory() ? pagesIn(path) : name === 'page.tsx' ? [path] : []
  })
const fileOf = (from: string, wanted: string): string | null => {
  if (!wanted.startsWith('.')) return null
  const base = resolve(dirname(from), wanted)
  return [`${base}.tsx`, `${base}/index.tsx`].find((path) => existsSync(path)) ?? null
}
const LOADS = /<\w*(?:Messages|I18nProvider|Words)\b/
const SAYS = /\buse(?:Scoped)?T\((?!'shell'\))/

describe('the words of a page', () => {
  it('are loaded around every container that says one', () => {
    const silent = new Set<string>()
    for (const page of pagesIn(OFFICE)) {
      const text = readFileSync(page, 'utf8')
      if (LOADS.test(text)) continue
      for (const [, wanted] of text.matchAll(/from '([^']+)'/g)) {
        const file = fileOf(page, wanted!)
        if (!file) continue
        const container = readFileSync(file, 'utf8')
        if (SAYS.test(container) && !LOADS.test(container)) silent.add(relative(SRC, file))
      }
    }
    expect([...silent].sort()).toEqual([])
  })
})
