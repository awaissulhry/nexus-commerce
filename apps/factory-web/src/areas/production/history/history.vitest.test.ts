import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { BASKET_TRACK_ACTS } from '@nexus/factory-domain/production/history/track'
import { DONE_UNDONE_REASON, OFFICE_HAND_MARK, ON_BEHALF_MARK, ON_BEHALF_REASONS, START_UNDONE_REASON } from '@nexus/factory-domain/production/onbehalf/rules'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { leftKeys, render, textOf } from '../../../lib/record-thread/parts/testing'
import { row, ROWS, worker } from './fixtures'
import { withSite } from './HistoryPage'
import { ACT_TONE, actWords, addressOf, addressText, basketWords, byWords, departmentOf, hiddenSites, HISTORY_NAMESPACE, historyHref, isHistoryChange, noteWords, personWords, reasonWords, shortNamesOf } from './model'
import { HistoryView, type HistoryModel } from './view/HistoryView'

/**
 * S5 N26 (owner round 2026-12-17; pictures office-history-pc / -phone) — Production › Who had what without a server: the address and the
 * links other pages open it with, the words of a row, what the page draws.
 */

const words = (locale: 'en' | 'it', namespace: string) => createTranslator(locale, messagesFor(locale, [namespace])[namespace] ?? {})
const t = words('en', HISTORY_NAMESPACE)
const reasonT = words('en', 'hand-acts')
const place = { locale: 'en', timeZone: 'Europe/Rome' } as const

describe('the address', () => {
  it('q and f, and back; nothing set = no query', () => {
    expect(addressText({ q: '', f: '' })).toBe('')
    const text = addressText({ q: ' B-0000CH ', f: 'act:GIVEN;team:team-blue' })
    expect(addressOf(new URLSearchParams(text))).toEqual({ q: 'B-0000CH', f: 'act:GIVEN;team:team-blue' })
  })

  it('the links of the basket window, the order page and the person window put ONE filter on', () => {
    for (const [field, id] of [['basket', 'bundle-1'], ['order', 'order-100'], ['person', 'wrk-omar']] as const) {
      const href = historyHref('/w/demo', { field, id })
      expect(href.startsWith('/w/demo/production/history?')).toBe(true)
      expect(addressOf(new URLSearchParams(href.split('?')[1]))).toEqual({ q: '', f: `${field}:${id}` })
    }
  })

  it('an export is told the top bar\'s site', () => {
    expect(new URLSearchParams(withSite('q=omar&f=act%3AGIVEN', 'site-demo')).get('site')).toBe('site-demo')
    expect(new URLSearchParams(withSite('q=omar', 'site-demo')).get('q')).toBe('omar')
  })

  it('the events that write a row, and no other', () => {
    expect(isHistoryChange('dispatch.assignment_changed')).toBe(true)
    expect(isHistoryChange('production.basket_moved')).toBe(true)
    expect(isHistoryChange('sales.order_changed')).toBe(false)
  })
})

