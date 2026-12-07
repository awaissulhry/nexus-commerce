import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../../../../../lib/api/client'
import { I18nProvider } from '../../../../../../lib/i18n/provider'
import { CATALOGUE, messagesFor } from '../../../../../../lib/i18n/messages'
import { order } from '../../../_demo/fixtures'
import { addOrderCharge, type Order } from '../../../api'
import { abilitiesOf } from '../../../model'
import { ORDER_FLOW_NS } from '../../flow-words'
import { CHARGE_AMOUNT_MAX, CHARGE_ROUTE_ON, chargeBodyOf, currencyMarkOf, mayAddChargeOf, type AddChargeModel } from '../../lines-charge'
import { chargesOf } from '../../lines-table'
import { LinesFoot } from './LinesLook'
import { ChargesBlock } from './LinesMoney'

/**
 * owr-s2-9w G3 (walk 42; prototype rec.js:355-356 chargeAdd, :381-382 Lines › Charges) — "Add a charge": a name and an amount → a charge
 * line of the order. Against the server's WRITTEN contract (walk-gaps-contract.ts addChargeContract; the route from owr-s2-9b). The
 * money grain: sales without the price right, the designers and the floor see no amount and no row. Written, not run (the Owner's rule).
 */

const html = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['orders']) }, node))
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const flow = (locale: 'en' | 'it', key: string) => CATALOGUE[locale][ORDER_FLOW_NS]?.[key]
const OWNER = abilitiesOf(['orders.view', 'orders.manage', 'money.price'])
const ROW: AddChargeModel = { may: true, draft: { label: '', amount: '' }, problem: null, saving: false }
const noFees = (status: Parameters<typeof order>[0] = 'CONFIRMED'): Order => {
  const base = order(status)
  return { ...base, lines: base.lines.filter((line) => line.kind !== 'FEE') }
}
const withCharge = (): Order => {
  const base = noFees()
  return { ...base, lines: [...base.lines, { ...base.lines[0]!, id: 'charge-1', seq: 91, kind: 'FEE', feeKind: 'CHARGE', description: 'Rush fee', netAmount: 4000, sizes: [], quantity: 1 }] }
}

describe('G3: live since POST …/charges is on main (owr-s2-9b, #2341)', () => {
  it('the switch is on; without a model (no price right, no order) the Charges card draws no row and no dead button', () => {
    expect(CHARGE_ROUTE_ON).toBe(true)
    const out = html(createElement(LinesFoot, { order: noFees(), pieces: 12, prices: true, charges: null, totals: null }))
    expect(out).toContain('No extra charge.')
    expect(out).not.toContain('Add a charge')
    expect(read('../../use-add-charge.ts')).toContain('model: CHARGE_ROUTE_ON && order ? { may, draft, problem, saving: busy } : null')
  })
})

describe('G3: who may add one — the price grain and the amendment\'s own rule', () => {
  it('a price holder who may change the order, on an open order (live)', () => {
    expect(mayAddChargeOf(order('CONFIRMED'), OWNER, true)).toBe(true)
    expect(mayAddChargeOf(order('CONFIRMED'), OWNER, false)).toBe(false)
  })
  it('WALL (the money grain): sales without the price right adds none; nor does who may not change the order; nor a closed order', () => {
    expect(mayAddChargeOf(order('CONFIRMED'), { ...OWNER, price: false }, true)).toBe(false)
    expect(mayAddChargeOf(order('CONFIRMED'), { ...OWNER, manage: false }, true)).toBe(false)
    expect(mayAddChargeOf(order('CLOSED'), OWNER, true)).toBe(false)
    expect(mayAddChargeOf(order('CANCELLED'), OWNER, true)).toBe(false)
  })
})

describe('G3: the row\'s own check — the design\'s words', () => {
  it('a name, then an amount above 0 and at most 999 999 (either language\'s way of typing it)', () => {
    expect(chargeBodyOf({ label: '  ', amount: '40' })).toEqual({ problem: { key: 'owr.charge.problem.label' } })
    expect(chargeBodyOf({ label: 'x'.repeat(121), amount: '40' })).toEqual({ problem: { key: 'owr.charge.problem.long' } })
    // gh-s1-price-parse: '1.500' / '1,500' mean 1500 or 1.5 — refused with the words, never written as 1.50.
    for (const amount of ['', '0', '-5', 'abc', String(CHARGE_AMOUNT_MAX + 1), '1.500', '1,500']) expect(chargeBodyOf({ label: 'Rush fee', amount }), amount).toEqual({ problem: { key: 'owr.charge.problem.amount' } })
    expect(chargeBodyOf({ label: ' Rush fee ', amount: '40' })).toEqual({ label: 'Rush fee', amount: '40' })
    expect(chargeBodyOf({ label: 'Special logo', amount: '40,50' })).toEqual({ label: 'Special logo', amount: '40.50' })
    expect(chargeBodyOf({ label: 'Special logo', amount: '€ 999999' })).toEqual({ label: 'Special logo', amount: '999999' })
    expect(chargeBodyOf({ label: 'Rush fee', amount: '1.500,00' })).toEqual({ label: 'Rush fee', amount: '1500.00' })
  })
  it('the words, en + it', () => {
    expect(flow('en', 'owr.charge.problem.label')).toBe('Type what the charge is for.')
    expect(flow('en', 'owr.charge.problem.amount')).toBe('Type the amount of the charge: a number above 0, e.g. 1500 or 1,500.00. A discount is a lower price on the line.')
    expect(flow('en', 'owr.charge.add')).toBe('Add a charge')
    expect(flow('en', 'owr.charge.labelHint')).toBe('For example: rush fee')
    expect(flow('en', 'owr.charge.info')).toBe('Extra costs, like a rush fee or a special logo. Only people who see prices read the amounts.')
    expect(flow('it', 'owr.charge.add')).toBe('Aggiungi un costo')
  })
  it('the currency mark beside the amount is the order\'s', () => {
    expect(currencyMarkOf('EUR', 'en')).toBe('€')
    expect(currencyMarkOf('EUR', 'it')).toBe('€')
    expect(currencyMarkOf('not a code', 'en')).toBe('not a code')
  })
})

