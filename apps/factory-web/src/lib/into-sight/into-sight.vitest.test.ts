import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FIRST_ROWS, wayTo } from './rows-in-sight'
import { lineOf, saysTheSame, toneOf, wordsOf } from './said-above'
import { seenOnly } from './seen-only'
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

describe('what a page says at its top is also said at the foot', () => {
  interface Fake { classes?: string; title?: string; desc?: string; button?: string; extra?: string }
  /** A line as the design system draws it, inside a part that may hold more. */
  const line = ({ classes = 'nds-banner info', title, desc, button = '' }: Fake): Element => {
    const self = {
      nodeType: 1, textContent: `${title ?? ''}${desc ?? ''}${button}`,
      classList: { contains: (name: string) => classes.split(' ').includes(name) },
      matches: (css: string) => css === '.nds-banner', closest: (css: string) => (css === '.nds-banner' ? self : null),
      querySelector: (css: string) => (css.endsWith('title') ? (title ? { textContent: title } : null) : desc ? { textContent: desc } : null),
    }
    return self as unknown as Element
  }
  const around = (inner: Element, more = ''): Element =>
    ({ nodeType: 1, textContent: `${more}${inner.textContent}`, matches: () => false, closest: () => null, querySelector: () => inner }) as unknown as Element
  const added = (node: Element) => ({ type: 'childList', target: around(node), addedNodes: [node] }) as unknown as MutationRecord

  it('a line that came alone, also in a box of its own; not the note of a tab that was opened', () => {
    const said = line({ title: '1 rule switched on.' })
    expect(lineOf(added(said))).toEqual([said])
    expect(lineOf(added(around(said)))).toEqual([said])
    expect(lineOf(added(around(said, 'Prices Terms Contacts ')))).toEqual([])
  })
  it('other words in the line that stands there already', () => {
    const said = line({ title: 'Saved.' })
    const words = { nodeType: 3, parentElement: said }
    expect(lineOf({ type: 'characterData', target: words, addedNodes: [] } as unknown as MutationRecord)).toEqual([said])
  })
  it('its title, else what stands under it, never the words of its button; in its own colour', () => {
    expect(wordsOf(line({ title: ' 1 rule\n switched on. ', desc: 'More', button: 'Dismiss' }))).toBe('1 rule switched on.')
    expect(wordsOf(line({ desc: 'It did not go.', button: 'Dismiss' }))).toBe('It did not go.')
    expect(toneOf(line({ classes: 'nds-banner danger' }))).toBe('danger')
    expect(toneOf(line({ classes: 'nds-banner neutral' }))).toBe('info')
  })
  it('a line that counts is said once for a press; two answers are said both', () => {
    expect(saysTheSame('Sent 5 s ago', 'Sent 16 s ago')).toBe(true)
    expect(saysTheSame('Inviato 2 minuti fa', 'Inviato 3 minuti fa')).toBe(true)
    expect(saysTheSame('Saving…', 'Saved.')).toBe(false)
    expect(saysTheSame('2 of 5 sent', '5 of 5 sent')).toBe(false)
  })
  it('at the foot the words are for the eyes only, for the line is read aloud by itself; the same words are the same message', () => {
    expect(seenOnly('Saved.').props).toMatchObject({ 'aria-hidden': true, children: 'Saved.' })
    expect(seenOnly('Saved.')).toBe(seenOnly('Saved.'))
  })
  it('stands in the place of every shell; the bars of Scrap bring their rows into sight', () => {
    expect(readFileSync(join(SRC, 'lib/undo/place.tsx'), 'utf8')).toContain('  useSaidAbove()\n')
    expect(readFileSync(join(SRC, 'areas/production/scrap/view/ScrapView.tsx'), 'utf8')).toContain('onPicked()')
  })
  it('a chosen tile brings the first rows of its list into sight, no further than they need', () => {
    expect(wayTo({ top: 1000, bottom: 3000 }, 900)).toBe(100 + FIRST_ROWS)
    expect(wayTo({ top: 850, bottom: 960 }, 900)).toBe(60) // a short list: to its end
    expect(wayTo({ top: 500, bottom: 3000 }, 900)).toBe(0)
    for (const shell of ['shell/office/OfficeShell.tsx', 'portal/shell/PortalShell.tsx']) expect(readFileSync(join(SRC, shell), 'utf8')).toContain('  useRowsInSight()\n')
  })
})
