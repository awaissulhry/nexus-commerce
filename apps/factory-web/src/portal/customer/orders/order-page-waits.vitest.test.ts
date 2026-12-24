import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_STATUS_WORDS } from '@nexus/factory-domain/sales/portal-orders/status'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { waitingHrefOf } from '../production/model'
import { orderRecordSchema, type OrderRecord } from './api'
import { dayAt, orderRecord, orderWords, PREFIX, withMockups } from './design-data'
import { filesAnswerOf } from './files-tab'
import { linesWaitRowShown, waitingLinesOf, waitsForMockup } from './line-waits'
import type { MoneyRead } from './money'
import { overviewOf } from './overview/model'
import { DocumentsTab } from './view/DocumentsTab'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { waitRowsOf } from './view/OverviewTab'

/**
 * owr-s1-p3 (FINISH PORTAL H5 + H6; P/rec.js:500-527 waitingOf `ptext`, P/files.js:25-31 `waits`): the customer's own rows of "Asks &
 * changes" — "Send us the shipping label", "N lines still wait for a mockup or the sizes", "The rest of the payment is open / part
 * paid", "The factory checks the payment you told us about", "The factory looks at your return / complaint" — and Files › Waiting for
 * files lists each line that waits ("no mockup yet · Uploads it: you", "Not here yet", "Attach a mockup"). Made-up data only.
 */

const IN_PRODUCTION = { status: 'IN_PRODUCTION', words: CUSTOMER_STATUS_WORDS.IN_PRODUCTION } as const

function modelOf(record: OrderRecord, over: Partial<OrderRecordViewModel> = {}): OrderRecordViewModel {
  return {
    state: 'ready',
    record,
    tab: 'overview',
    prefix: PREFIX,
    offlineSince: null,
    notice: null,
    revision: { state: 'ready', page: null },
    reconfirmHeld: null,
    progress: { state: 'hidden', read: null },
    requests: { state: 'ready', items: [] },
    withdrawHeld: null,
    pay: {},
    fileHeld: null,
    openLine: null,
    copied: null,
    dialog: null,
    production: { state: 'hidden', read: null },
    waitingHref: waitingHrefOf(PREFIX),
    files: { read: null, problem: null, selected: [], canShare: false, face: 'customer', notFound: false, portal: { asks: [], may: null } },
    ...over,
  } as unknown as OrderRecordViewModel
}
const rowsOf = (model: OrderRecordViewModel, locale: 'en' | 'it' = 'en') => {
  const words = orderWords(locale)
  return waitRowsOf(model, overviewOf({ ...model, record: model.record!, words }).where.strips, words)
}
const money = (plan: readonly { kind: 'DEPOSIT' | 'MILESTONE' | 'REST'; state: 'PAID' | 'PART_PAID' | 'DUE' | 'LATE' | 'LATER' }[], notices: readonly ('OPEN' | 'RECORDED')[] = []): MoneyRead =>
  ({
    plan: plan.map((step, index) => ({ id: `step-${index}`, kind: step.kind, percent: null, amount: 10000, due: null, state: step.state, paid: step.state === 'PART_PAID' ? 2000 : 0, noticeOpen: false })),
    notices: notices.map((state, index) => ({ id: `notice-${index}`, stepId: null, amount: 5000, paidOn: '2026-12-01', state })),
  }) as unknown as MoneyRead