describe('G3: Lines › Charges draws the row (live)', () => {
  it('"For example: rush fee" · € · 0 · + Add a charge under the charges; the ⓘ says the design\'s words', () => {
    const out = html(createElement(LinesFoot, { order: noFees(), pieces: 12, prices: true, charges: null, totals: null, addCharge: ROW }))
    expect(out).toContain('No extra charge.')
    expect(out).toContain('placeholder="For example: rush fee"')
    expect(out).toContain('aria-label="What the charge is for"')
    expect(out).toContain('aria-label="The amount of the charge"')
    expect(out).toContain('€')
    expect(out).toContain('Add a charge')
    expect(out).toContain('fw-lt-chgadd')
  })
  it('WALL: no price grain → no row (and no amount); may not add → no row', () => {
    expect(html(createElement(LinesFoot, { order: noFees(), pieces: 12, prices: false, charges: null, totals: null, addCharge: ROW }))).not.toContain('Add a charge')
    expect(html(createElement(LinesFoot, { order: noFees(), pieces: 12, prices: true, charges: null, totals: null, addCharge: { ...ROW, may: false } }))).not.toContain('Add a charge')
  })
  it('the row\'s check says its words under it', () => {
    const out = html(createElement(LinesFoot, { order: noFees(), pieces: 12, prices: true, charges: null, totals: null, addCharge: { ...ROW, problem: { key: 'owr.charge.problem.label' } } }))
    expect(out).toContain('role="alert"')
    expect(out).toContain('Type what the charge is for.')
  })
})

describe('G3: a charge added on the order reads its own words', () => {
  it('chargesOf: a CHARGE line\'s label is its description; the quote\'s kinds have none', () => {
    expect(chargesOf(withCharge()).find((row) => row.id === 'charge-1')).toEqual({ id: 'charge-1', kind: 'CHARGE', forStyle: withCharge().lines[0]!.style?.code ?? null, amount: 4000, label: 'Rush fee' })
  })
  it('the row: "Rush fee" and its amount for a price reader — never "for <style>" or "billed once"; "from the quote" goes once it is live', () => {
    const priced = html(createElement(ChargesBlock, { order: withCharge(), reader: { prices: true, writes: true } as never, bare: true, fromQuote: false }))
    expect(priced).toContain('Rush fee')
    expect(priced).not.toContain('billed once')
    expect(priced).not.toContain('A charge changes from the quote')
    const sales = html(createElement(ChargesBlock, { order: withCharge(), reader: { prices: false, writes: true } as never, bare: true }))
    expect(sales).toContain('Rush fee')
    expect(sales).not.toContain('40')
    expect(sales).toContain('A charge changes from the quote')
  })
})

describe('G3: the command and the page', () => {
  it('POST …/charges { version, label, amount } with an idempotency key', async () => {
    const calls: { path: string; body: unknown; key: string | undefined }[] = []
    const api = {
      post: async (path: string, options: { body: unknown; idempotencyKey?: string }) => {
        calls.push({ path, body: options.body, key: options.idempotencyKey })
        return { orderId: 'o-1', version: 9, charge: { lineId: 'l-9', seq: 9, label: 'Rush fee', amount: 4000 } }
      },
    } as unknown as ApiClient
    await addOrderCharge(api, 'o-1', { version: 8, label: 'Rush fee', amount: '40' })
    expect(calls).toEqual([{ path: '/sales/orders/o-1/charges', body: { version: 8, label: 'Rush fee', amount: '40' }, key: expect.any(String) }])
  })
  it('the container holds the row (the one write, no notice: the charge appears); no view imports the hook', () => {
    const page = read('../../OrderRecord.tsx')
    expect(page).toContain('useAddCharge({ base: actsBase, order: ready, can, busy })')
    expect(page).toContain('addCharge: addCharge.model')
    expect(page).toContain('addCharge: addCharge.actions')
    expect(read('../../use-add-charge.ts')).toMatch(/return null\s*\n\s*\}, null\)/)
    for (const view of ['./ChargeAdd.tsx', './LinesLook.tsx', '../LinesTab.tsx']) expect(read(view), view).not.toContain('use-add-charge')
  })
})
