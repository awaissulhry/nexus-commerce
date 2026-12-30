import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { LOCALES } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { AheadOrder, OpenItem } from '../_shared/api'
import { takesAhead } from '../_shared/model'
import { OPEN_ITEMS, TODAY } from '../_demo/fixtures'
import { designScreen as cameInScreen } from './came-in/demo/fixtures'
import { asDeposit, splitOf, depositGoes, bookOf, cameInHeld, hardLocked, inOrder, placedOf, placesOf, sameMoney, bankKept, whichOf, softLocked, takeBackProblem, withoutPlace, wordsOf, type CameInDraft } from './came-in/model'
import { designScreen as payScreen, ROWS } from './to-pay/demo/fixtures'
import { creditsAsk, actOf, asksOldList, bankWords, keepsOf, keptAsks, creditsWaiting, goesOut, nothingThisWeek, partsOf, payable, refusedKey, refusedOf, sumsOf } from './to-pay/model'
import { sums } from '../../../lib/testing/sums'

/** Finance › Money: money that came in, a payment taken back, what we must pay. Every name, number and amount is made up. */

const WHO = { id: 'c1', name: 'Demo', companyId: 'k1' }
const draft = (over: Partial<CameInDraft> = {}): CameInDraft => ({ customer: WHO, amount: '1.000,00', day: TODAY, way: 'BANK_TRANSFER', words: '', typed: null, ...over })
const drawn = (screen: typeof cameInScreen | typeof payScreen, id: string, locale: (typeof LOCALES)[number] = 'en'): string => {
  const item = (screen.cases as readonly { id: string; model: unknown }[]).find((entry) => entry.id === id)!
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(screen.view as unknown as ComponentType<{ model: unknown }>, { model: item.model })))
}
const problem = (path: string) => new ApiError('conflict', 409, 'conflict', '', null, [{ path, message: '' }])

