import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../lib/api/errors'
import { CATALOGUE, createTranslator, messagesFor, URDU } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { taskProblemOf } from '../tasks/shared/task-api'
import { Ticks } from '../tasks/shared/view/TaskParts'
import { anywayActWords, otherKindAnywayOf } from './anyway'
import { KIND_REASON_MAX, kindReasonOf } from '../tasks/shared/anyway'
import { FLOOR_REFUSALS, refusalWordsOf } from './refusal'

/**
 * owr-a-gh-walk2-floor (glitch hunt 2026-12-07, S5's end-to-end walk 2, rows E32 E33 E34) — the basket screen on a station tablet:
 *   E32  a Start (or Done) of a step that is other work than the station's (the API's OTHER_KIND, "or give the reason it is done here")
 *        said only "This cannot be done now. Ask your team leader." — now the floor's own words and the floor's "Do it anyway?" window:
 *        its reason goes with the act again as the API's `kindReason` (kept on the scan and its audit row), and the Done of the same
 *        step on this page carries the same reason (no second window)
 *   E33  after a department pick in the head the page still said "This basket is in another department" until a reload — it reads the
 *        basket again on every pick (the phone head's `picks`), as the basket home does
 *   E34  the two ticks said "Recorded by the office" / "Registrato dall'ufficio" for the worker's own act — now "Sent and saved"
 * Made-up data.
 */

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const tb = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)
const tbIt = createTranslator('it', messagesFor('it', ['floor-basket'])['floor-basket']!)

/** The API's refusal of a Start at a cutting station of sewing work (factory-domain production/scans reportDecision). */
const otherKind = () =>
  taskProblemOf(
    new ApiError('conflict', 409, 'conflict', 'Refused.', null, [
      { path: 'refusal/OTHER_KIND', message: 'CUT-01 is a cutting station; Op 20 Stitch the body is sewing work.' },
      { path: 'fix', message: 'Report it at a sewing station, or give the reason it is done here.' },
    ]),
  )

describe('E32 — a step of another kind of work: the floor\'s words and "Do it anyway?" with a reason', () => {
  it('the refusal is said in the floor\'s words (en, it, ur), never "Ask your team leader" alone, never the station code or an Op number', () => {
    expect(FLOOR_REFUSALS).toContain('OTHER_KIND')
    const words = refusalWordsOf('OTHER_KIND', tb)
    expect(words).not.toBe(tb('refused.other'))
    expect(words).not.toMatch(/CUT-|Op \d/)
    for (const catalogue of [CATALOGUE.en['floor-basket']!, CATALOGUE.it['floor-basket']!, URDU['floor-basket']!]) {
      expect(catalogue['refused.OTHER_KIND']).toBeTruthy()
      expect(catalogue['anyway.OTHER_KIND']).toBeTruthy()
    }
  })

  it('a refused Start or Done opens the window in the floor\'s words; any other refusal (or OTHER_KIND with another rule) does not', () => {
    expect(otherKindAnywayOf(otherKind(), 'start', tb)).toEqual({ kind: 'otherKind', act: 'start', warnings: [{ code: 'OTHER_KIND', words: tb('anyway.OTHER_KIND') }] })
    expect(otherKindAnywayOf(otherKind(), 'done', tbIt)).toMatchObject({ act: 'done', warnings: [{ code: 'OTHER_KIND', words: tbIt('anyway.OTHER_KIND') }] })
    expect(otherKindAnywayOf(otherKind(), 'start', tb)!.warnings[0]!.words).not.toMatch(/CUT-|Op \d|sewing station/)
    const both = taskProblemOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/OTHER_KIND', message: 'x' }, { path: 'refusal/ON_HOLD', message: 'y' }]))
    expect(otherKindAnywayOf(both, 'start', tb)).toBeNull()
    expect(otherKindAnywayOf(taskProblemOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/ON_HOLD', message: 'y' }])), 'start', tb)).toBeNull()
    expect(otherKindAnywayOf({ kind: 'offline' }, 'start', tb)).toBeNull()
  })

  it('the window\'s button is the act\'s own: "Start" / "Done" (it: "Inizia" / "Fatto")', () => {
    expect(anywayActWords('start', tb)).toBe('Start')
    expect(anywayActWords('done', tb)).toBe('Done')
    expect(anywayActWords('done', tbIt)).toBe('Fatto')
  })

  it('the reason fits the API\'s kindReason (3 to 200 characters): a tile\'s words as they are, a long note cut with "…"', () => {
    expect(kindReasonOf('  Machine is down  ')).toBe('Machine is down')
    const long = `Other (say why): ${'the sewing station is taken by the samples '.repeat(10)}`
    const cut = kindReasonOf(long)
    expect(cut.length).toBe(KIND_REASON_MAX)
    expect(cut.endsWith('…')).toBe(true)
    expect(KIND_REASON_MAX).toBe(200)
  })

  it('the page: the window opens on the refusal (Start and Done), its reason sends the act again with kindReason, the Done of the same step carries it', () => {
    const page = read('./page/BasketPage.tsx')
    expect(page).toContain("otherKindAnywayOf(sent.answer.problem, 'start', tb)")
    expect(page).toContain("otherKindAnywayOf(sent.answer.problem, 'done', tb)")
    expect(page).toContain("if (held.kind === 'otherKind') return void sendOtherKind(held, override)")
    expect(page).toContain('...kindReasonFor(operationId, route)')
    expect(page).toContain("...kindReasonFor(operationId, 'report')")
  })
})

describe('E33 — the basket page reads the basket again after a department pick', () => {
  it('the page follows the phone head\'s picks (any page\'s pick), as the basket home does', () => {
    const page = read('./page/BasketPage.tsx')
    expect(page).toContain('const head = usePhoneHead(workingPersonOf(me))')
    expect(page).toMatch(/if \(picksSeen\.current === head\.picks\) return\n {4}picksSeen\.current = head\.picks\n {4}void read\(scanned\)\n {2}\}, \[head\.picks, read, scanned\]\)/)
  })
})

describe('E34 — the two ticks say the worker\'s act was sent and saved, never that the office did it', () => {
  it('"Sent and saved" (en), "Inviato e salvato" (it), Urdu without "office"; the final inspection\'s kept line too', () => {
    expect(CATALOGUE.en['floor-tasks']!['ticks.recorded']).toBe('Sent and saved')
    expect(CATALOGUE.it['floor-tasks']!['ticks.recorded']).toBe('Inviato e salvato')
    expect(CATALOGUE.en['floor-final-plan']!['kept.recorded']).toBe('Sent and saved.')
    expect(CATALOGUE.it['floor-final-plan']!['kept.recorded']).toBe('Inviato e salvato.')
    for (const words of [URDU['floor-tasks']!['ticks.recorded'], URDU['floor-final-plan']!['kept.recorded']]) expect(words).not.toContain('دفتر')
    const html = renderToString(createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['floor-tasks']) }, createElement(Ticks, { state: 'recorded' })))
    expect(html).toContain('Inviato e salvato')
    expect(html).not.toContain('ufficio')
  })
})
