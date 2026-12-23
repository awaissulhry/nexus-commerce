import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { QUIET_LINE_KEYS } from '@nexus/factory-domain/threads/quiet-lines'
import { ADDS_UP_KEYS } from '@nexus/factory-domain/sales/portal-orders/money' // next round A4
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { ReaderProvider } from '../../../lib/i18n/provider'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { quietLineOf } from '../../../lib/record-thread/partner/quiet'
import { orderTabsOf } from './band'
import { orderRecord, orderWords, PREFIX } from './design-data'
import { dueStepOf, minorOf, moneySchema, noticeBodyOf, noticeProblem, stepOpen, toldOn, type PlanStep } from './money'
import { addsUpItems } from './view/MoneyTab' // next round Q1 = A
import { linesModeOf } from './order-lines'
import { pictureChoicesOf } from './picture'
import { designScreen as recordScreen } from './record/fixtures'

/**
 * owb-po6 — the order page, part 2 (plan § 5j Lines, § 5m Money, § 5n Shipments, § 5o Files, § 5zi F quiet lines; lead decisions: the
 * order page's chat is the panel, the SH- wall). Written, not run (Owner rule: checks at the end).
 */

const draw = (id: string, locale: 'en' | 'it' = 'en') => render(createElement(recordScreen.view, { model: recordScreen.cases.find((item) => item.id === id)!.model }), locale)
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('the Lines tab by the order\'s state', () => {
  it('typed lines are asks until it left the factory; then it reads', () => {
    for (const status of ['REQUESTED', 'CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'] as const) expect(linesModeOf(status), status).toBe('confirmed')
    for (const status of ['SHIPPED', 'DELIVERED', 'CANCELLED'] as const) expect(linesModeOf(status), status).toBe('shipped')
  })
  it('the bar says the one change itself, with "Put it back" and "Ask the factory"; nothing else to press (en + it)', () => {
    const text = textOf(draw('po6-lines-asked'))
    expect(text).toMatch(/1 change: .+, .+ → .+/)
    for (const words of ['Look at it', 'Put it back', 'Ask the factory']) expect(text, words).toContain(words)
    for (const words of ['Undo', 'Discard', 'Review and ask…']) expect(text, words).not.toContain(words)
    const portal = createElement(ReaderProvider, { reader: 'outside' }, createElement(recordScreen.view, { model: recordScreen.cases.find((item) => item.id === 'po6-lines-asked')!.model }))
    expect(textOf(render(portal, 'it'))).toContain('Chiedete alla fabbrica')
  })
})