describe('"Money came in"', () => {
  it('the app places it, the one due first; the paper it was opened from goes before all', () => {
    const plan = placedOf(draft(), OPEN_ITEMS, null)
    expect(Object.keys(plan)[0]).toBe(OPEN_ITEMS[0]!.id)
    expect(Object.values(plan).reduce((sum, amount) => sum + amount, 0)).toBe(100_000)
    const last = OPEN_ITEMS[OPEN_ITEMS.length - 1]!
    expect(inOrder(OPEN_ITEMS, draft(), last.id).order[0]).toBe(last)
    expect(placesOf(OPEN_ITEMS, placedOf(draft({ amount: '1,00' }), OPEN_ITEMS, last.id), draft({ amount: '1,00' }), last.id)).toEqual([{ item: last, amount: 100, left: last.openAmount! - 100 }])
  })
  it('what the customer wrote with its "I paid" is the start of the bank’s words, only when the server would take it', () => {
    expect(wordsOf(' Bonifico 4711 ')).toBe('Bonifico 4711')
    for (const words of [null, undefined, '', '  ', sums('pagato ieri € 200!')]) expect(wordsOf(words)).toBe('')
  })
  it('a paper that asks exactly this amount gets it, whatever is due first; two of the same amount: it asks which, unless the bank’s words say it', () => {
    const paper = (id: string, open: number, dueDate: string, over: Partial<(typeof OPEN_ITEMS)[number]> = {}) => ({ ...OPEN_ITEMS[1]!, id, openAmount: open, dueDate, orderNumber: `SO-2026-${id}`, ...over })
    const papers = [paper('0103', 56_250, '2026-10-20'), paper('0106', 27_000, '2026-10-29'), paper('0107', 90_000, '2026-10-25')]
    expect(placedOf(draft({ amount: '270,00' }), papers, null)).toEqual({ '0106': 27_000 })
    // Nothing asks exactly this: those the bank's words name, then the one due first.
    expect(placedOf(draft({ amount: '300,00', words: 'acconto so-2026-0107' }), papers, null)).toEqual({ '0107': 30_000 })
    expect(placedOf(draft({ amount: '600,00' }), papers, null)).toEqual({ '0103': 56_250, '0107': 3_750 })
    const twins = [...papers, paper('0108', 27_000, '2026-10-21')]
    const same = draft({ amount: '270,00' })
    expect(whichOf(same, twins, null).map((item) => item.id)).toEqual(['0108', '0106'])
    expect(placedOf(same, twins, null)).toEqual({})
    expect(cameInHeld(same, twins, TODAY, null)).toBe('in.need.which')
    expect(placedOf({ ...same, paper: '0106' }, twins, null)).toEqual({ '0106': 27_000 })
    expect(cameInHeld({ ...same, paper: '0106' }, twins, TODAY, null)).toBeNull()
    expect(placedOf(draft({ amount: '270,00', words: 'SO 2026 0108' }), twins, null)).toEqual({ '0108': 27_000 })
    expect(placedOf(same, twins, '0103')).toEqual({ '0103': 27_000 })
  })
  it('the bank kept a little: that paper gets the money, and one tick closes it; more than the limit, or a deposit: no tick', () => {
    const paper = (id: string, open: number, over: Partial<(typeof OPEN_ITEMS)[number]> = {}) => ({ ...OPEN_ITEMS[0]!, id, openAmount: open, number: `FT-${id}`, ...over })
    const papers = [paper('older', 90_000, { dueDate: '2026-10-01' }), paper('short', 100_500)]
    const plan = placedOf(draft(), papers, null, 500)
    expect(plan).toEqual({ short: 100_000 })
    const places = placesOf(papers, plan, draft(), null, 500)
    expect([bankKept(places, 500), bankKept(places, 499), bankKept(places, null)]).toEqual([500, null, null])
    expect(bankKept(placesOf([paper('d', 100_500, { target: 'DEPOSIT_REQUEST' })], { d: 100_000 }, draft(), null, 500), 500)).toBeNull()
    expect(bookOf(draft({ kept: true }), papers, {}, { within: 500 })).toMatchObject({ closeShort: true, allocations: [{ invoiceId: 'short', amount: 100_000 }] })
    expect(bookOf(draft(), papers, {}, { within: 500 })).not.toHaveProperty('closeShort')
    // Without the right, or a limit, the money goes on the one due first, as ever.
    expect(placedOf(draft(), papers, null)).toEqual({ older: 90_000, short: 10_000 })
  })
  it('what is more than all papers ask waits for a place', () => {
    const asked = OPEN_ITEMS.reduce((sum, item) => sum + (item.openAmount ?? 0), 0)
    const much = draft({ amount: ((asked + 500) / 100).toFixed(2) })
    expect(withoutPlace(much, placedOf(much, OPEN_ITEMS, null))).toBe(500)
  })
  it('says the first thing that is missing, and nothing when it may go; the bank’s words may stay empty', () => {
    expect(cameInHeld(draft({ customer: null }), null, TODAY, null)).toBe('in.need.customer')
    expect(cameInHeld(draft({ amount: '' }), OPEN_ITEMS, TODAY, null)).toBe('in.need.amount')
    expect(cameInHeld(draft({ day: '2099-01-01' }), OPEN_ITEMS, TODAY, null)).toBe('in.need.day')
    expect(cameInHeld(draft(), null, TODAY, null)).toBe('in.need.reading')
    expect(cameInHeld(draft({ typed: { [OPEN_ITEMS[0]!.id]: '99999,00' } }), OPEN_ITEMS, TODAY, null)).toBe('in.need.places')
    expect(cameInHeld(draft(), OPEN_ITEMS, TODAY, null)).toBeNull()
  })
  it('what is sent: cash carries no words of the bank; the customer’s "I paid" and a closed month only when they are there', () => {
    const cash = bookOf(draft({ way: 'CASH', words: 'left over' }), OPEN_ITEMS, {}, {})
    expect(cash).toMatchObject({ method: 'CASH', amount: 100_000, receivedOn: TODAY, companyId: 'k1', partyId: 'c1' })
    for (const key of ['externalRef', 'notTheSame', 'periodLockOverride', 'noticeId']) expect(cash).not.toHaveProperty(key)
    expect(bookOf(draft({ words: ' TRN 1 ' }), OPEN_ITEMS, { noticeId: 'n1' }, { notTheSame: true, lockReason: ' late statement ' })).toMatchObject({ externalRef: 'TRN 1', noticeId: 'n1', notTheSame: true, periodLockOverride: { reason: 'late statement' } })
  })
  it('the server’s questions and its no are told apart', () => {
    expect(sameMoney(problem('body/externalRef/SAME_MONEY'))).toBe(true)
    expect(softLocked(problem('period/SOFT_LOCKED'))).toBe(true)
    expect(hardLocked(problem('period/HARD_LOCKED'))).toBe(true)
    expect(takeBackProblem(problem('refusal/BANK_LINE'))).toBe('back.no.BANK_LINE')
    expect(takeBackProblem(problem('refusal/DEPOSIT_INVOICE_ISSUED'))).toBe('back.no.DEPOSIT_INVOICE_ISSUED')
    expect(takeBackProblem(problem('version'))).toBeNull()
  })
})

