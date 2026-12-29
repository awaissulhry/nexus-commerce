import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../../../lib/i18n/messages'
import { productRowsOf } from '../../../../lib/order-draft/model'
import { DRAFT_NS } from '../../../../lib/order-draft/words'
import { describedLine, kindsRecord, TODAY } from '../../../../portal/customer/neworder/design-data'
import { ORDER_FLOW_NS } from '../record/flow-words'
import { anywayReasonOf } from '../confirm-row/anyway-reason'
import { kindOptionsOf, linesStartOf } from '../confirm-row/model'
import type { OtherRows } from './api'
import { confirmBodyOf, confirmHeldOf, confirmLinesSaidOf, linesAskedOf, madeNotesOf, openDetailsOf, promiseHintOf, promiseProblemOf, promiseSaidOf, promiseStartOf } from './confirm-model'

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
  it('the field says what it holds: our usual day, the day the customer asked for, or nothing yet; another typed day says nothing', () => {
    const usual = { day: '2027-01-11', days: 20, orders: 5, of: 'CUSTOMER' as const }
    expect(promiseHintOf('2027-01-11', '2026-12-22', usual)).toBe('cf.usual')
    expect(promiseHintOf('2026-12-22', '2026-12-22', usual)).toBe('cf.promiseAsked')
    expect(promiseHintOf('', '2026-11-01', null)).toBe('cf.promisePick')
    expect(promiseHintOf('2026-12-24', '2026-12-22', usual)).toBeNull()
    for (const locale of LOCALES) for (const key of ['cf.promiseAsked', 'cf.promisePick', 'cf.usual', 'cf.usualCustomer']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
  it('the send carries the promised day and waits while it is refused (the hook), and the window shows the field', () => {
    const hook = read('./use-confirm-order.ts')
    // Pins moved (owr-s2-ov2a, BLOCKS A14): "No date yet" sends no day, and lifts the empty day's stop (a past day still stops).
    expect(hook).toContain('promiseDate: now.noDate ? null : now.promise.trim()')
    expect(hook).toContain('if (promiseProblemOf(now.promise, today, now.noDate) || confirmHeldOf(asked, typed, known)) return')
    // Pin moved (PR-3, B8): the field says the problem once the person touched it (promiseSaidOf).
    expect(read('./view/ConfirmQuestions.tsx')).toContain("<Field label={f('cf.promised')} error={problem ?? undefined}")
    expect(read('./view/ConfirmOrderWindowView.tsx')).toContain('problem={promiseSaid ? f(promiseSaid) : null}')
  })
})

describe('PR-3 (B8): the window opens without a red date; a press or a typed day says it', () => {
  // The window as it opens on a draft whose wanted day is missing or past: the field empty, nothing touched yet (the hook's onOpen).
  const opened = { promise: promiseStartOf(null, '2026-11-28'), noDate: false }
  it('opened: no problem said at the field or on the act (the act may be pressed)', () => {
    expect(promiseProblemOf(opened.promise, '2026-11-28')).toBe('cf.promiseEmpty') // the problem is there…
    expect(promiseSaidOf(opened, '2026-11-28')).toBeNull() // …and not said yet
  })
  it('pressed (or a day typed): the problem is said; a good day or "No date yet" says none', () => {
    expect(promiseSaidOf({ ...opened, touched: true }, '2026-11-28')).toBe('cf.promiseEmpty')
    expect(promiseSaidOf({ promise: '2026-11-27', noDate: false, touched: true }, '2026-11-28')).toBe('cf.promisePast')
    expect(promiseSaidOf({ promise: '2026-12-01', noDate: false, touched: true }, '2026-11-28')).toBeNull()
    expect(promiseSaidOf({ ...opened, noDate: true, touched: true }, '2026-11-28')).toBeNull()
  })
  it('the hook: opening touches nothing; a press and a typed day touch the field; the send still waits while the day is refused', () => {
    const hook = read('./use-confirm-order.ts')
    expect(hook).toContain("const promise = promiseStartOf(current.request.requestedDate, today)")
    expect(hook).toContain("setState({ as, promise, noDate: as === 'QUOTE' && promise === '', busy: false, failed: null, look: null, reading: true, sizes: [], answers: NO_ANSWERS, addresses: [] })")
    const press = hook.indexOf('if (!now.touched) setState((then) => (then ? { ...then, touched: true } : then))')
    expect(press).toBeGreaterThan(0)
    expect(press).toBeLessThan(hook.indexOf('if (promiseProblemOf(now.promise, today, now.noDate) || confirmHeldOf(asked, typed, known)) return'))
    expect(hook).toContain('onPromise: (value) => setState((now) => (now ? { ...now, promise: value, touched: true } : now)),')
  })
  it('the view: the field, its aria-invalid and the act’s held words all read the said problem', () => {
    const view = read('./view/ConfirmOrderWindowView.tsx')
    expect(view).toContain('const promiseSaid = promiseSaidOf(confirm, model.today)')
    expect(read('./view/ConfirmQuestions.tsx')).toContain('aria-invalid={problem ? true : undefined}')
    expect(view).toContain('(promiseSaid ? f(promiseSaid) : null) ??')
    expect(view).not.toMatch(/\bpromise \? f\(promise\)/)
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
    expect(confirmHeldOf(asks, entries, facts)).toEqual({ seq: 2, needs: ['product'], count: 1 })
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
    // How it is sized is no question of a row that names its sizes; without any it is.
    const rows = productRowsOf(record.request)
    const sizing = (sizes: readonly { size: string; quantity: number }[]) => openDetailsOf({ ...record.request.stillOpen!, items: [{ kind: 'SIZING', lineId: line.id, seq: 2, topic: null, state: 'NOT_DECIDED', confirmNeeds: false }] }, rows.map((row) => (row.id === line.id ? { ...row, pieces: sizes.length > 0 ? { mode: 'SIZES' as const, total: 1, sizes } : { mode: 'NONE' as const } } : row)), t)
    expect([sizing([]).length, sizing([{ size: 'made to measure', quantity: 1 }]).length]).toEqual([1, 0])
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

describe('Session 2 PR 4: what the order made says beside it', () => {
  const said = { it: 'Riga 1: la taglia “54 long” si fa come taglia 54.', en: 'Line 1: the size “54 long” is made as size 54.' }
  it('the server’s words in the reader’s language, each once, and what a quote left out', () => {
    const made = { warnings: [said, said], dropped: [{ seq: 2, size: '58' }, { seq: 3, size: null }] }
    for (const locale of LOCALES) {
      const f = createTranslator(locale, CATALOGUE[locale][ORDER_FLOW_NS] ?? {})
      const notes = madeNotesOf(made, locale, f)
      expect(notes).toHaveLength(3)
      expect(notes[0]).toBe(said[locale])
      expect(notes.join(' ')).not.toMatch(/cf\.|[{}]/)
      expect(notes[1]).toContain('58')
      expect(madeNotesOf({ warnings: [], dropped: [] }, locale, f)).toEqual([])
    }
  })
  it('the draft page says it where it says the number; another page’s window stays for it before it goes', () => {
    expect(read('./view/OfficeDraftView.tsx')).toContain('<MadeNotes made={model.done} />')
    expect(read('./ConfirmOrderWindow.tsx')).toContain('onDone: (made) => (made.warnings.length + made.dropped.length > 0 ? setMade(made) : finish(made)),')
  })
  it('a made-to-measure row as an order, and a size kept on its line, bring their reason; with another warning the person writes one', () => {
    const f = createTranslator('en', CATALOGUE.en[ORDER_FLOW_NS] ?? {})
    expect(anywayReasonOf([{ code: 'MTM_AS_ORDER' }], f)).toBe('Made to measure, confirmed as an order.')
    expect(anywayReasonOf([{ code: 'MTM_AS_ORDER' }, { code: 'SIZES_NOT_TOTAL' }], f)).toBe('')
    expect(anywayReasonOf([{ code: 'SIZE_ON_LINE_ONLY' }], f)).toBe('The size asked, on this line only.')
    expect(anywayReasonOf([{ code: 'SIZE_ON_LINE_ONLY' }, { code: 'MTM_AS_ORDER' }], f)).toBe('')
    expect(anywayReasonOf([], f)).toBe('')
    expect(CATALOGUE.it[ORDER_FLOW_NS]?.['cf.mtmReason']).toBe('Su misura, confermato come ordine.')
    // The Confirm window has no second window any more: a stop is answered where it stands.
    expect(read('./view/ConfirmOrderWindowView.tsx')).not.toContain('DoItAnywayWindow')
  })
})
