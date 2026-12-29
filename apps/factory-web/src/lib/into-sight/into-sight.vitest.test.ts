import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { inSight } from './use-said-in-sight'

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

  it('a part that says words of the design system is given their list: else a person reads "barList.empty" or "photo.startCamera"', () => {
    const all = [...files()]
    // `WithMessages`, and the wrappers of the areas that hand their lists on to it (`QualityMessages namespaces={…}`).
    const given = all.flatMap(({ path, text }) => [...text.matchAll(/<\w*Messages\s+(?:namespaces|extra)=\{([^}]*)\}/g)].map(([, lists]) => ({ dir: posix.dirname(path), lists: lists! })))
    const asked = [
      { hook: /\buseDsLabels\(/, list: /'ds-words'/ },
      { hook: /\busePhotoWords\(/, list: /'photo-kit'|PHOTO_KIT_NAMESPACE/ },
    ]
    const wrong = asked.flatMap(({ hook, list }) =>
      all
        .filter(({ path, text }) => hook.test(text) && !path.startsWith('lib/i18n/') && !path.startsWith('lib/ds-words/'))
        .filter(({ path }) => {
          // Everybody above it, up to its area: the lists of an outer part reach the inner ones.
          const above: string[] = []
          for (let dir = posix.dirname(path); dir.split('/').length > 1; dir = posix.dirname(dir)) above.push(...given.filter((one) => one.dir === dir || one.dir === `${dir}/view`).map(({ lists }) => lists))
          // A name in place of the words (`LISTS`, `[...]`) is not followed.
          return above.length > 0 && !above.some((lists) => list.test(lists) || lists.includes('...') || /^\s*[A-Z_]+\s*$/.test(lists))
        })
        .map(({ path }) => `${path} ${list.source}`),
    )
    expect(wrong).toEqual([])
  })

  it('what a page says in a line at its top is also said at the foot, when that line is out of sight', () => {
    const seen = { top: 112, bottom: 900 }
    expect(inSight({ top: 160, bottom: 180 }, seen)).toBe(true)
    expect(inSight({ top: -1844, bottom: -1824 }, seen)).toBe(false)
    expect(inSight({ top: 80, bottom: 100 }, seen)).toBe(false) // behind the head that stays
    expect(inSight({ top: 901, bottom: 930 }, seen)).toBe(false)
    expect(readFileSync(join(SRC, 'areas/planning/board/view/BoardView.tsx'), 'utf8')).toContain('useSaidInSight<HTMLSpanElement>(model.notice, model.noticeTurn)')
  })
})