describe('owb-po6.2 — Money: the plan, "I paid: tell the factory…" (a notice: nothing owed changes)', () => {
  const step = (over: Partial<PlanStep>): PlanStep => ({ id: 's', kind: 'DEPOSIT', percent: 30, amount: 32400, due: '2026-12-01', state: 'DUE', paid: 0, noticeOpen: false, ...over })

  it('no Money tab for a person without the price grain (the customer\'s Designer)', () => {
    expect(orderTabsOf({ words: orderWords('en'), record: orderRecord(), prefix: PREFIX, toConfirm: false, files: 0, money: false }).map((tab) => tab.id)).not.toContain('money')
  })

  it('ONE due step carries the button: late first, then due, then part paid; what is open never goes below 0', () => {
    expect(dueStepOf([step({ id: 'a', state: 'PAID' }), step({ id: 'b', state: 'DUE' }), step({ id: 'c', state: 'LATE' })])?.id).toBe('c')
    expect(dueStepOf([step({ id: 'a', state: 'PART_PAID' }), step({ id: 'b', state: 'DUE' })])?.id).toBe('b')
    expect(dueStepOf([step({ state: 'PAID' }), step({ state: 'LATER' })])).toBeNull()
    expect(stepOpen(step({ amount: 100, paid: 150 }))).toBe(0)
  })

  it('the window: an amount in the reader\'s writing, a day not in the future, never more than is open; the body names nothing empty', () => {
    expect([minorOf('1.234,50'), minorOf('1234.5'), minorOf('€ 80'), minorOf('1,234'), minorOf('abc')]).toEqual([123450, 123450, 8000, 123400, null])
    const draft = { amount: '324', paidOn: '2026-11-27', method: '', note: '' }
    expect(noticeProblem(draft, step({}), '2026-11-28')).toBeNull()
    expect(noticeProblem({ ...draft, amount: '0' }, step({}), '2026-11-28')).toBe('money.problem.amount')
    expect(noticeProblem({ ...draft, amount: '400' }, step({}), '2026-11-28')).toBe('money.problem.tooMuch')
    expect(noticeProblem({ ...draft, paidOn: '2026-11-29' }, step({}), '2026-11-28')).toBe('money.problem.day')
    expect(noticeBodyOf({ ...draft, method: ' Bank transfer ' }, 's')).toEqual({ stepId: 's', amount: 32400, paidOn: '2026-11-27', method: 'Bank transfer' })
  })

  it('the view changes nothing owed: the one money write is the notice; the step then says when the factory was told', () => {
    const page = read('./OrderPage.tsx')
    expect(page).toContain('sendPaymentNotice(api, id, body, keyFor(body))')
    expect(read('./money.ts')).toContain('/payment-notices')
    expect(toldOn({ notices: [{ id: 'n', stepId: 's', amount: 1, paidOn: '2026-11-20', state: 'OPEN' }, { id: 'm', stepId: 's', amount: 1, paidOn: '2026-11-25', state: 'OPEN' }, { id: 'x', stepId: 's', amount: 1, paidOn: '2026-11-26', state: 'RECORDED' }] }, 's')).toBe('2026-11-25')
    expect(textOf(draw('po6-money'))).toContain('I paid it: tell the factory')
    const told = textOf(draw('po6-money-told'))
    expect(told).not.toContain('I paid it: tell the factory')
    expect(told).toContain('You told the factory ·') // owb-po-lm4: the design's flag on the step ("You told the factory · <day>")
  })

  // Next round 2026-12-18 (A4): "How it adds up" gets the parts of the ONE still-to-pay rule — cancelled pieces (never billed), written off,
  // paid too much — so it comes to still to pay. The page's list is the server's (factory-domain ADDS_UP_KEYS): a new key is never dropped.
  it('A4: the money read keeps the cancelled pieces, written off and paid too much rows; each has its words (en + it)', () => {
    const addsUp = [
      { key: 'LINES', amount: 170000 },
      { key: 'CHARGES', amount: 5000 },
      { key: 'VAT', amount: 37400 + 1100 },
      { key: 'NEVER_BILLED', amount: -48800 },
      // Next round (Q1 = A, the words are the number): a credited charge is its own row, never "Cancelled pieces".
      { key: 'CANCELLED_CHARGES', amount: -6100 },
      { key: 'CREDIT_NOTES', amount: 0 },
      { key: 'PAID', amount: -50000 },
      { key: 'WRITTEN_OFF', amount: 0 },
      { key: 'PAID_TOO_MUCH', amount: 0 },
    ]
    const parsed = moneySchema.parse({ currency: 'EUR', totals: { order: 213500, invoiced: 0, paid: 50000, stillToPay: 108600 }, addsUp, plan: [], invoices: [], notices: [], may: { notify: true } })
    expect(parsed.addsUp.map((row) => row.key)).toEqual(ADDS_UP_KEYS)
    expect(parsed.addsUp.reduce((sum, row) => sum + row.amount, 0)).toBe(parsed.totals.stillToPay)
    for (const locale of ['en', 'it'] as const) for (const key of ADDS_UP_KEYS) expect(CATALOGUE[locale]['portal-order-page']![`money.addsUpKey.${key}`], `${locale} ${key}`).toBeTruthy()
    expect(CATALOGUE.en['portal-order-page']!['money.addsUpKey.NEVER_BILLED']).toBe('Cancelled pieces')
    // Look fault row 9 (pin moved): ONE word for the charges on the page — Italian "Costi extra", as its charge lines and Lines › Totals.
    expect([CATALOGUE.en['portal-order-page']!['money.addsUpKey.CANCELLED_CHARGES'], CATALOGUE.it['portal-order-page']!['money.addsUpKey.CANCELLED_CHARGES']]).toEqual(['Cancelled charges', 'Costi extra annullati'])
    // The tab draws them (a zero part left out, paid too much with its plus). Next round Q1 = A (pin moved): + CANCELLED_CHARGES.
    const tab = read('./view/MoneyTab.tsx')
    expect(tab).toContain("['NEVER_BILLED', 'CANCELLED_CHARGES', 'CREDIT_NOTES', 'PAID', 'WRITTEN_OFF', 'PAID_TOO_MUCH']")
  })

  // Next round 2026-12-18 (Q1 = A, the words are the number): "How it adds up" names the pieces closed short and a credited charge each in its
  // own row; a part of 0 has no row; the rows still come to still to pay.
  it('next round Q1 = A: "Cancelled pieces − € 200" and "Cancelled charges − € 61" are two rows; a part of 0: no row', () => {
    // Made up: 885.25 + 50.00 + VAT 205.75 = 1141.00 − 200.00 − 61.00 = 880.00.
    const readOf = (pieces: number, charges: number) =>
      moneySchema.parse({ currency: 'EUR', totals: { order: 114100, invoiced: 0, paid: 0, stillToPay: 114100 - pieces - charges }, addsUp: [{ key: 'LINES', amount: 88525 }, { key: 'CHARGES', amount: 5000 }, { key: 'VAT', amount: 20575 }, { key: 'NEVER_BILLED', amount: -pieces }, { key: 'CANCELLED_CHARGES', amount: -charges }, { key: 'PAID', amount: 0 }], plan: [], invoices: [], notices: [], may: { notify: true } })
    for (const locale of ['en', 'it'] as const) {
      const page = createTranslator(locale, CATALOGUE[locale]['portal-order-page']!)
      const money = (minor: number) => orderWords(locale).money(minor, 'EUR')
      const rowsOf = (pieces: number, charges: number) => addsUpItems(readOf(pieces, charges), money, page).map((item) => [textOf(render(createElement('span', null, item.label), locale)), textOf(render(createElement('span', null, item.value), locale))])
      const label = (key: string) => page(`money.addsUpKey.${key}`)
      const both = rowsOf(20000, 6100)
      expect(both, locale).toContainEqual([label('NEVER_BILLED'), textOf(`− ${money(20000)}`)])
      expect(both, locale).toContainEqual([label('CANCELLED_CHARGES'), textOf(`− ${money(6100)}`)])
      expect(both.findIndex(([words]) => words === label('NEVER_BILLED')), locale).toBe(both.findIndex(([words]) => words === label('CANCELLED_CHARGES')) - 1)
      expect(rowsOf(20000, 0).map(([words]) => words), locale).not.toContain(label('CANCELLED_CHARGES'))
      expect(rowsOf(0, 6100).map(([words]) => words), locale).not.toContain(label('NEVER_BILLED'))
    }
  })

  it('the money read parses the Shape (the rest step\'s id is REST) and never a margin or a cost', () => {
    const parsed = moneySchema.parse({ currency: 'EUR', totals: { order: 1, invoiced: 0, paid: 0, stillToPay: 1 }, addsUp: [], plan: [{ id: 'REST', kind: 'REST', percent: 70, amount: 1, due: null, state: 'LATER', paid: 0, noticeOpen: false }], invoices: [], notices: [], may: { notify: true }, margin: 5, cost: 3 })
    expect(JSON.stringify(parsed)).not.toMatch(/margin|cost/)
  })
})