describe('money paid ahead for an order that asked for no deposit', () => {
  const customer = { id: 'p1', name: 'Demo', companyId: 'c1' }
  const draft = (over: Partial<CameInDraft> = {}): CameInDraft => ({ customer, amount: '300,00', day: '2026-11-10', way: 'BANK_TRANSFER', words: '', typed: null, ...over })
  const order = (id: string, number: string, reference: string | null, upTo: number): AheadOrder => ({ id, number, reference, currency: 'EUR', upTo, ownInvoice: 'BY_ITSELF' })
  const orders = [order('o1', 'SO-2026-0112', 'PO-4711', 90_000), order('o2', 'SO-2026-0118', null, 20_000)]
  const paper = { ...OPEN_ITEMS[0]!, id: 'old', number: 'FT-2026-00009', orderNumber: null, code: null, orderId: null, openAmount: 50_000 }
  const split = (over: Partial<CameInDraft>, items: OpenItem[] = [paper]) => {
    const { papers, ahead } = splitOf(draft(over), items, orders, null)
    return [ahead && [ahead.order.id, ahead.amount], placedOf(papers, items, null)]
  }

  it('the words of the bank name it: the order takes the money before an old invoice, which nobody named', () => {
    expect(split({ words: 'Acconto ordine SO 2026 0112' })).toEqual([['o1', 30_000], {}])
    expect(split({ words: 'Deposit PO-4711' })).toEqual([['o1', 30_000], {}])
    // More than the order asks: the rest goes on the papers as always.
    expect(split({ words: 'SO-2026-0118' })).toEqual([['o2', 20_000], { old: 10_000 }])
    // An invoice is named too, two orders are named, or it is cash: nobody guesses.
    expect(split({ words: 'SO-2026-0112 FT-2026-00009' })).toEqual([null, { old: 30_000 }])
    expect(split({ words: 'SO-2026-0112 SO-2026-0118' })).toEqual([null, { old: 30_000 }])
    expect(split({ words: 'SO-2026-0112', way: 'CASH' })).toEqual([null, { old: 30_000 }])
    // A person says that it is not for this order.
    expect(split({ words: 'SO-2026-0112', order: null })).toEqual([null, { old: 30_000 }])
  })

  it('found by its number: its own paper comes first, and without one the order itself; picked afterwards, it takes what has no place', () => {
    expect(split({ order: { id: 'o1', first: true } })).toEqual([['o1', 30_000], {}])
    const own = { ...paper, id: 'own', orderId: 'o9', dueDate: '2099-01-01' }
    expect(split({ order: { id: 'o9', first: true } }, [paper, own])).toEqual([null, { own: 30_000 }])
    expect(split({ amount: '600,00', order: { id: 'o1', first: false } })).toEqual([['o1', 10_000], { old: 50_000 }])
    // Another amount than it can take is never put there.
    expect(split({ amount: '1500,00', order: { id: 'o1', first: false } })).toEqual([null, { old: 50_000 }])
    expect(takesAhead(orders, 30_000).map((entry) => entry.id)).toEqual(['o1'])
  })

  it('goes out in the same press, with what is placed on the papers', () => {
    expect(bookOf(draft({ amount: '600,00', order: { id: 'o1', first: false } }), [paper], {}, { orders })).toMatchObject({ amount: 60_000, allocations: [{ amount: 50_000 }], forOrder: { orderId: 'o1', amount: 10_000 } })
    expect(bookOf(draft({ words: 'SO-2026-0112' }), [], {}, { orders })).toMatchObject({ amount: 30_000, currency: 'EUR', allocations: [], forOrder: { orderId: 'o1', amount: 30_000 } })
    expect(bookOf(draft(), [paper], {}, { orders })).not.toHaveProperty('forOrder')
    expect(cameInHeld(draft({ words: 'SO-2026-0112' }), [], '2026-11-12', null, 0, orders)).toBeNull()
    expect(depositGoes([asDeposit({ order: orders[0]!, amount: 1 })], '2026-11-10')).toEqual({ key: 'deposit', number: '' })
  })
})

