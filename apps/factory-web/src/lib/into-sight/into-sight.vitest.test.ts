import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('../..', import.meta.url))
function* files(dir = ''): Generator<{ readonly path: string; readonly text: string }> {
  for (const entry of readdirSync(join(SRC, dir), { withFileTypes: true })) {
    const path = posix.join(dir, entry.name)
    if (entry.isDirectory()) yield* files(path)
    else if (path.endsWith('.tsx') && !/\.test\.|Lab[A-Z]|-lab\/|-grid\/view\//.test(path)) yield { path, text: readFileSync(join(SRC, path), 'utf8') }
  }
}

describe('what a press opens in another part of the page', () => {
  it('a day of a calendar that opens under it comes into sight (a window needs no help)', () => {
    // It keeps the day for a part of its own page; one that opens a window or a small box at the day itself says a name of its own here.
    const calendars = [...files()].filter(({ text }) => /onDayOpen=\{\((?:iso|date)\) =>\s*\{?\s*(?:set[A-Z]\w*|onDay)\(/.test(text))
    expect(calendars.length).toBeGreaterThan(3)
    const wrong = calendars.filter(({ text }) => !/useIntoSight<[A-Za-z]+>\(\)/.test(text)).map(({ path }) => path)
    expect(wrong).toEqual([])
  })

  it('a part that says the words of the design system is given their list: else a person reads "barList.empty"', () => {
    const all = [...files()]
    const given = all.flatMap(({ path, text }) => [...text.matchAll(/<WithMessages\s+namespaces=\{([^}]*)\}/g)].map(([, lists]) => ({ dir: posix.dirname(path), lists: lists! })))
    const wrong = all
      .filter(({ path, text }) => /useDsLabels\(/.test(text) && !path.startsWith('lib/i18n/'))
      .filter(({ path }) => {
        for (let dir = posix.dirname(path); dir !== '.'; dir = posix.dirname(dir)) {
          const near = given.filter((one) => one.dir === dir || one.dir === `${dir}/view`)
          // A name in place of the words (`LISTS`, `[...]`) is not followed.
          if (near.length > 0) return !near.some(({ lists }) => lists.includes("'ds-words'") || lists.includes('...') || /^\s*[A-Z_]+\s*$/.test(lists))
        }
        return false
      })
      .map(({ path }) => path)
    expect(wrong).toEqual([])
  })
})
