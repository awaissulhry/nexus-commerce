import { readFileSync } from 'node:fs'
import { createElement, Fragment, type ReactElement, type ReactNode } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { ORDER_WAIT_KINDS, WAIT_DOORS } from '@nexus/factory-domain/sales/orders/waits'
import { LOCALES } from '../i18n/locales'
import { ReaderProvider } from '../i18n/provider'
import { render, textOf } from '../record-thread/parts/testing'
import { waitsChipOf } from './chip'
import { opensWaits, sinceDay, waitActOf, waitCountsOf, waitDoorKeyOf, waitFaceOf, withWaitsOpen, type WaitAct, type WaitDoors } from './model'
import { waitCountsField, waitsField, type OrderWait, type OrderWaits } from './schema'
import { WaitsButton } from './view/WaitsButton'
import { WaitsWindow, type WaitsWindowActions } from './view/WaitsWindow'
import { waitsWordsFor } from './words'
import { z } from 'zod'

// The made-up days below are of this year for the page: it adds the year to a day of another one, so its clock stands on their December.
beforeAll(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-17T10:00:00Z') }))
afterAll(() => void vi.useRealTimers())

/**
 * N14 (owner round 2026-12-17, Session 3 PR 2; contract § 9.1, § 9.2; pictures 01, 04, 07–09): ONE number — the button in the header, the rows
 * of the window and the list's chip; every row its own door; nothing waits: no button. Made-up data. The window frame is drawn plain here
 * (the DS dialog needs a browser).
 */
vi.mock('../window-shell/view/WindowShell', () => ({
  WindowShell: (props: { open: boolean; title: ReactNode; subtitle?: ReactNode; beside?: ReactNode; children: ReactNode }) =>
    props.open ? createElement('section', { 'data-window': '' }, createElement('h2', null, props.title), createElement('p', null, props.subtitle), props.children, createElement(Fragment, null, props.beside)) : null,
}))

const wait = (kind: string, to: string, over: Partial<OrderWait> = {}): OrderWait => ({ kind, label: { en: `Made-up ${kind}`, it: `Inventato ${kind}` }, since: '2026-12-02T09:00:00.000Z', late: false, door: { to, id: `id-${kind}` }, ...over })
const MINE = [wait('DEPOSIT', 'PAYMENT', { late: true }), wait('DESIGN', 'APPROVAL'), wait('FILE_CHECK', 'FILE_ASK')]
const THEIRS = [wait('CHANGE_REQUEST', 'CHANGE_REQUEST'), wait('PROBLEM', 'PROBLEM')]
const WAITS: OrderWaits = { forYou: MINE, onOther: THEIRS }
const NONE: OrderWaits = { forYou: [], onOther: [] }

const ran: string[] = []
const doorsOf = (act: (row: OrderWait) => WaitAct): WaitDoors => Object.fromEntries(WAIT_DOORS.map((to) => [to, act])) as unknown as WaitDoors
const RUN = doorsOf((row) => ({ run: () => void ran.push(row.door.id) }))
const office = (node: ReactElement) => render(node, 'en')
const windowOf = (side: 'office' | 'portal', waits: OrderWaits, doors: WaitDoors = RUN, actions: Partial<WaitsWindowActions> = {}) =>
  createElement(WaitsWindow, { model: { open: true, side, order: 'SO-2026-0007', subject: 'Made-up suits', other: side === 'office' ? 'Brand Alpha' : null, waits }, actions: { onClose: () => undefined, doors, ...actions } })
const rowsOf = (html: string) => html.match(/<li [^>]*class="fw-ow-row"[^>]*data-kind="[A-Z_]+"/g) ?? []

describe('N14: the window’s rows = the number on the button = the list’s chip', () => {
  for (const side of ['office', 'portal'] as const) {
    it(`${side}: three rows, "3 things wait for you", "3 for you"`, () => {
      const html = office(windowOf(side, WAITS))
      const button = textOf(office(createElement(WaitsButton, { waits: WAITS, side, other: side === 'office' ? 'Brand Alpha' : null, onOpen: () => undefined })))
      const [chip] = waitsChipOf({ forYou: MINE.length, onOther: THEIRS.length }, waitsWordsFor('en', side === 'portal' ? 'outside' : 'office'), 'open:ORDER:o1')
      expect(rowsOf(html)).toHaveLength(3)
      expect(waitCountsOf(WAITS)).toEqual({ forYou: rowsOf(html).length, onOther: 2 })
      expect(button).toContain('3 things wait for you')
      expect(button).toContain(side === 'office' ? '2 wait on Brand Alpha' : '2 wait on the factory')
      expect(chip).toMatchObject({ words: '3 for you', tone: 'warning', mark: 'you', door: { kind: 'page', target: 'open:ORDER:o1' } })
      expect(textOf(html)).toContain('Waiting for you 3')
    })
  }

  it('nothing for the reader: no amber button — the quiet pill alone (and the list\'s grey chip, next round B1); nothing at all: nothing drawn', () => {
    const quiet = office(createElement(WaitsButton, { waits: { forYou: [], onOther: THEIRS }, side: 'office', other: null, onOpen: () => undefined }))
    expect(quiet).not.toContain('fw-ow-btn')
    expect(textOf(quiet)).toContain('2 wait on the customer')
    for (const waits of [NONE, null, undefined]) expect(office(createElement(WaitsButton, { waits, side: 'portal', other: null, onOpen: () => undefined }))).toBe('')
    // Next round 2026-12-18 (B1, Owner Q3 = A): the list row says the page's ONE number — yours, else the other side's — so a row where only
    // the other side owes something has the grey "N wait on …" chip (no amber), not an empty cell. Nothing at all: no chip.
    expect(waitsChipOf({ forYou: 0, onOther: 4 }, waitsWordsFor('en'), 'x')).toEqual([{ tone: 'neutral', icon: 'hourglass', mark: 'waits', words: '4 wait on the customer', hint: '4 things wait on the customer on this order: open them', door: { kind: 'page', target: 'x' } }])
    expect(waitsChipOf({ forYou: 0, onOther: 1 }, waitsWordsFor('en', 'outside'), 'x', 'portal')).toMatchObject([{ tone: 'neutral', mark: 'waits', words: '1 waits on the factory' }])
    expect(waitsChipOf({ forYou: 0, onOther: 2 }, waitsWordsFor('it', 'outside'), 'x', 'portal')[0]?.hint).toBe('2 cose aspettano la fabbrica su questo ordine: apritele')
    for (const counts of [{ forYou: 0, onOther: 0 }, null, undefined]) expect(waitsChipOf(counts, waitsWordsFor('en'), 'x')).toEqual([])
    expect(textOf(office(windowOf('office', NONE)))).toContain('Nothing waits for you on this order.')
  })

  it('one thing: the singular, in both languages; the portal says "voi"', () => {
    const one = { waits: { forYou: [MINE[0]!], onOther: [] }, other: null, onOpen: () => undefined }
    expect(textOf(office(createElement(WaitsButton, { ...one, side: 'office' })))).toBe('1 thing waits for you')
    const outside = createElement(ReaderProvider, { reader: 'outside', children: createElement(WaitsButton, { ...one, side: 'portal' }) } as never)
    expect(textOf(render(outside, 'it'))).toBe('1 cosa aspetta voi')
  })
})

describe('N14: each row opens its own door', () => {
  it('every door of the contract has an act, and every kind its words on both doors, in both languages', () => {
    for (const to of WAIT_DOORS) expect(waitActOf(RUN, wait('DESIGN', to)), to).not.toBeNull()
    for (const kind of ORDER_WAIT_KINDS) {
      expect(waitFaceOf(kind).icon, kind).not.toBe('hourglass')
      for (const side of ['office', 'portal'] as const)
        for (const locale of LOCALES) {
          const key = waitDoorKeyOf(side, kind)
          expect(waitsWordsFor(locale, side === 'portal' ? 'outside' : 'office')(key), `${locale} ${side} ${kind}`).not.toBe(key)
        }
    }
  })

  it('an act is a button, an address a real link, no door here: words only; a kind or a door this page does not know keeps its words', () => {
    const html = office(windowOf('portal', { forYou: [wait('DESIGN', 'APPROVAL'), wait('REST', 'PAYMENT'), wait('LABEL', 'SHIPMENT'), wait('BRAND_NEW', 'SOMEWHERE')], onOther: [] }, { ...RUN, PAYMENT: () => ({ href: '/p/A/orders/1?tab=money' }), SHIPMENT: () => null }))
    const row = (kind: string) => html.split(`data-kind="${kind}"`)[1]!.split('</li>')[0]!
    expect(row('DESIGN')).toContain('<button')
    expect(row('REST')).toMatch(/<a [^>]*href="\/p\/A\/orders\/1\?tab=money"/)
    expect(row('LABEL')).not.toMatch(/<a |<button/)
    expect(row('BRAND_NEW')).not.toMatch(/<a |<button/)
    expect(textOf(row('BRAND_NEW'))).toContain('Made-up BRAND_NEW')
  })

  it('late and "since" are said; the other side folds; "All changes" only where the page has it', () => {
    const html = office(windowOf('office', WAITS, RUN, { onAllChanges: () => undefined }))
    expect(textOf(html.split('data-kind="DEPOSIT"')[1]!.split('</li>')[0]!)).toContain('since 2 Dec late')
    expect(html).toContain('aria-expanded="true"')
    expect(textOf(html)).toContain('Waiting on Brand Alpha 2')
    expect(textOf(html)).toContain('All changes')
    expect(textOf(office(windowOf('office', WAITS)))).not.toContain('All changes')
  })
})

describe('N14: the reads and the address', () => {
  it('an older answer, or one this page cannot read: no waits (no button), never an error', () => {
    const read = z.object({ ...waitsField, ...waitCountsField })
    expect(read.parse({})).toEqual({})
    expect(read.parse({ waits: 'x', waitCounts: 3 })).toEqual({})
    expect(read.parse({ waits: WAITS, waitCounts: { forYou: 3, onOther: 2 } })).toEqual({ waits: WAITS, waitCounts: { forYou: 3, onOther: 2 } })
  })
  it('?waits=1 opens the window, whatever the address holds', () => {
    expect(withWaitsOpen('/p/A/orders/1')).toBe('/p/A/orders/1?waits=1')
    expect(withWaitsOpen('/w/S/sales/orders/1?tab=money#x')).toBe('/w/S/sales/orders/1?tab=money&waits=1#x')
    expect(opensWaits(new URLSearchParams('waits=1'))).toBe(true)
    expect(opensWaits(new URLSearchParams(''))).toBe(false)
    expect(opensWaits(null)).toBe(false)
  })
  it('"2 Dec", with its year only when it is another', () => {
    const now = new Date('2026-12-17T10:00:00Z')
    expect(sinceDay('2026-12-02T09:00:00Z', 'en', now)).toBe('2 Dec')
    expect(sinceDay('2025-12-02T09:00:00Z', 'en', now)).toBe('2 Dec 2025')
  })
  it('no amount anywhere in the part: the window never prints money', () => {
    for (const file of ['./view/WaitsWindow.tsx', './view/WaitsButton.tsx', './schema.ts', './model.ts']) expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).not.toMatch(/amount|formatMoney|currency/i)
  })
})