describe('owb-po6.3 — Shipments: the label card only at the warehouse; never an office series', () => {
  it('"At the factory’s warehouse" with Send the shipping label only on the shipment that waits there', () => {
    const html = textOf(draw('po6-warehouse'))
    expect(html).toContain('At the factory’s warehouse')
    expect(html).toContain('Send the shipping label')
    expect(textOf(draw('shipments'))).not.toContain('Send the shipping label')
  })

  it('no SH- anywhere on the tab (the customer\'s own count), and the report door with the order', () => {
    for (const id of ['shipments', 'po6-warehouse']) expect(draw(id), id).not.toMatch(/SH-\d|SEED-SH/)
    expect(read('./view/ShipmentsTab.tsx')).not.toContain('shipment.number')
    // owr-s2-fx2 (moved with owr-s2-6 P7, on purpose; P/ship.js claimModal): the report door is the order's own window — it reads the
    // pieces of THIS order — no longer a link to the Returns page (order-page-owr6 pins the window and the link gone).
    expect(read('./view/ShipmentsTab.tsx')).toContain("<Button key=\"report\" size=\"sm\" variant=\"secondary\" onClick={() => onClaim?.()}>")
    expect(read('./OrderPage.tsx')).toContain('fetchReturnable(api, id)')
    expect(read('./OrderPage.tsx')).not.toContain('/returns?start=CHOOSE')
  })
})

