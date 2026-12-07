import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { BOARD } from './board/fixtures'
import { DEFAULT_CONTROLS, NAMESPACE, resourceLanesOf, type Words } from './board/model'

/**
 * gh-s4 (glitch hunt PL-7, PL-8, PL-9, PL-12 … PL-15): planning said untrue things.
 * - PL-7: a line lane whose load the API withholds (it adds up every customer's work) was labelled "A workshop …".
 * - PL-8: the board's resync re-read the board only: change log, open what-if and workshops stayed stale on the live server.
 * - PL-9: the no-site banners sent people to Planning settings, which cannot make a site.
 * - PL-12: the planned orders list stopped at 500 with no word (its answer now says `truncated`).
 * - PL-13 … PL-15: CSV names took the UTC day, the move notice showed a raw ISO date, "today" stayed as when the page opened.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it'): Words => ({ t: createTranslator(locale, messagesFor(locale, [NAMESPACE])[NAMESPACE]!), locale, timeZone: 'Europe/Rome' })

describe('gh-s4 — planning says true things', () => {
  it('PL-7: a withheld line lane says why; a real workshop lane keeps its own words (en + it)', () => {
    const line = BOARD.lanes.find((lane) => lane.kind === 'LINE')!
    const withheld = { ...BOARD, lanes: [{ ...line, cells: null }] }
    const [lane] = resourceLanesOf(withheld, DEFAULT_CONTROLS, words('en'))
    expect(Object.values(lane!.capacityWords ?? {})[0]).toBe("This lane adds up every customer's work: its load needs access to all customers.")
    const [workshop] = resourceLanesOf({ ...BOARD, lanes: [{ ...line, kind: 'WORKSHOP', cells: null }] }, DEFAULT_CONTROLS, words('it'))
    expect(Object.values(workshop!.capacityWords ?? {})[0]).toBe('Un terzista: la sua capacità in minuti standard non si pianifica qui.')
  })

  it('PL-8: the board resyncs what a live hint reads (board, change log, what-if, workshops)', () => {
    const source = read('./board/BoardPage.tsx')
    expect(source).toMatch(/\(\) => \{\s*reread\(\)\s*rereadWorkshops\(\)\s*\},\s*siteId !== null,/)
  })

  it('PL-9: no planning page sends anyone to Planning settings to make a site (en + it)', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const ns of ['planning-demand', 'planning-promise', 'planning-board', 'planning-capacity', 'planning-exceptions', 'planning-allocation']) {
        const text = readFileSync(new URL(`../../../messages/${locale}/${ns}.json`, import.meta.url), 'utf8')
        expect(text, `${locale}/${ns}`).not.toMatch(/(set up|imposta) (a plant|uno stabilimento) in (Planning settings|Impostazioni pianificazione)/)
      }
    }
  })

  it('PL-13 … PL-15: no CSV is named by the UTC day; the move notice says its date in words; today is read when pressed', () => {
    for (const path of ['./mrp/PlanPage.tsx', './exceptions/ExceptionsPage.tsx', './leather/LeatherPage.tsx']) expect(read(path), path).not.toContain('new Date().toISOString().slice(0, 10)')
    const plan = read('./mrp/PlanPage.tsx')
    expect(plan).toContain("phrase('mrp:notice.moved', { material: line.item.code, date: formatDate(dialog.date, { locale }) })")
    expect(plan).toContain('moveFirmProblem(line, dialog.date, todayIn(DEFAULT_TIME_ZONE))')
  })
})
