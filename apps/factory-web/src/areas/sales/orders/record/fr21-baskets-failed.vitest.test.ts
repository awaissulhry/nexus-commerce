import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { apiErrorFrom } from '../../../../lib/api/errors'
import { readOnceMore } from '../../../../lib/api/read-once-more'
import { CATALOGUE } from '../../../../lib/i18n/messages'
import { render, textOf } from '../../../../lib/record-thread/parts/testing'
import { order } from '../_demo/fixtures'
import { readProblem } from '../model'
import { base } from './fixtures'
import { ORDER_FLOW_NS } from './flow-words'
import { ready } from './overview/fixtures'
import { basketsFailedOf, basketsFailureOf } from './production/flow-now'
import type { OrderRecordActions, OrderRecordModel } from './record-model'
import { FlowNow } from './view/production/FlowNow'

/**
 * FR-10 (fix round 2026-12-21, R2 #10) — a 429 burst on the office order page: Production lost "No basket yet" (the baskets' first read
 * failed and said nothing), and Money's parts failed. Read from the code (no repro: Owner rule, no dev server); the end check's screen
 * round looks. Now, P2's way (never the shared client): each PART read of the page — the production read, the baskets, the work
 * orders, Money's settlement, e-invoice states, schedule and quote versions — is asked ONCE more, quietly (lib/api/read-once-more.ts),
 * each at its own moment; and a baskets first read that still fails says so: "Couldn't load Baskets" with its own Try again.
 * Written, not run (Owner rule: checks at the end).
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const tooMany = () => apiErrorFrom(429, { error: { code: 'rate_limited', message: 'Too many requests.' } }, { get: () => '1' })

type Flow = NonNullable<OrderRecordModel['flow']>
const flowOf = (over: Partial<Flow>): Flow =>
  ({ legs: null, baskets: null, departments: null, basketPeople: null, restrict: { may: false, now: null, busy: false, problem: null }, design: { state: null, may: false, held: null, busy: false, problem: null }, notices: { rows: null, busy: null, problem: null, may: false }, ...over }) as unknown as Flow

describe('FR-10 R2 #10 — the baskets read: one quiet retry, then a failure that is said', () => {
  it('a 429 in the burst: the read is asked once more and the board comes (the sentence "No basket yet" stays)', async () => {
    let asked = 0
    const board = { departments: [], bundles: [] }
    const answer = readOnceMore(
      async () => {
        asked += 1
        if (asked === 1) throw tooMany()
        return board
      },
      () => true,
      (run) => run(),
    )
    await expect(answer).resolves.toBe(board)
    expect(asked).toBe(2)
  })

  it('a failed FIRST read is a problem key of the `orders` words; a failed RE-read keeps the board shown (owr-b-40)', () => {
    const problem = readProblem(tooMany())
    expect(problem).toBe('problem.read.rate_limited')
    expect(basketsFailureOf({ shownFor: null, orderId: 'o-1', problem })).toEqual({ keep: false, problem })
    expect(basketsFailureOf({ shownFor: 'o-0', orderId: 'o-1', problem })).toEqual({ keep: false, problem }) // another order's board: not this one's
    expect(basketsFailureOf({ shownFor: 'o-1', orderId: 'o-1', problem })).toEqual({ keep: true })
  })

  it('Production now\'s part state: the problem only while no board is shown', () => {
    expect(basketsFailedOf({ baskets: null, basketsProblem: 'problem.read.rate_limited' })).toBe('problem.read.rate_limited')
    expect(basketsFailedOf({ baskets: [], basketsProblem: 'problem.read.rate_limited' })).toBeNull()
    expect(basketsFailedOf({ baskets: null, basketsProblem: null })).toBeNull()
    expect(basketsFailedOf({ baskets: null })).toBeNull()
  })

  it('drawn: "Couldn\'t load Baskets", why, and Try again that reads the baskets again — EN and IT, no key left', () => {
    const value = order('IN_PRODUCTION')
    const model = { ...base('owner', value, { tab: 'production', production: ready() }).record, flow: flowOf({ baskets: null, basketsProblem: 'problem.read.rate_limited' }) }
    const onBaskets = vi.fn()
    const actions = { flow: { onBaskets } } as unknown as OrderRecordActions
    const en = textOf(render(createElement(FlowNow, { order: value, model, actions }), 'en'))
    expect(en).toContain("Couldn't load Baskets")
    expect(en).toContain('Too many requests: wait a moment.')
    expect(en).toContain('Try again')
    const italian = textOf(render(createElement(FlowNow, { order: value, model, actions }), 'it'))
    expect(italian).toContain('Impossibile caricare Cesti')
    expect(italian).toContain('Troppe richieste: aspetta un momento.')
    expect(italian).toContain('Riprova')
    for (const text of [en, italian]) expect(text).not.toMatch(/problem\.read|owr\.baskets|part\.failed/)
    // the board read: no failure drawn
    const shown = { ...model, flow: flowOf({ baskets: [], basketsProblem: null }) }
    expect(textOf(render(createElement(FlowNow, { order: value, model: shown, actions }), 'en'))).not.toContain("Couldn't load")
    // Try again is the baskets' own re-read (actions.flow.onBaskets), and NowSection hands the actions on
    expect(read('areas/sales/orders/record/view/production/FlowNow.tsx')).toContain("<PartFailed part={f('owr.baskets.title')} problem={basketsFailed} onRetry={() => actions?.flow?.onBaskets?.()} />")
    expect(read('areas/sales/orders/record/view/production/NowSection.tsx')).toContain('<FlowNow order={order} model={model} actions={actions} reading={reading} comes={comes} />')
  })

  it('the words exist in both languages (no new key: the part kit\'s and the flow\'s own)', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(CATALOGUE[locale].orders?.['part.failed'], locale).toBeTruthy()
      expect(CATALOGUE[locale].orders?.['problem.read.rate_limited'], locale).toBeTruthy()
      expect(CATALOGUE[locale][ORDER_FLOW_NS]?.['owr.baskets.title'], locale).toBeTruthy()
    }
  })
})

describe('FR-10 R2 #10 — every part read of the office order page takes its one quiet retry (P2: never the shared client)', () => {
  it('the baskets (band/use-order-flow.ts): while this read is still wanted, spread; a failed first read is kept as the problem', () => {
    const flow = read('areas/sales/orders/record/band/use-order-flow.ts')
    expect(flow).toContain('readOnceMore(() => Promise.all([readOrderBaskets(api, orderId, abort.signal), readLineRoutes(api, orderId, abort.signal).catch(() => null)]), () => !abort.signal.aborted, spreadLater())')
    expect(flow).toContain('const failure = basketsFailureOf({ shownFor: basketsFor.current, orderId, problem: readProblem(error) })')
    expect(flow).toContain('setBasketsProblem(failure.problem)')
    expect(flow).toContain('basketsProblem, // FR-10 (R2 #10): a failed first read, said')
  })

  it('the production read (Overview, Production now, the band\'s health): one retry while this read owns the part', () => {
    expect(read('areas/sales/orders/record/overview/use-order-production.ts')).toContain('readOnceMore(() => getOrderProduction(api, orderId, asked), () => partial || mine === turn.current, spreadLater())')
  })

  it('Money\'s parts and the work orders (OrderRecord.tsx loadParts): each through partRead while the page shows this order', () => {
    const page = read('areas/sales/orders/record/OrderRecord.tsx')
    expect(page).toContain('const partRead = <T,>(read: () => Promise<T>): Promise<T> => readOnceMore(read, () => current.current?.id === value.id, spreadLater())')
    for (const call of ['partRead(() => listOrderWorkOrders(api, value.id))', 'partRead(() => getSettlement(api, value.id))', 'partRead(() => getSdi(api, invoice.id))', 'partRead(() => listVersions(api, quoteId))', 'partRead(() => getSchedule(api, value.id))']) expect(page, call).toContain(call)
    // review N1: Money's margin (its own hook) the same way, while its read is the newest
    expect(read('areas/sales/orders/record/margin/use-margin.ts')).toContain('readOnceMore(() => getOrderMargin(api, orderId), () => mine === seq.current, spreadLater())')
  })
})