describe('H5 — "Asks & changes": the customer’s rows of the design', () => {
  it('the read carries labelWaits and openClaims (an older answer without them still reads)', () => {
    const record = orderRecord({ ...IN_PRODUCTION, labelWaits: 1, openClaims: ['RETURN'] })
    expect(orderRecordSchema.parse(JSON.parse(JSON.stringify(record))).order).toMatchObject({ labelWaits: 1, openClaims: ['RETURN'] })
    const { labelWaits: _l, openClaims: _c, ...older } = record.order
    expect(orderRecordSchema.parse(JSON.parse(JSON.stringify({ ...record, order: older }))).order.labelWaits).toBeUndefined()
  })

  it('"Send us the shipping label" (a shipment at the warehouse waits for it): its door "Send the shipping label" opens Shipments', () => {
    const record = withMockups(orderRecord({ ...IN_PRODUCTION, labelWaits: 1 }))
    expect(rowsOf(modelOf(record)).you).toContainEqual({ id: 'label', mark: 'file', text: 'Send us the shipping label', door: { kind: 'link', words: 'Send the shipping label', href: `${PREFIX}/orders/${record.order.id}?tab=shipments` } })
    expect(rowsOf(modelOf(withMockups(orderRecord({ ...IN_PRODUCTION, labelWaits: 0 })))).you.map((row) => row.id)).not.toContain('label')
    expect(rowsOf(modelOf(record), 'it').you.find((row) => row.id === 'label')?.text).toBe("Inviateci l'etichetta di spedizione")
  })

  it('"N lines still wait for a mockup or the sizes · Open Files": the lines with no picture yet; none once the order left the factory', () => {
    const record = orderRecord(IN_PRODUCTION)
    const lines = rowsOf(modelOf(record)).you.find((row) => row.id === 'lines')
    expect(lines).toMatchObject({ text: '2 lines still wait for a mockup or the sizes', door: { kind: 'link', words: 'Open Files', href: expect.stringContaining('tab=files') } })
    const one = { ...record, lines: [record.lines[0]!, { ...record.lines[1]!, mockup: { name: 'Mockup.pdf', pages: 1 } }] }
    expect(rowsOf(modelOf(one)).you.find((row) => row.id === 'lines')?.text).toBe('1 line still waits for a mockup or the sizes')
    expect(rowsOf(modelOf(withMockups(record))).you.map((row) => row.id)).not.toContain('lines')
    expect(rowsOf(modelOf(orderRecord({ status: 'SHIPPED', words: CUSTOMER_STATUS_WORDS.SHIPPED }))).you.map((row) => row.id)).not.toContain('lines')
  })

  it('a line with its product picture or its front / back pair waits for nothing; a fee is no line', () => {
    const line = orderRecord().lines[0]!
    expect(waitsForMockup(line)).toBe(true)
    expect(waitsForMockup({ ...line, picture: { small: { url: '/p.jpg', expiresAt: '2026-12-04T10:00:00Z' } } })).toBe(false)
    expect(waitsForMockup({ ...line, pictures: { front: { small: { url: '/f.jpg', expiresAt: '2026-12-04T10:00:00Z' } }, back: null } })).toBe(false)
    expect(waitingLinesOf([{ ...line, kind: 'FEE' }])).toEqual([])
    expect([linesWaitRowShown('confirmed'), linesWaitRowShown('production'), linesWaitRowShown('ready'), linesWaitRowShown('shipped'), linesWaitRowShown('gone')]).toEqual([true, true, true, false, false])
  })

  it('money (a price holder): "The rest of the payment is open / part paid · Open Money"; "The factory checks the payment you told us about"', () => {
    const record = withMockups(orderRecord(IN_PRODUCTION))
    const due = rowsOf(modelOf(record, { money: { state: 'ready', read: money([{ kind: 'DEPOSIT', state: 'PAID' }, { kind: 'REST', state: 'DUE' }]) } }))
    expect(due.you.find((row) => row.id === 'rest')).toMatchObject({ text: 'The rest of the payment is open', door: { kind: 'link', words: 'Open Money' } })
    const part = rowsOf(modelOf(record, { money: { state: 'ready', read: money([{ kind: 'MILESTONE', state: 'LATE' }, { kind: 'REST', state: 'PART_PAID' }], ['OPEN']) } }))
    expect(part.you.find((row) => row.id === 'rest')?.text).toBe('The rest of the payment is part paid')
    expect(part.factory.find((row) => row.id === 'told')?.text).toBe('The factory checks the payment you told us about')
    // Later (not due yet), a recorded notice, the deposit (its own rows): no rest row, no told row.
    const later = rowsOf(modelOf(record, { money: { state: 'ready', read: money([{ kind: 'DEPOSIT', state: 'DUE' }, { kind: 'REST', state: 'LATER' }], ['RECORDED']) } }))
    expect([...later.you, ...later.factory].map((row) => row.id)).not.toEqual(expect.arrayContaining(['rest']))
    expect(later.factory.map((row) => row.id)).not.toContain('told')
    // No price right: none of them (P: `seesMoney() ? … : null`).
    const blind = rowsOf(modelOf({ ...record, seesPrices: false }, { money: { state: 'ready', read: money([{ kind: 'REST', state: 'DUE' }], ['OPEN']) } }))
    expect([...blind.you, ...blind.factory].map((row) => row.id)).not.toEqual(expect.arrayContaining(['rest', 'told']))
  })

  // End check (owner round 2026-12-17, walk T4 and T10): "your turn" only when it is.
  it('T4: a deposit whose day is ahead is no row; due or late it is "The deposit is open", part paid "The deposit is part paid"', () => {
    const { t } = orderWords('en')
    const record = withMockups(orderRecord(IN_PRODUCTION))
    const deposit = (dueDate: string, paidAmount = 0) => ({ id: 'dep-1', kind: 'ACCONTO', status: 'OPEN', amount: 10000, currency: 'EUR', dueDate, paidAt: null, paidAmount })
    const rows = (dueDate: string, paidAmount = 0) => rowsOf(modelOf({ ...record, seesPrices: true, deposits: [deposit(dueDate, paidAmount)] } as OrderRecord)).you.filter((row) => row.id.startsWith('deposit-')).map((row) => row.text)
    expect(rows(dayAt(5))).toEqual([])
    expect(rows(dayAt(-3))).toEqual([t('look.asks.deposit')])
    expect(rows(dayAt(5), 2000)).toEqual([t('look.asks.depositPart')])
  })

  it('T10: "I paid" the factory RECORDED while its step is not paid stays "The factory checks the payment you told us about"', () => {
    const { t } = orderWords('en')
    const record = withMockups(orderRecord(IN_PRODUCTION))
    const read = money([{ kind: 'DEPOSIT', state: 'DUE' }], ['RECORDED'])
    const told = { ...read, plan: read.plan.map((step) => ({ ...step, noticeOpen: true })) } as MoneyRead
    expect(rowsOf(modelOf(record, { money: { state: 'ready', read: told } })).factory.find((row) => row.id === 'told')?.text).toBe(t('look.asks.told'))
  })

  it('"The factory looks at your return / complaint": one row each, on the factory', () => {
    const { factory } = rowsOf(modelOf(withMockups(orderRecord({ ...IN_PRODUCTION, openClaims: ['COMPLAINT', 'RETURN'] }))))
    expect(factory.filter((row) => row.id.startsWith('claim-')).map((row) => row.text)).toEqual(['The factory looks at your complaint', 'The factory looks at your return'])
    const it = rowsOf(modelOf(withMockups(orderRecord({ ...IN_PRODUCTION, openClaims: ['RETURN'] }))), 'it')
    expect(it.factory.find((row) => row.id === 'claim-0')?.text).toBe('La fabbrica esamina il vostro reso')
  })
})