describe('"We must pay"', () => {
  it('this week, look at it first, later; only what has its yes is ticked', () => {
    expect(partsOf(ROWS).map((part) => [part.id, part.rows.length])).toEqual([['WEEK', 2], ['LOOK', 3], ['LATER', 1]])
    expect(ROWS.filter(payable).map((row) => row.number)).toEqual(['2231', '88-120', '2240'])
    // An approved list of the week pays what stands in it: not ticked here a second time.
    expect(payable({ state: 'RIGHT', inList: { id: 'x', weekStart: '2026-10-26', approved: true } })).toBe(false)
    // A credit note with its yes comes off what goes to the bank; the person may pay the invoice whole.
    expect([goesOut(ROWS[0]!), goesOut(ROWS[0]!, true)]).toEqual([36_000, 41_000])
    expect(creditsWaiting(ROWS)).toBe(false)
    expect(creditsWaiting([{ creditNotes: [{ id: 'c', number: 'NC-1', hasYes: false }] }])).toBe(true)
    expect(nothingThisWeek({ rows: ROWS })).toBe(false)
    expect(nothingThisWeek({ rows: ROWS.slice(5) })).toBe(true)
  })
  it('a claim of broken goods is kept back from one of the ticked rows, once, and only while something is left to pay', () => {
    const claim = (over: Partial<(typeof ROWS)[number]['claims'][number]> = {}) => ({ id: 'c', number: 'CLM-1', status: 'ACCEPTED' as const, net: 5_000, gross: 6_100, keep: true, creditHere: null, ...over })
    const row = (id: string, over: object = {}) => ({ id, amount: 41_000, transfer: 41_000, claims: [claim()], ...over })
    const keeps = (rows: ReturnType<typeof row>[], whole = false) => [...keepsOf(rows, whole)].map(([id, claims]) => [id, claims.map((entry) => entry.id)])
    expect(keeps([row('a'), row('b')])).toEqual([['a', ['c']]])
    expect(keeps([row('a'), row('b', { claims: [claim(), claim({ id: 'd' })] })])).toEqual([['a', ['c']], ['b', ['d']]])
    // The first is too small for it: then the next one has it.
    expect(keeps([row('a', { transfer: 6_100 }), row('b')])).toEqual([['b', ['c']]])
    expect(keeps([row('a', { transfer: 6_100 })], true)).toEqual([['a', ['c']]])
    // Their yes is missing, a credit note is here that names no claim, two VAT rates, or a reader without costs: nothing is offered.
    for (const claims of [[claim({ status: 'SENT', keep: false })], [claim({ keep: false, creditHere: { id: 'n', number: 'NC-1' } })], [claim({ gross: null })], [claim({ gross: undefined })]]) expect(keeps([row('a', { claims })])).toEqual([])
    expect(keeps([row('a', { transfer: undefined })])).toEqual([])
    expect([goesOut(row('a')), goesOut(row('a'), false, [claim()]), goesOut(row('a', { transfer: 36_000 }), false, [claim()])]).toEqual([41_000, 34_900, 29_900])
    expect((['WAITS', 'CREDIT_WAITS', 'NO_CREDIT', 'REST', 'MORE'] as const).filter((state) => !keptAsks({ state }))).toEqual(['WAITS'])
  })
  it('one act for each row; the one who typed it in never says yes', () => {
    const acts = (approve: boolean) => ROWS.map((row) => actOf(row, { approve }))
    expect(acts(true)).toEqual([null, null, 'LOOK', 'SAY_YES', 'LOOK', null])
    expect(acts(false)).toEqual([null, null, 'LOOK', 'LOOK', 'LOOK', null])
  })
  it('sums stand per currency and are not told to a person without the cost right', () => {
    expect(sumsOf(ROWS.slice(0, 2))).toEqual([{ currency: 'EUR', amount: 64_000 }])
    expect(sumsOf([{ currency: 'EUR', amount: 1 }, { currency: 'EUR' }])).toBeNull()
    expect(sumsOf([{ currency: 'USD', amount: 5 }, { currency: 'EUR', amount: 9 }])!.map((sum) => sum.currency)).toEqual(['EUR', 'USD'])
  })
  it('the bank data: whom, the account (covered when the reader may not see it whole), how much, what to write', () => {
    const say = { to: 'To', account: 'Account', amount: 'Amount', words: 'Words', unknown: 'none', money: (amount: number) => String(amount) }
    const words = bankWords(ROWS.slice(0, 2), new Map([[ROWS[0]!.account!.id, 'IT00 X000']]), say)
    expect(words).toBe('To: Demo Leather S.p.A.\nAccount: IT00 X000\nAmount: 41000\nWords: 2231\n\nTo: Demo Express S.r.l.\nAccount: none\nAmount: 23000\nWords: 88-120')
    expect(bankWords(ROWS.slice(0, 1), new Map(), say)).toContain('Account: IT** **** **** 0001')
  })
  it('what did not go is named with its reason in this app’s words', () => {
    const answer = { results: [{ id: ROWS[0]!.id, paid: true, status: 'PAID', version: 3, refusals: [] }, { id: ROWS[1]!.id, paid: false, status: null, version: null, refusals: [{ code: 'NOT_APPROVED', message: 'x' }] }] }
    expect(refusedOf(answer, ROWS)).toEqual([{ number: '88-120', supplier: 'Demo Express S.r.l.', code: 'NOT_APPROVED' }])
    expect([refusedKey('NOT_APPROVED'), refusedKey('SOMETHING')]).toEqual(['pay.no.NOT_APPROVED', 'pay.no.OTHER'])
  })
  it('the old addresses of the list of all supplier invoices still open it', () => {
    const at = (query: string) => asksOldList(new URLSearchParams(query))
    for (const query of ['show=all', 'f=status:PAID', 'tile=TO_APPROVE', 'q=12', 'new=1', 'proposal=new', 'sdi=all', 'self=x']) expect(at(query), query).toBe(true)
    for (const query of ['', 'pick=1']) expect(at(query), query).toBe(false)
  })
})