describe('owb-po6.4 — Files: a file becomes the picture; quiet lines; the chat is the panel', () => {
  it('"Use as the picture" offers an image or PDF the customer can open — never a size file', () => {
    const file = (id: string, contentType: string, category: string | null) => ({ id, name: id, kind: 'ATTACHMENT', category, contentType }) as never
    const choices = pictureChoicesOf({ groups: [{ files: [file('mockup', 'image/png', 'ARTWORK'), file('sizes', 'application/pdf', 'MEASUREMENTS'), file('sheet', 'text/csv', null)] } as never] })
    expect(choices.map((choice) => choice.fileId)).toEqual(['mockup'])
  })

  it('a quiet row draws for every key in en + it, by side ("The factory" / "Your team"), with the grouped count; an unknown key draws nothing', () => {
    for (const locale of ['en', 'it'] as const) {
      const t = createTranslator(locale, CATALOGUE[locale]['record-thread-partner'] ?? {})
      for (const key of QUIET_LINE_KEYS) {
        for (const by of ['FACTORY', 'CUSTOMER']) {
          const said = quietLineOf({ key, args: { by }, count: 1 }, t)
          expect(said, `${locale} ${key} ${by}`).toBeTruthy()
          expect(said!, `${locale} ${key} ${by}`).not.toMatch(/quiet\./)
        }
      }
    }
    const en = createTranslator('en', CATALOGUE.en['record-thread-partner'] ?? {})
    expect(quietLineOf({ key: 'quiet.lineAdded', args: { by: 'FACTORY', words: 'a new jacket', pieces: 3 }, count: 1 }, en)).toBe('The factory added a line: a new jacket, 3 pieces')
    expect(quietLineOf({ key: 'quiet.lineChanged', args: { by: 'CUSTOMER' }, count: 3 }, en)).toBe('Your team changed a line · 3 changes')
    expect(quietLineOf({ key: 'quiet.somethingElse', args: { by: 'FACTORY' }, count: 1 }, en)).toBeNull()
    expect(quietLineOf(null, en)).toBeNull()
  })

  it('no bubble, no face, never new: the quiet row is drawn before the message row and the count skips it', () => {
    const column = read('../../../lib/record-thread/partner/view/PartnerColumn.tsx')
    expect(column).toContain('className="fw-rt-feed-item fw-rtp-quiet" role="note"')
    expect(column.indexOf('fw-rtp-quiet')).toBeLessThan(column.indexOf('<MessageRow'))
    expect(column).toContain('partnerUnreadOf(model.messages.filter((message) => !message.event), model.reading)')
  })

  it('the order page has no docked conversation: the band\'s Chat opens the panel at the order (other record pages keep their dock)', () => {
    expect(read('./OrderPage.tsx')).not.toContain('<PortalThread')
    expect(read('./band.ts')).toContain("chat: { type: 'SalesOrder', id: order.id, label: name }")
    expect(read('../../shell/view/PortalShellView.tsx')).toContain("aria-pressed={model.chat?.open ?? false} onClick={() => onOpen?.('chat')}")
    expect(read('../returns/repair/RepairPage.tsx')).toContain('PortalThread')
  })
})
