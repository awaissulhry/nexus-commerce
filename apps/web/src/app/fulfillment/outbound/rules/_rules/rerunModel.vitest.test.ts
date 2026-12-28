import { describe, expect, it } from 'vitest'
import { firstTicks, rerunBody, rerunButton, rerunChanges, rerunKey, rerunLeft, rerunSummary, rerunWhy, type RerunRow } from './rerunModel'

const place = { carrierCode: 'SENDCLOUD', serviceCode: null, serviceName: null, warehouse: { id: 'w1', code: 'IT-N' }, extras: null }
const row = (over: Partial<RerunRow> = {}): RerunRow => ({
  shipmentId: 's1', version: 3, orderId: 'o1', orderRef: 'TEST-1', channel: 'EBAY', marketplace: 'IT', status: 'DRAFT', from: place, to: { ...place, serviceCode: 'Test GLS' }, rule: 'GLS for eBay', warehouseWhy: null, ...over,
})

describe('re-run on open shipments', () => {
  it('names only what changes', () => {
    expect(rerunChanges(row())).toEqual([{ label: 'Service', from: 'Sendcloud, the cheapest service', to: 'Sendcloud · Test GLS' }])
    expect(rerunChanges(row({ to: { ...place, warehouse: { id: 'w2', code: 'IT-S' }, extras: { signature: true, insuredCents: 45_000, rule: 'R' } } }))).toEqual([
      { label: 'Warehouse', from: 'IT-N', to: 'IT-S' }, { label: 'Extras', from: 'nothing extra', to: 'signature, insured up to €450' },
    ])
  })
  it('says why: the rule, the routing, and that a hold is not part of it', () => {
    expect(rerunWhy(row())).toBe('Rule “GLS for eBay”')
    expect(rerunWhy(row({ rule: null }))).toBe('No rule matches it now: the default carrier')
    expect(rerunWhy(row({ to: { ...place, warehouse: { id: 'w2', code: 'IT-S' } }, warehouseWhy: { method: 'hold', rule: null } }))).toBe('Its stock is held there')
    expect(rerunWhy(row({ alsoHolds: true }))).toContain('a re-run holds nothing')
  })
  it('an order that a person must look at first starts without its tick, and only ticked rows are sent as they were seen', () => {
    const rows = [row(), row({ shipmentId: 's2', askFirst: 'Check this buyer before you ship' })]
    const ticked = firstTicks(rows)
    expect([...ticked]).toEqual(['s1'])
    expect(rerunBody(rows, ticked)).toEqual({ items: [{ shipmentId: 's1', version: 3, to: { carrierCode: 'SENDCLOUD', serviceCode: 'Test GLS', warehouseId: 'w1', extras: null } }] })
    expect(rerunKey(rows, ticked)).toBe('rules-rerun:s1@3')
    expect(rerunButton(1)).toBe('Change 1 shipment')
  })
  it('counts what was looked at and what is left alone', () => {
    expect(rerunSummary({ rows: [row()], looked: 12, same: 11, left: { byHand: 2, ownCourier: 1, held: 0 }, more: false })).toEqual([
      '12 open shipments were looked at. 1 would change, 11 stay as they are.', 'Left alone: 2 with a service that a person chose, 1 with your own courier.',
    ])
    expect(rerunSummary({ rows: [], looked: 0, same: 0, left: { byHand: 0, ownCourier: 0, held: 0 }, more: false })).toEqual(['No open shipment waits for a label.'])
    expect(rerunLeft([row()], { changed: [], skipped: [{ shipmentId: 's1', reason: 'It changed.' }] })).toEqual([{ id: 's1', ref: 'TEST-1', reason: 'It changed.' }])
  })
})