describe('the words of a row', () => {
  it('every act has its word (en, it) and its colour', () => {
    for (const act of BASKET_TRACK_ACTS) {
      expect(ACT_TONE[act], act).toBeTruthy()
      for (const locale of ['en', 'it']) expect(actWords(locale, act), `${locale} ${act}`).not.toMatch(/^act\./)
    }
  })

  it('a person: the name; "A person" where the site keeps it back; a rule in words; on the floor with the device', () => {
    expect(personWords(ROWS[0]!.from, 'en')).toBe('Omar')
    expect(personWords(ROWS[3]!.to, 'en')).toBe('A person')
    expect(personWords(null, 'en')).toBe('')
    expect(byWords(ROWS[0]!, t, 'en')).toBe('Tilde · phone')
    expect(byWords(ROWS[1]!, t, 'en')).toBe('Petra Office')
    expect(byWords(ROWS[2]!, t, 'en')).not.toMatch(/^by\.|null/)
  })

  it('a worker by the first name, the whole one when two share it; an office user keeps the whole name', () => {
    const rows = [row({ from: worker('Omar Ortis'), by: worker('Tilde Team') }), row({ from: worker('Stan Stitch'), by: { kind: 'OFFICE', id: 'usr-1', name: 'Petra Office', hidden: false }, byDevice: null })]
    const short = shortNamesOf(rows)
    expect([personWords(rows[0]!.from, 'en', short), byWords(rows[0]!, t, 'en', short), byWords(rows[1]!, t, 'en', short)]).toEqual(['Omar', 'Tilde · phone', 'Petra Office'])
    const two = shortNamesOf([...rows, row({ from: worker('Omar Other') })])
    expect(two.get('Omar Ortis')).toBe('Omar Ortis')
    expect(two.get('Stan Stitch')).toBe('Stan')
  })

  it('the basket by the name every screen shows; a whole order where the act is the order\'s', () => {
    expect(basketWords(ROWS[0]!, 'en')).toBe('B-0000CH')
    expect(basketWords(ROWS[2]!, 'en')).toBe('Whole order')
    expect(basketWords(ROWS[2]!, 'it')).not.toBe('Whole order')
  })

  it('a move stands under the department it went to; after the last step: Ready to ship', () => {
    expect(departmentOf(ROWS[1]!)).toMatchObject({ department: { name: 'Stitching' }, ready: false })
    expect(departmentOf(row({ act: 'MOVED' }))).toEqual({ department: null, ready: true })
    expect(departmentOf(ROWS[0]!).department!.name).toBe('Cutting')
  })

  it('the note: the time it was given, how long another act held it, a move\'s way, then the words written', () => {
    expect(noteWords(ROWS[0]!, t, reasonT, place)).toBe('Given 10:02 → 10:40')
    expect(noteWords(row({ act: 'DONE_FOR', held: { from: '2026-12-17T09:02:00.000Z', to: '2026-12-17T09:39:30.000Z' } }), t, reasonT, place)).toBe('Held 38 min')
    expect(noteWords(row({ act: 'DONE_FOR', held: { from: '2026-12-17T07:00:00.000Z', to: '2026-12-17T09:05:00.000Z' } }), t, reasonT, place)).toBe('Held 2 h 05 min')
    expect(noteWords(ROWS[1]!, t, reasonT, place)).toBe('Cutting → Stitching')
    expect(noteWords(row({ act: 'SENT_BACK', held: null, toDepartment: { id: 'dept-1', name: 'Pattern', shortName: null }, reason: 'A seam opened' }), t, reasonT, place)).toBe('Cutting → Pattern · A seam opened')
  })

  it('why it was entered for a person: the tile in the reader\'s words, the note as written; any other reason untouched', () => {
    const forgot = ON_BEHALF_REASONS.find((entry) => entry.code === 'FORGOT_TO_SCAN')!
    const other = ON_BEHALF_REASONS.find((entry) => entry.code === 'OTHER')!
    for (const mark of [ON_BEHALF_MARK, OFFICE_HAND_MARK]) {
      expect(reasonWords(`${mark}: ${forgot.label.en}`, reasonT, 'en')).toBe('Forgot to scan')
      expect(reasonWords(`${mark}: ${forgot.label.en}`, words('it', 'hand-acts'), 'it')).not.toContain('Forgot')
      expect(reasonWords(`${mark}: ${other.label.en} (He is at the doctor)`, reasonT, 'en')).toBe('He is at the doctor')
    }
    expect(reasonWords('The customer called', reasonT, 'en')).toBe('The customer called')
    expect(reasonWords(null, reasonT, 'en')).toBeNull()
  })

  it('a Start for or a Done for taken back right after it: the server\'s words in the reader\'s language', () => {
    const undone = (reason: string, locale: 'en' | 'it') => noteWords(row({ act: 'TAKEN_BACK', held: null, reason }), words(locale, HISTORY_NAMESPACE), words(locale, 'hand-acts'), { ...place, locale })
    for (const reason of [START_UNDONE_REASON, DONE_UNDONE_REASON]) expect(undone(reason, 'en')).toBe(reason)
    expect(undone(DONE_UNDONE_REASON, 'it')).toBe('Fatto per errore: annullato subito dopo.')
    expect(undone(START_UNDONE_REASON, 'it')).toBe('Avviato per errore: annullato subito dopo.')
  })

  it('the sites that keep their workers\' names back, each once', () => {
    expect(hiddenSites([...ROWS, ROWS[3]!], [{ id: 'site-quiet', name: 'Quiet Site' }])).toEqual([{ id: 'site-quiet', name: 'Quiet Site' }])
    expect(hiddenSites(ROWS, [])).toEqual([{ id: 'site-quiet', name: null }])
    expect(worker('Omar').hidden).toBe(false)
  })
})

describe('the page', () => {
  const model: HistoryModel = { canView: true, departments: [], sites: [{ id: 'site-quiet', name: 'Quiet Site' }], q: '', f: '', rows: ROWS, cut: false, problem: null, more: true, moreProblem: null, updates: 0 }
  const draw = (over: Partial<HistoryModel> = {}, locale: 'en' | 'it' = 'en') => render(createElement(HistoryView, { model: { ...model, ...over } }), locale)

  it('the head, the search, the day it starts, the rows counted, the banner of the site without names', () => {
    const text = textOf(draw())
    for (const said of ['Who had what', 'Every give, take back, start, finish and move, per basket and per order.', 'The history has no acts from before this page.', '4 rows · newest first', 'Show 50 more', 'Quiet Site:']) expect(text).toContain(said)
    expect(draw()).toContain('Search an order, a basket, a person…')
  })

  it('a search that reaches too much says so; nothing found offers to clear; nothing yet says when it starts', () => {
    expect(textOf(draw({ cut: true, q: 'a' }))).toContain('Too many orders or people match.')
    expect(textOf(draw({ rows: [], q: 'zzz', more: false }))).toContain('No row matches your search')
    expect(textOf(draw({ rows: [], more: false }))).toContain('Nothing here yet')
  })

  it('without the right: which right to ask for, and no row', () => {
    const text = textOf(draw({ canView: false, rows: null }))
    expect(text).toContain('You may not see who had what')
    expect(text).not.toContain('newest first')
  })

  it('no key left on the screen, in en and it', () => {
    for (const locale of ['en', 'it'] as const) expect(leftKeys(draw({}, locale), ['head', 'list', 'col', 'hidden', 'note', 'on', 'card']), locale).toEqual([])
  })
})