describe('H6 — Files › Waiting for files: each line that waits', () => {
  const filesModel = (record: OrderRecord, add: boolean) =>
    modelOf(record, {
      tab: 'files',
      files: { read: { order: { id: record.order.id }, groups: [], total: 0 }, problem: null, selected: [], canShare: false, face: 'customer', notFound: false, portal: { asks: [], may: { add, zip: false, ask: false } } },
      filesActs: { window: null, said: null, held: null, zipping: false, may: { add, zip: false, ask: false } },
    } as unknown as Partial<OrderRecordViewModel>)

  it('the design of the order has its yes: no line waits for a mockup any more, neither on the Overview nor in Files; its sizes still do', () => {
    const waiting = orderRecord(IN_PRODUCTION)
    const approved = { ...waiting, order: { ...waiting.order, designApproved: true } }
    const files = (record: OrderRecord) => textOf(render(createElement(DocumentsTab, { model: filesModel(record, true), actions: { onAttachMockup: () => undefined } })))
    expect(files(waiting)).toContain('no mockup yet')
    expect(rowsOf(modelOf(approved)).you.map((row) => row.id)).not.toContain('lines')
    expect(files(approved)).not.toMatch(/no mockup yet|Attach a mockup/)
    const sizes = { ...approved, lines: approved.lines.map((line, index) => (index === 0 ? { ...line, piecesToFollow: 3 } : line)) }
    expect(rowsOf(modelOf(sizes)).you.find((row) => row.id === 'lines')?.text).toBe('1 line still waits for its sizes')
    expect(files(sizes)).toContain('sizes come later')
    expect(files(sizes)).not.toContain('no mockup yet')
  })

  it('the line, "no mockup yet · Uploads it: you", "Not here yet", and "Attach a mockup" for who may add files; counted', () => {
    const record = orderRecord(IN_PRODUCTION)
    const text = textOf(render(createElement(DocumentsTab, { model: filesModel(record, true), actions: { onAttachMockup: () => undefined } })))
    expect(text).toContain('Waiting for files 2')
    expect(text).toContain('Line 1 · ')
    expect(text).toContain('no mockup yet · Uploads it: you Not here yet Attach a mockup')
    expect(text).toContain('2 files still wait.')
    expect(textOf(render(createElement(DocumentsTab, { model: filesModel(record, false), actions: { onAttachMockup: () => undefined } })))).not.toContain('Attach a mockup')
    expect(filesAnswerOf(0, [], 2)).toMatchObject({ open: 2, tone: 'yellow' })
  })

  it('a line with its mockup, or an order that left the factory: no such row', () => {
    expect(textOf(render(createElement(DocumentsTab, { model: filesModel(withMockups(orderRecord(IN_PRODUCTION)), true), actions: {} })))).not.toContain('no mockup yet')
    expect(textOf(render(createElement(DocumentsTab, { model: filesModel(orderRecord({ status: 'SHIPPED', words: CUSTOMER_STATUS_WORDS.SHIPPED }), true), actions: {} })))).not.toContain('no mockup yet')
  })
})

