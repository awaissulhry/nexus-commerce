import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../../../lib/api/client'
import { ApiError } from '../../../../../lib/api/errors'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { messagesFor } from '../../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { CHECKS_FAIL, CHECKS_READY, invoice, RELATED_PAID, sdi, TODAY } from '../../../_demo/fixtures'
import { PRESS } from '../../desk/demo/fixtures'
import { designScreen } from './demo/fixtures'
import { pricesSaid } from './prices-said'
import type { PriceCheck } from '../../../../sales/orders/price-check/api'
import { cameInOf, checkRows, happenedOf, pressOn, theirPricesOf } from './model'

/** One invoice with its paper in front: what is right before it goes, what happened after, its money, and every state in both languages. */
const drawn = (id: string, locale: (typeof LOCALES)[number] = 'en', more: object = {}): string => {
  const item = designScreen.cases.find((entry) => entry.id === id)!
  const View = designScreen.view as unknown as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: { ...(item.model as object), ...more } })))
}

describe('before it goes', () => {
  it('all right: the customer and the prices, said; something missing: only that, with its repair', () => {
    expect(checkRows(invoice('DRAFT'), CHECKS_READY).map((row) => [row.key, row.state])).toEqual([['party', 'ok'], ['price', 'ok']])
    const failed = checkRows(invoice('DRAFT'), CHECKS_FAIL)
    expect(failed.filter((row) => row.state === 'stop')).toHaveLength(CHECKS_FAIL.problems.length)
    expect(failed.some((row) => row.key === 'party')).toBe(false)
    expect(checkRows(invoice('DRAFT'), null)).toEqual([])
  })
  it('a warning is no stop', () => {
    expect(checkRows(invoice('DRAFT'), { problems: [{ code: 'PARTY_BLOCKED', path: 'party', message: '' }] }).find((row) => row.words.key === 'check.PARTY_BLOCKED')?.state).toBe('warning')
  })
  it('a price the customer sees otherwise is said for the lines of this invoice only, and not once it was accepted', () => {
    const [line] = invoice('DRAFT').lines.filter((entry) => entry.salesOrderLineId)
    const check = { lines: [{ lineId: line!.salesOrderLineId!, label: 'Gloves', ourUnitPrice: '90', ourAmount: 18000, brandAmount: 17000, priceMatch: 'NOT_EQUAL', row: { unitPrice: '85' } }, { lineId: 'other', label: 'x', ourUnitPrice: '1', ourAmount: 1, brandAmount: 2, priceMatch: 'NOT_EQUAL', row: null }], total: {} } as unknown as PriceCheck
    expect(theirPricesOf(invoice('DRAFT'), check, (amount) => String(amount))).toEqual([{ lineId: line!.salesOrderLineId, label: 'Gloves', theirs: '8500', ours: '9000' }])
    expect(theirPricesOf(invoice('DRAFT'), { ...check, accepted: { at: 'x', ourNet: 1, brandNet: 2 } } as unknown as PriceCheck, String)).toEqual([])
    expect(theirPricesOf(invoice('DRAFT'), null, String)).toEqual([])
  })
  it('every order of a collective invoice is asked; one that gives no answer is not a customer who agrees', async () => {
    const api = (answer: (url: string) => Promise<unknown>) => ({ get: vi.fn(answer) }) as unknown as ApiClient & { get: ReturnType<typeof vi.fn> }
    const all = api((url) => Promise.resolve({ of: url }))
    expect(await pricesSaid(all, ['o-1', 'o-2', 'o-3'])).toHaveLength(3)
    for (const id of ['o-1', 'o-2', 'o-3']) expect(all.get.mock.calls.filter(([url]) => String(url).includes(id))).toHaveLength(1)
    expect(await pricesSaid(api((url) => (url.includes('o-2') ? Promise.reject(new Error('away')) : Promise.resolve({}))), ['o-1', 'o-2', 'o-3'])).toBe('UNREAD')
    const notMine = new ApiError('forbidden', 403, 'forbidden', '')
    expect(await pricesSaid(api((url) => (url.includes('o-2') ? Promise.reject(notMine) : Promise.resolve({}))), ['o-1', 'o-2'])).toHaveLength(1)
  })
  it('a price question that got no answer is said, never taken for a customer who agrees', () => {
    expect(drawn('draft-price-unread')).toContain('We could not ask what the customer says it costs')
    expect(drawn('draft')).not.toContain('We could not ask what the customer says it costs')
  })
  it('a paper that is still read has its place, one that could not be read is said: neither is an invoice without an address', () => {
    const noAddress = 'The paper comes when the invoice names'
    expect(drawn('draft', 'en', { front: { paper: null, paperRead: null } })).toContain(noAddress)
    const reading = drawn('draft', 'en', { front: { paper: null, paperRead: 'reading' } })
    expect(reading).toContain('class="fw-ivf-comes"')
    expect(reading).not.toContain(noAddress)
    const failed = drawn('draft', 'en', { front: { paper: null, paperRead: 'failed' } })
    expect(failed).toContain('could not be read')
    expect(failed).not.toContain(noAddress)
  })
  it('the press on it is found while it waits or was refused, not once it is over', () => {
    expect(pressOn([PRESS], PRESS.recordId)).toBe(PRESS)
    expect(pressOn([{ ...PRESS, status: 'DONE' }], PRESS.recordId)).toBeNull()
    expect(pressOn([PRESS], 'another')).toBeNull()
  })
})