describe('the pages', () => {
  const screens = [['came in', cameInScreen], ['to pay', payScreen]] as const
  it('draw every state in both languages with no key, no raw time and no permission name', () => {
    for (const [name, screen] of screens)
      for (const { id } of screen.cases)
        for (const locale of LOCALES) {
          const html = drawn(screen, id, locale)
          const at = `${name} ${id} (${locale})`
          expect(html.length, at).toBeGreaterThan(500)
          expect(html.match(/\b(?:act|add|back|bar|copy|in|list|look|part|pay|paid|row|state|tab|tick|way|yes)\.(?!com|pdf|jpg)[a-zA-Z]\w+(?:\.\w+)*\b/)?.[0] ?? null, at).toBeNull()
          expect(html, at).not.toMatch(/>\d{4}-\d\d-\d\dT|\{\w+\}/)
          expect(html, at).not.toMatch(/\b(?:payables|payments|purchasing|money)\.(?:view|manage|pay|record|void|cost|price)\b/)
        }
  })
  it('two picked: how much, the bank data and one press for both', () => {
    const html = drawn(payScreen, 'picked')
    for (const words of [sums('2 picked · € 640.00'), 'Copy the bank data', 'I paid these 2']) expect(html).toContain(words)
    expect(drawn(payScreen, 'list')).not.toContain('Copy the bank data')
  })
  it('without the cost right no amount stands on the list, and nothing is ticked without the right to pay', () => {
    const html = drawn(payScreen, 'no-price')
    expect(html.slice(html.indexOf('fw-mtp-list'))).not.toMatch(/€ ?\d/)
    expect(html.slice(html.indexOf('fw-mtp-list'))).not.toContain('type="checkbox"')
  })
  it('the way back is the server’s own; no window writes a payment twice under another key', () => {
    const source = readFileSync(new URL('./came-in/use-came-in.tsx', import.meta.url), 'utf8')
    expect(source).toContain('takePaymentBack(api, payment.id')
    expect(source).toMatch(/recordPayment\(api, bookOf\([^\n]+key\.current\)/)
  })
})

describe('the money of a deposit: where it goes is said before the press', () => {
  const asked = { target: 'DEPOSIT_REQUEST', fiscalDocument: 'TD02' }
  it('its own invoice, or the invoice of its goods when they left or are invoiced already', () => {
    expect(depositGoes([{ target: 'INVOICE' }], '2026-12-22')).toBeNull()
    expect(depositGoes([{ ...asked, fiscalDocument: 'NONE' }], '2026-12-22')).toBeNull()
    expect(depositGoes([asked], '2026-12-22')).toEqual({ key: 'deposit', number: '' })
    expect(depositGoes([{ ...asked, ownInvoice: 'VAT_FIRST' }], '2026-12-22')).toMatchObject({ key: 'depositVat' })
    expect(depositGoes([{ ...asked, ownInvoice: 'NOT_NEEDED' }], '2026-12-22')).toMatchObject({ key: 'depositNone' })
    // The bank's day before the goods left: paid in advance, though they are gone.
    expect(depositGoes([{ ...asked, goodsLeftOn: '2026-12-22' }], '2026-12-21')).toMatchObject({ key: 'deposit' })
    expect(depositGoes([{ ...asked, goodsLeftOn: '2026-12-22' }], '2026-12-22')).toMatchObject({ key: 'depositLeft' })
    expect(depositGoes([{ ...asked, goodsLeftOn: '2026-12-21', goodsInvoice: 'FT-7' }], '2026-12-20')).toEqual({ key: 'depositOnto', number: 'FT-7' })
  })
})

describe('credit notes of what we must pay: asked before the bank’s data is copied', () => {
  const note = (amount: number, hasYes: boolean) => ({ id: 'n', number: 'NC-1', amount, hasYes })
  it('one without its yes, or more than the invoice: say yes, or pay it whole', () => {
    expect(creditsAsk({ amount: 10_000, creditNotes: [] })).toBeNull()
    expect(creditsAsk({ amount: 10_000, creditNotes: [note(2_000, true)] })).toBeNull()
    expect(creditsAsk({ amount: 10_000, creditNotes: [note(2_000, false)] })).toBe('CREDIT_NOTE_WAITS')
    expect(creditsAsk({ amount: 10_000, creditNotes: [note(9_000, true), note(2_000, true)] })).toBe('CREDITS_OVER')
    // Without the right to see the sums only the missing yes can be known.
    expect(creditsAsk({ creditNotes: [{ id: 'n', number: 'NC-1', hasYes: true }] })).toBeNull()
  })

  it('an invoice from a file that the tax office contradicts says so on its row, and which one counts', () => {
    const it = drawn(payScreen, 'tax-office', 'it')
    expect(it).toContain('Non pagarla: questa viene da un file, e l’Agenzia delle Entrate dice un’altra somma, 48,80')
    expect(it).toContain('dice un altro conto bancario')
    expect(it).toContain('Vale quella dell’Agenzia')
    expect(drawn(payScreen, 'tax-office')).toContain('The one of the tax office counts')
    expect(drawn(payScreen, 'list', 'it')).not.toContain('Non pagarla')
    // It is not ticked for a payment, whatever yes it has.
    const right = ROWS.find((row) => row.state === 'RIGHT')!
    expect([payable(right), payable({ ...right, taxOffice: { why: 'OTHER_SUM', currency: 'EUR' } })]).toEqual([true, false])
    expect(refusedKey('TAX_OFFICE_OTHER')).toBe('pay.no.TAX_OFFICE_OTHER')
  })

  it('who is alone in the company reads whose yes it is, and nobody tells them to give a right to somebody', () => {
    const may = drawn(payScreen, 'alone', 'it')
    expect(may).toContain('Qui ci sei solo tu: questo sì è tuo')
    const off = drawn(payScreen, 'alone-switch', 'it')
    expect(off).toContain('Qui nessun altro può dire sì')
    for (const page of [may, off]) expect(page).not.toContain('Nessuno può ancora dire sì')
    // Somebody else is there: no card, and their names.
    expect(drawn(payScreen, 'mine', 'it')).not.toMatch(/Qui ci sei solo tu|Qui nessun altro/)
  })
})