// owr-s1-ordwait (FINISH PORTAL H5 + H6 on the ORDER; P/rec.js:508, :521, files.js:31): the order's own "sizes come later" (the read's
// piecesToFollow: S2's ONE rule on the server) and "The factory still sets a price" (S4's mark, read only by a price holder).
describe('owr-s1-ordwait — sizes come later and the price to follow, on the confirmed order', () => {
  const withLine = (record: OrderRecord, over: Partial<OrderRecord['lines'][number]>, seesPrices = true): OrderRecord => ({ ...record, seesPrices, lines: record.lines.map((line, index) => (index === 0 ? { ...line, ...over } : line)) })
  const filesModel = (record: OrderRecord) =>
    modelOf(record, {
      tab: 'files',
      files: { read: { order: { id: record.order.id }, groups: [], total: 0 }, problem: null, selected: [], canShare: false, face: 'customer', notFound: false, portal: { asks: [], may: { add: true, zip: false, ask: false } } },
      filesActs: { window: null, said: null, held: null, zipping: false, may: { add: true, zip: false, ask: false } },
    } as unknown as Partial<OrderRecordViewModel>)

  it('the read carries both facts; an older answer without them still reads (no wait)', () => {
    const record = orderRecord(IN_PRODUCTION)
    const parsed = orderRecordSchema.parse({ ...record, lines: record.lines.map((line) => ({ ...line, piecesToFollow: 3, priceToFollow: true })) })
    expect(parsed.lines[0]).toMatchObject({ piecesToFollow: 3, priceToFollow: true })
    const older = orderRecordSchema.parse({ ...record, lines: record.lines.map(({ piecesToFollow: _p, priceToFollow: _q, ...line }) => line) })
    expect(waitingLinesOf(withMockups({ ...record, lines: older.lines }).lines).map((one) => one.sizesLater)).not.toContain(true)
  })

  it('a line whose sizes come later waits — with its mockup too; the Overview counts it; Files says "sizes come later", no Attach', () => {
    const record = withLine(withMockups(orderRecord(IN_PRODUCTION)), { piecesToFollow: 3 })
    expect(waitingLinesOf(record.lines).map((one) => ({ seq: one.line.seq, noMockup: one.noMockup, sizesLater: one.sizesLater }))).toEqual([{ seq: record.lines[0]!.seq, noMockup: false, sizesLater: true }])
    expect(rowsOf(modelOf(record)).you.find((row) => row.id === 'lines')?.text).toBe('1 line still waits for its sizes')
    expect(rowsOf(modelOf(record), 'it').you.find((row) => row.id === 'lines')?.text).toBe('1 riga aspetta ancora le taglie')
    const text = textOf(render(createElement(DocumentsTab, { model: filesModel(record), actions: { onAttachMockup: () => undefined } })))
    expect(text).toContain('sizes come later · Uploads it: you Not here yet')
    expect(text).not.toContain('Attach a mockup')
    // none once the order left the factory (P: not shipped / delivered / gone)
    expect(rowsOf(modelOf({ ...record, order: { ...record.order, status: 'SHIPPED', words: CUSTOMER_STATUS_WORDS.SHIPPED } as OrderRecord['order'] })).you.map((row) => row.id)).not.toContain('lines')
  })

  it('"The factory still sets a price": on the factory, for a price holder only; not for a fee; not once delivered', () => {
    const record = withLine(withMockups(orderRecord(IN_PRODUCTION)), { priceToFollow: true })
    expect(rowsOf(modelOf(record)).factory.find((row) => row.id === 'price')).toMatchObject({ text: 'The factory still sets a price', door: null })
    expect(rowsOf(modelOf(record), 'it').factory.find((row) => row.id === 'price')?.text).toBeTruthy()
    // a reader without prices: no such row (its read has no mark either)
    expect(rowsOf(modelOf({ ...record, seesPrices: false })).factory.map((row) => row.id)).not.toContain('price')
    // a fee line marked: no row
    expect(rowsOf(modelOf(withLine(withMockups(orderRecord(IN_PRODUCTION)), { priceToFollow: true, kind: 'FEE' }))).factory.map((row) => row.id)).not.toContain('price')
    // delivered: no row
    expect(rowsOf(modelOf({ ...record, order: { ...record.order, status: 'DELIVERED', words: CUSTOMER_STATUS_WORDS.DELIVERED } as OrderRecord['order'] })).factory.map((row) => row.id)).not.toContain('price')
  })
})
