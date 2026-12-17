import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import { productRowsOf } from '../../../../lib/order-draft/model'
import { DRAFT_NS } from '../../../../lib/order-draft/words'
import { describedLine, kindsRecord, TODAY } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { kindOptionsOf, linesStartOf } from '../confirm-row/model'
import type { OtherRows } from './api'
import { confirmBodyOf, confirmHeldOf, confirmLinesSaidOf, linesAskedOf, openDetailsOf, promiseProblemOf, promiseStartOf } from './confirm-model'

/**
 * owb-of5 step 4 — THE Confirm window (design plan § 5g, § 5zl A; L1 pick A): the promised day (a past day refused in words, an empty
 * one too), the open details as yellow lines (only what is NOT a stop today), the lines asked (confirm-row). ONE window for the band, the sheet and Incoming. Written, not run (Owner rule).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const t = createTranslator('en', CATALOGUE.en[DRAFT_NS] ?? {})

describe('owb-of5 step 4: the promised day', () => {
  it('a past day is refused in words; an empty one too; today and later go', () => {
    expect(promiseProblemOf('2026-11-27', '2026-11-28')).toBe('cf.promisePast')
    expect(promiseProblemOf('', '2026-11-28')).toBe('cf.promiseEmpty')
    expect(promiseProblemOf('28/11/2026', '2026-11-28')).toBe('cf.promiseEmpty')
    expect(promiseProblemOf('2026-11-28', '2026-11-28')).toBeNull()
    expect(promiseProblemOf('2026-12-22', '2026-11-28')).toBeNull()
    for (const locale of LOCALES) for (const key of ['cf.promisePast', 'cf.promiseEmpty']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
  it('the field opens on the day the customer wants when it is not past, else empty', () => {
    expect(promiseStartOf('2026-12-22', '2026-11-28')).toBe('2026-12-22')
    expect(promiseStartOf('2026-11-01', '2026-11-28')).toBe('')
    expect(promiseStartOf(null, '2026-11-28')).toBe('')
  })
  it('the send carries the promised day and waits while it is refused (the hook), and the window shows the field', () => {
    const hook = read('./use-confirm-order.ts')
    // Pins moved (owr-s2-ov2a, BLOCKS A14): "No date yet" sends no day, and lifts the empty day's stop (a past day still stops).
    expect(hook).toContain('promiseDate: now.noDate ? null : now.promise.trim()')
    expect(hook).toContain('if (promiseProblemOf(now.promise, today, now.noDate) || confirmHeldOf(asked, typed, known)) return')
    expect(read('./view/ConfirmOrderWindowView.tsx')).toContain("<Field label={f('cf.promised')} error={promise ? f(promise) : undefined}")
  })
})

describe('Session 2 PR 4 (D3): a line without a product is asked in the window', () => {
  const record = kindsRecord({ seesPrices: false, custom: [describedLine({ seq: 2, style: null, description: 'Team gloves as in the mail', colourText: 'Red', quantity: 10, pieces: 10 })] })
  const line = record.request.customLines![0]!
  const rows = productRowsOf(record.request)
  const others = (mayMake: boolean): OtherRows => ({ mayMake, rows: [{ lineId: line.id, words: 'Team gloves as in the mail', kind: 'gloves', close: [] }] })
  const opened = (mayMake: boolean) => {
    const asks = linesAskedOf(rows, others(mayMake))
    return { asks, entries: linesStartOf(asks, mayMake), facts: { mayMake, details: {}, kinds: kindOptionsOf([], String, 'en') } }
  }
  it('a person who manages the products confirms at once: a new product of this customer, in its words, its colour and its pieces as asked', () => {
    const { asks, entries, facts } = opened(true)
    expect(confirmHeldOf(asks, entries, facts)).toBeNull()
    const { body, sent } = confirmBodyOf(asks, entries, facts, false)
    expect(body).toEqual({ as: 'ORDER', map: [{ lineId: line.id, into: [{ newProductKey: 'new-1', newColour: { name: 'Red' } }] }], newProducts: [{ key: 'new-1', name: 'Team gloves as in the mail', kind: 'gloves' }] })
    expect(sent).toEqual({ lines: [line.id], prices: [], newProducts: [line.id] })
  })
  it('without that right it waits for a product that is there', () => {
    const { asks, entries, facts } = opened(false)
    expect(confirmHeldOf(asks, entries, facts)).toEqual({ seq: 2, needs: ['product'] })
    const picked = { ...entries, lines: { ...entries.lines, [line.id]: { ...entries.lines[line.id]!, styleId: 's-1' } } }
    expect(confirmHeldOf(asks, picked, facts)).toBeNull()
    expect(confirmBodyOf(asks, picked, facts, false).body).toEqual({ as: 'ORDER', map: [{ lineId: line.id, into: [{ styleId: 's-1' }] }] })
  })
  it('a whole line of the list goes as it is and is never asked again; its files, its own address and its note are said', () => {
    const asks = linesAskedOf(rows, others(true))
    const listed = asks.find((ask) => ask.id !== line.id)!
    expect(listed).toMatchObject({ ready: true, mayChange: false })
    const said = confirmLinesSaidOf({ ...record, request: { ...record.request, customLines: [{ ...line, note: 'Logo on the back', shipTo: { name: 'Box 12', line1: 'Via Roma 1', postalCode: '20100', city: 'Milano', country: 'IT' } }] } }, asks, false, t, 'en').find((entry) => entry.ask.id === line.id)!
    expect(said).toMatchObject({ name: 'Row 2', goesTo: 'Box 12', note: 'Logo on the back', priceNow: null })
  })
  it('the window draws them with the ONE part, waits for what the server says of them, and reads it again with the order', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('<ConfirmLines')
    expect(view).toContain("(lines.ready ? null : f('cr.reading')) ??")
    expect(read('./use-confirm-order.ts')).toContain('}, [api, open, requestId, version, mayMake])')
  })
})

describe('owb-of5 step 4: the open details are yellow lines (only what is not a stop today)', () => {
  it('a still-open item the order does not need (an option, the date) is a yellow line; a stop (pieces) is not', () => {
    const line = describedLine({ seq: 2, description: 'Jackets', colourText: null, quantity: 5, pieces: 5 })
    const record = kindsRecord({
      seesPrices: false,
      custom: [line],
      request: {
        stillOpen: {
          openCount: 3,
          confirmHeld: true,
          items: [
            { kind: 'CHOICE', lineId: line.id, seq: 2, topic: 'Leather', state: 'NOT_DECIDED', confirmNeeds: false },
            { kind: 'PIECES', lineId: line.id, seq: 2, topic: null, state: 'NOT_DECIDED', confirmNeeds: true },
            { kind: 'DATE', lineId: null, seq: null, topic: null, state: 'NOT_DECIDED', confirmNeeds: false },
          ],
        },
      },
    })
    const open = openDetailsOf(record.request.stillOpen, productRowsOf(record.request), t)
    expect(open.map((entry) => entry.id)).toEqual([`row-${line.id}`, 'date'])
    expect(open[0]!.what).toBe('Leather')
    expect(openDetailsOf(undefined, [], t)).toEqual([])
  })
})

describe('owb-of5 step 4: ONE window in so/draft/ — the draft page, the band, the sheet and Incoming', () => {
  it('the draft page draws it through the hook; the band and the host card open it; other pages mount ConfirmOrderWindow', () => {
    expect(read('./view/OfficeDraftView.tsx')).toContain('<ConfirmOrderWindowView model={{ record, confirm: model.confirm')
    expect(read('./view/OfficeDraftView.tsx')).not.toContain('function ConfirmWindow(')
    expect(read('./OfficeDraftPage.tsx')).toContain('const confirmOrder = useConfirmOrder({')
    const container = read('./ConfirmOrderWindow.tsx')
    expect(container).toContain('export function ConfirmOrderWindow(props: ConfirmOrderWindowProps)')
    expect(container).toContain('<ConfirmOrderWindowView')
    expect(container).toContain('confirmDraft(api, requestId,')
  })
  it('every window word in English and Italian', () => {
    const keys = ['cf.windowTitle', 'cf.promised', 'cf.promiseHint', 'cf.wanted', 'cf.wantedNone', 'cf.openTitle_one', 'cf.openTitle_other', 'cf.openWhy', 'cf.failed', 'cf.readFailed']
    for (const locale of LOCALES) for (const key of keys) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
  it('today and its fixtures', () => {
    expect(TODAY).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('owb-of6 (lead S2, shared-asks 09:04): `&confirm=1` opens THE Confirm window on arrival', () => {
  it('once, for one who may confirm, on a Draft or Sent order; then the term leaves the address', () => {
    const page = read('./OfficeDraftPage.tsx')
    expect(page).toContain("const confirmAsked = search?.get('confirm') === '1'")
    expect(page).toContain("if (record.request.status !== 'DRAFT' && record.request.status !== 'SENT') return")
    expect(page).toContain('if (mayConfirm) confirmOrder.actions.onOpen?.()')
    expect(page).toContain("next.delete('confirm')")
  })
})

describe('Session 2 PR 4 (list point 11): a refusal of the Confirm says what was not accepted', () => {
  it('at its line; over the lines how many points there are, and what is about the whole order', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    expect(view).toContain("title={why.length > 0 ? f('cr.notYet', { count: why.length }) : f(confirm.failed)}")
    expect(view).toContain('.filter((entry) => entry.lineId === null)')
    expect(read('./use-confirm-order.ts')).toContain('openLines(asked.filter((ask) => ask.mayChange && why.some((entry) => entry.lineId === ask.id)).map((ask) => ask.id))')
  })
})
