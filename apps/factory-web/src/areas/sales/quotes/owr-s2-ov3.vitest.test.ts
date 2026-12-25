import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import type { ApiClient } from '../../../lib/api/client'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { makeOrderFromQuote, type QuoteListRow } from './api'
import { quoteActOf } from './list/acts'
import { orderMakeable, quoteBarOf, quoteRecordOf, type QuoteBarRights } from './list/bar'
import { ROWS } from './list/fixtures'

/**
 * owr-s2-ov3 (design/finish-audit-2026-12-03 BLOCKS A16, A17; the override kit) — the order of an accepted quote whose customer is on
 * hold, or whose PO number is still to follow, is made by the office with a reason: the record's "Make the order now" opens the ONE
 * "Do it anyway…" window on the 409 and asks again with `override`; the list's "Make the orders" takes ONE reason for the ticked quotes
 * and asks each refused one again with it. A company without its order numbering still waits; the customer's acceptance still waits.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const day = (date: string) => date
const quote = (patch: Partial<QuoteListRow>) => quoteRecordOf({ ...ROWS[0]!, ...patch }, '/w/DEMO')
const waits = (reason: 'NOT_MADE' | 'PO_NUMBER_REQUIRED' | 'ACCOUNT_ON_HOLD' | 'NO_SALES_ORDER_SERIES') => quote({ status: 'ACCEPTED', versionId: 'v-1', order: { state: 'WAITS', id: null, number: null, status: null, reason, words: null } })
const refusal = (issues: { path: string; message: string }[]) => new ApiError('conflict', 409, 'conflict', issues[0]?.message ?? 'No.', 'req-1', issues)
const HOLD = { path: 'override/ACCOUNT_ON_HOLD', message: 'SEED is on hold (Credit: overdue). New orders wait until it is released.' }
const PO = { path: 'override/PO_NUMBER_REQUIRED', message: 'SEED needs its purchase order number on every order.' }

/** A made-up client: answers each POST in turn (an error is thrown), and keeps what was sent. */
function clientOf(answers: unknown[]): { api: ApiClient; sent: { path: string; body: Record<string, unknown>; key: string }[] } {
  const sent: { path: string; body: Record<string, unknown>; key: string }[] = []
  const api = {
    post: async (path: string, options: { body: Record<string, unknown>; idempotencyKey: string }) => {
      sent.push({ path, body: options.body, key: options.idempotencyKey })
      const answer = answers.shift()
      if (answer instanceof Error) throw answer
      return answer
    },
  } as unknown as ApiClient
  return { api, sent }
}

const MADE = { created: true, order: { id: 'o-1', number: 'SO-7' } }

describe('owr-s2-ov3 A16 / A17: POST /sales/orders takes the reason', () => {
  it('the override goes in the body with the PO number when given; each call its own key', async () => {
    const { api, sent } = clientOf([MADE, MADE])
    await makeOrderFromQuote(api, 'v-1')
    await makeOrderFromQuote(api, 'v-1', null, { reason: 'Finance agreed by phone', codes: ['ACCOUNT_ON_HOLD'] })
    expect(sent[0]!.body).toEqual({ quoteVersionId: 'v-1' })
    expect(sent[1]!.body).toEqual({ quoteVersionId: 'v-1', override: { reason: 'Finance agreed by phone', codes: ['ACCOUNT_ON_HOLD'] } })
    expect(sent[0]!.key).not.toBe(sent[1]!.key)
  })
})

describe('owr-s2-ov3 A16 / A17: the quote record — "Make the order now" for a hold or a PO number to follow', () => {
  it('drawn for every wait but a missing order numbering; its 409 of warnings opens the ONE window and asks again with the reason', () => {
    const view = read('./record/view/QuoteRecordView.tsx')
    expect(view).toContain("orderWaits.reason !== 'NO_SALES_ORDER_SERIES' ? (")
    const record = read('./record/QuoteRecord.tsx')
    expect(record).toContain('onMakeOrder: () => makeOrder(),')
    expect(record).toContain('makeOrderFromQuote(api, current.current.id, theirNumber, override ?? undefined)')
    expect(record).toContain("if (!warnings) setNotice({ key: writeProblem(error).key, tone: 'danger' })")
    expect(record).toContain("<DoItAnywayWindow open={makeAnyway !== null} onClose={() => setMakeAnyway(null)} warnings={makeAnyway ?? []} act={{ words: t('record.makeOrder'), run: (override) => makeOrder(override), busy }} instead={{ code: 'PO_NUMBER_REQUIRED',")
  })
})