describe('what happened', () => {
  const mail = { contacts: [], problem: null, phone: null, maySend: true, sent: [{ id: 'm', at: '2026-10-29T10:45:00.000Z', to: ['a@example.com'], status: 'SENT', by: 'Fiona' }] }
  const keys = (...args: Parameters<typeof happenedOf>) => happenedOf(...args).map((row) => `${row.key.split('|')[0]}:${row.state}`)
  it('the number, the mail, the tax office, the wait for the money', () => {
    expect(keys(invoice('DELIVERED'), mail, sdi('delivered'), 'linked', TODAY)).toEqual(['number:done', 'mail:done', 'tax:done', 'wait:now', 'paid:next'])
    expect(keys(invoice('DELIVERED', { openAmount: 0 }), mail, sdi('delivered'), 'linked', TODAY).at(-1)).toBe('paid:done')
    expect(keys(invoice('REJECTED'), mail, sdi('rejected'), 'linked', TODAY)).toContain('tax:bad')
  })
  it('without a connection, or outside Italy, no word of the tax office; no mail yet is said', () => {
    for (const none of ['none', null] as const) expect(keys(invoice('ISSUED'), { ...mail, sent: [] }, null, none, TODAY)).toEqual(['number:done', 'mail:next', 'wait:now', 'paid:next'])
  })
  it('with the accountant: who has it, never that it went', () => {
    expect(keys(invoice('ISSUED'), mail, null, 'accountant', TODAY)).toEqual(['number:done', 'mail:done', 'tax:now', 'wait:now', 'paid:next'])
    // One that a person kept for the app when the accountant took over is not with the accountant.
    const said = (wentAnotherWay: boolean) => happenedOf(invoice('ISSUED'), mail, { ...sdi('delivered')!, canSend: true, wentAnotherWay }, 'accountant', TODAY).find((row) => row.key === 'tax')
    expect([said(true)?.words.key, said(false)?.words.key]).toEqual(['front.did.taxAccountant', 'front.did.taxNot'])
  })
  it('a mail that came back and money past its day are said as such', () => {
    const rows = happenedOf(invoice('DELIVERED', { paymentTerms: { condition: 'TP02', installments: [{ method: 'MP05', amount: 1, dueDate: '2026-10-01' }] } }), { ...mail, sent: [{ ...mail.sent[0]!, status: 'BOUNCED' }] }, null, 'none', TODAY)
    expect(rows.filter((row) => row.state === 'bad').map((row) => row.words.key)).toEqual(['front.did.mailBack', 'front.did.late'])
  })
  it('the money on it: placed and not taken off again', () => {
    const rows = cameInOf(RELATED_PAID)
    expect(rows.length).toBeGreaterThan(0)
    expect(cameInOf({ payments: RELATED_PAID.payments.map((row) => ({ ...row, reversed: true })) })).toEqual([])
    expect(cameInOf(null)).toEqual([])
  })
})

describe('the page', () => {
  it('draws every state in both languages with no key, no raw time and no permission name on it', () => {
    for (const { id } of designScreen.cases)
      for (const locale of LOCALES) {
        const html = drawn(id, locale)
        expect(html.length, id).toBeGreaterThan(500)
        expect(html.match(/\b(?:front|side|mail|tax|go|held|why|undo|unsent|late)\.(?!com|pdf|jpg)[a-zA-Z]\w+(?:\.\w+)*\b/)?.[0] ?? null, `${id} (${locale})`).toBeNull()
        expect(html, `${id} (${locale})`).not.toMatch(/>\d{4}-\d\d-\d\dT|\{\w+\}/)
        expect(html, `${id} (${locale})`).not.toMatch(/\b(?:invoices|payments|money)\.(?:view|manage|issue|price|record)\b/)
      }
  })
  it('one main: "Invoice and send", Undo while it is on its way, the money once it went', () => {
    expect(drawn('draft')).toContain('Invoice and send')
    expect(drawn('draft-going')).toContain('Undo')
    expect(drawn('draft-going')).not.toContain('>Invoice and send<')
    expect(drawn('sent')).toContain('Money came in…')
  })
  it('a company without a connection reads nothing of sending to the tax office', () => {
    for (const id of ['no-link', 'abroad']) expect(drawn(id), id).not.toMatch(/Send to SDI|Not sent to the tax office/)
  })
  it('who may not press sees the paper and no button', () => {
    const html = drawn('draft-sales')
    expect(html).not.toContain('It goes to')
    expect(html).not.toContain('Change the lines…')
  })
})