describe('owr-s2-ov3 A16 / A17: the list\'s "Make the orders" — ONE reason for the ticked quotes', () => {
  const OWNER: QuoteBarRights = { can: { manage: true, send: true }, grains: { price: true }, tasks: true, orders: true, threads: true, customerTasks: true }

  it('a quote on hold is made too; only a company without its order numbering stays out', () => {
    expect(orderMakeable(waits('ACCOUNT_ON_HOLD'))).toBe(true)
    expect(orderMakeable(waits('PO_NUMBER_REQUIRED'))).toBe(true)
    expect(orderMakeable(waits('NOT_MADE'))).toBe(true)
    expect(orderMakeable(waits('NO_SALES_ORDER_SERIES'))).toBe(false)
    const bar = quoteBarOf(OWNER, [waits('ACCOUNT_ON_HOLD')], 'Seed Racing')
    expect([...bar.promoted, ...bar.more].find((act) => act.id === 'makeOrders')?.held).toBeNull()
  })

  it('the reason is asked only when a ticked quote needs one, never required', () => {
    const act = quoteActOf('makeOrders', clientOf([]).api, [waits('ACCOUNT_ON_HOLD')], day)
    expect(act.text?.([waits('NOT_MADE')])).toBeNull()
    expect(act.text?.([waits('NOT_MADE'), waits('ACCOUNT_ON_HOLD')])).toMatchObject({ required: false, min: 0, max: 500, label: { ns: 'before-order', key: 'acts.text.anyway' } })
    expect(act.text?.([waits('PO_NUMBER_REQUIRED')])).toMatchObject({ required: false })
  })

  it('refused by warnings only: asked again ONCE with the reason and the codes named; the PO number typed goes with both', async () => {
    const { api, sent } = clientOf([refusal([HOLD, PO]), MADE])
    const row = waits('PO_NUMBER_REQUIRED')
    const answer = await quoteActOf('makeOrders', api, [row], day).run(row, { text: '  Finance agreed by phone ', field: '', batchId: 'b-1' })
    expect(answer).toEqual({ done: true, words: { ns: 'before-order', key: 'acts.done.orderMade', params: { number: 'SO-7' } } })
    expect(sent).toHaveLength(2)
    expect(sent[0]!.body).toEqual({ quoteVersionId: 'v-1' })
    expect(sent[1]!.body).toEqual({ quoteVersionId: 'v-1', override: { reason: 'Finance agreed by phone', codes: ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED'] } })
    const typed = clientOf([MADE])
    await quoteActOf('makeOrders', typed.api, [row], day).run(row, { text: '', field: ' PO-77 ', batchId: 'b-1' })
    expect(typed.sent[0]!.body).toEqual({ quoteVersionId: 'v-1', customerRef: 'PO-77' })
  })

  it('without a reason (under 3 characters) it says a reason is needed; a hard stop is never asked again; a second refusal is said', async () => {
    const row = waits('ACCOUNT_ON_HOLD')
    const none = clientOf([refusal([HOLD])])
    expect(await quoteActOf('makeOrders', none.api, [row], day).run(row, { text: 'ok', field: '', batchId: 'b-1' })).toEqual({ done: false, why: { ns: 'before-order', key: 'acts.why.reasonNeeded' } })
    expect(none.sent).toHaveLength(1)
    const hard = clientOf([refusal([{ path: 'check/ACCOUNT_ON_HOLD', message: 'On hold.' }])])
    expect(await quoteActOf('makeOrders', hard.api, [row], day).run(row, { text: 'Finance agreed', field: '', batchId: 'b-1' })).toEqual({ done: false, why: { ns: 'before-order', key: 'acts.why.state' } })
    expect(hard.sent).toHaveLength(1)
    const twice = clientOf([refusal([HOLD]), new ApiError('forbidden', 403, 'forbidden', 'No.')])
    expect(await quoteActOf('makeOrders', twice.api, [row], day).run(row, { text: 'Finance agreed', field: '', batchId: 'b-1' })).toEqual({ done: false, why: { ns: 'before-order', key: 'acts.why.forbidden' } })
    expect(twice.sent).toHaveLength(2)
  })
})

describe('owr-s2-ov3: the words in both languages', () => {
  it('the reason, its hint and the refusal without one; the record\'s waits say the press asks why; the incoming hold says look at it', () => {
    for (const locale of LOCALES) {
      const b = createTranslator(locale, messagesFor(locale, ['before-order'])['before-order']!)
      for (const key of ['acts.text.anyway', 'acts.text.anywayHint', 'acts.why.reasonNeeded', 'acts.body.makeOrders']) {
        expect(b(key), `${locale} ${key}`).not.toBe(key)
        expect(b(key), `${locale} ${key}`).not.toContain('{')
      }
      const sales = createTranslator(locale, messagesFor(locale, ['sales']).sales!)
      for (const reason of ['ACCOUNT_ON_HOLD', 'PO_NUMBER_REQUIRED']) expect(sales(`record.orderWaits.${reason}`), `${locale} ${reason}`).toContain(sales('record.makeOrder'))
      const sheet = JSON.parse(read(`../../../../messages/${locale}/orders-sheet.json`)) as { incoming: { onHoldHint: string } }
      expect(sheet.incoming.onHoldHint, locale).toMatch(locale === 'en' ? /^The customer is on hold: look at the hold before you confirm$/ : /prima di confermare$/)
    }
  })
})
