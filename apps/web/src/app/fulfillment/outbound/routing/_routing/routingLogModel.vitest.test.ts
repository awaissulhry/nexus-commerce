/**
 * Outbound › Warehouse routing › Log — the pure model (board O32bRoutingLog, drawn as its "Planned" half).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MethodTag } from './RoutingParts'
import {
  LOG_FOOT_NOTE, LOG_KEY_HINTS, METHOD_OPTIONS, flowNodes, flowWords, logTabCount, methodParam, withMethod, MORE_FILTERS_HELD, emptyWords, filterRows, logCountWords, logMethodOf, logRows, tabForKey, tabOf, withTab,
  type LogDecision,
} from './routingLogModel'
import { KEY_HINTS, type RoutingRule, type Warehouse } from './routingModel'

const MAIN: Warehouse = { id: 'wh_c41e9a07', code: 'IT-MAIN', name: 'Riccione main warehouse', isDefault: true }
const NORD: Warehouse = { id: 'wh_5b2d8e13', code: 'IT-NORD', name: 'North warehouse', isDefault: false }
const ITALY: RoutingRule = { id: 'rr_7f2a91d0', name: 'Italy orders → IT-MAIN', priority: 10, channel: null, marketplace: null, shippingCountry: 'IT', warehouseId: MAIN.id, isActive: true, notes: null }

const decision = (over: Partial<LogDecision>): LogDecision => ({
  id: 'd1', orderId: 'ord_000000001234', warehouseId: MAIN.id, method: 'rule', ruleId: ITALY.id, scoreSummary: null,
  createdAt: '2026-12-09T06:02:00.000Z',
  order: { channel: 'EBAY', marketplace: 'IT', channelOrderId: '12-34567-89012', customerName: 'Carla Esposito', shipsTo: 'IT' },
  ...over,
})

describe('the tab in the address', () => {
  it('?tab=log is the Log tab; anything else is Rules', () => {
    expect(tabOf('tab=log')).toBe('log')
    expect(tabOf('')).toBe('rules')
    expect(tabOf('tab=rules')).toBe('rules')
    expect(tabOf(new URLSearchParams('order=o1&tab=log'))).toBe('log')
  })
  it('withTab keeps the other keys; Rules drops the key', () => {
    expect(withTab('order=o1', 'log')).toBe('order=o1&tab=log')
    expect(withTab('?tab=log&order=o1', 'rules')).toBe('order=o1')
    expect(withTab('tab=log&method=scored', 'rules')).toBe('')
  })
  it('?method= keeps the filter: a known method, else all', () => {
    expect(methodParam('tab=log&method=scored')).toBe('scored')
    expect(methodParam('method=toString')).toBe('')
    expect(methodParam('method=junk')).toBe('')
    expect(withMethod('tab=log', 'fallback')).toBe('tab=log&method=fallback')
    expect(withMethod('tab=log&method=fallback', '')).toBe('tab=log')
  })
  it('the Log tab counts the rows read, and none when the read is full (there may be more)', () => {
    expect(logTabCount(3)).toBe(3)
    expect(logTabCount(0)).toBe(0)
    expect(logTabCount(50)).toBeNull()
    expect(logTabCount(null)).toBeNull()
    expect(LOG_FOOT_NOTE).toBe('A decision is saved each time a shipment is created.')
  })
  it('1 and 2 pick a tab; the info icon lists them on both tabs', () => {
    expect(tabForKey('1')).toBe('rules')
    expect(tabForKey('2')).toBe('log')
    expect(tabForKey('3')).toBeNull()
    expect(KEY_HINTS).toContainEqual({ keyLabel: '1–2', label: 'Tabs' })
    expect(LOG_KEY_HINTS).toContainEqual({ keyLabel: '1–2', label: 'Tabs' })
  })
})

describe('log rows: names joined here', () => {
  it('a rule match names the rule and the warehouse; the order is its channel number, channel + market · buyer under it', () => {
    const [r] = logRows([decision({})], [ITALY], [MAIN, NORD])
    expect(r).toMatchObject({
      order: '12-34567-89012', orderSub: 'eBay IT · Carla Esposito', shipsTo: 'IT', methodWord: 'Rule match', methodTone: 'info',
      warehouse: 'IT-MAIN · Riccione main warehouse', rule: 'Italy orders → IT-MAIN', scores: '—',
    })
    expect(r!.at).toMatch(/Dec/)
  })

  it('a rule deleted since shows its id; the log\'s own name is used when the rules read does not have it', () => {
    expect(logRows([decision({ ruleId: 'rr_gone0000a1b2c3d4', ruleName: null })], [], [MAIN])[0]!.rule).toBe('Rule …a1b2c3d4 (deleted)')
    expect(logRows([decision({ ruleId: 'rr_x', ruleName: 'Old name' })], [], [MAIN])[0]!.rule).toBe('Old name')
    // The Rules read is the newer name.
    expect(logRows([decision({ ruleName: 'Old name' })], [ITALY], [MAIN])[0]!.rule).toBe('Italy orders → IT-MAIN')
  })

  it('scored: no rule, the scores per warehouse by code, highest first', () => {
    const [r] = logRows([decision({
      method: 'scored', ruleId: null,
      scoreSummary: { [NORD.id]: { proximityScore: 0, stockScore: 0, total: 0 }, [MAIN.id]: { proximityScore: 10, stockScore: 1, total: 11 } },
    })], [], [MAIN, NORD])
    expect(r).toMatchObject({ methodWord: 'Scored', rule: 'No rule; best score', scores: 'IT-MAIN 11 · IT-NORD 0' })
    // Board O32b: the chosen warehouse's two parts and the words under the bar.
    expect(r!.score).toEqual({ country: 10, def: 1, total: 11, words: '11 = 10 country + 1 default · IT-NORD 0' })
    expect(logRows([decision({})], [ITALY], [MAIN])[0]!.score).toBeNull()
  })

  it('scores name a warehouse the Rules read lacks from the log\'s own list (no id tails)', () => {
    const [r] = logRows([decision({
      method: 'scored', ruleId: null, warehouseId: MAIN.id,
      scoreSummary: { [MAIN.id]: { proximityScore: 0, stockScore: 1, total: 1 }, wh_other: { proximityScore: 0, stockScore: 0, total: 0 } },
    })], [], [], [{ id: MAIN.id, code: 'IT-MAIN', name: 'Riccione main warehouse' }, { id: 'wh_other', code: 'IT-NORD', name: 'North warehouse' }])
    expect(r).toMatchObject({ warehouse: 'IT-MAIN · Riccione main warehouse', scores: 'IT-MAIN 1 · IT-NORD 0' })
    expect(r!.score!.words).toBe('1 = 0 country + 1 default · IT-NORD 0')
  })

  it('a warehouse not in the rules read: the log\'s code and name, else its id; none → None', () => {
    expect(logRows([decision({ warehouseId: 'wh_old', warehouseCode: 'IT-OLD', warehouseName: 'Old one' })], [ITALY], [MAIN])[0]!.warehouse).toBe('IT-OLD · Old one')
    expect(logRows([decision({ warehouseId: 'wh_gone00ffeeddcc' })], [ITALY], [MAIN])[0]!.warehouse).toBe('Warehouse …ffeeddcc')
    expect(logRows([decision({ warehouseId: null, method: 'none', ruleId: null })], [], [MAIN])[0]).toMatchObject({ warehouse: 'None', rule: '—', methodWord: 'No warehouse', methodTone: 'danger' })
  })

  it('an order the log cannot name: the id tail, no sub', () => {
    expect(logRows([decision({ order: null })], [ITALY], [MAIN])[0]).toMatchObject({ order: '…00001234', orderSub: '', shipsTo: '—' })
  })
})

describe('tiles, filter, counts', () => {
  const rows = logRows([
    decision({ id: 'a' }),
    decision({ id: 'b', method: 'scored', ruleId: null }),
    decision({ id: 'c', method: 'scored', ruleId: null }),
    decision({ id: 'd', method: 'hold', ruleId: null }),
  ], [ITALY], [MAIN])

  it('the flow (boards O32 / O32b): each step\'s count in the rows read; Held stock "not logged yet" while none', () => {
    expect(flowNodes(rows, 2).map((n) => [n.label, n.value, n.sub ?? ''])).toEqual([
      ['Held stock', 1, ''], ['Rule', 1, '2 rules on'], ['Score', 2, '+10 country · +1 default'],
      ['Shared stock', 0, ''], ['Fallback', 0, ''], ['No warehouse', 0, 'nothing could ship it'],
    ])
    const noHold = flowNodes(rows.filter((r) => r.method !== 'hold'), 1)
    expect(noHold[0]).toMatchObject({ value: null, sub: 'not logged yet' })
    expect(noHold[1]!.sub).toBe('1 rule on')
    // Before the read, or nothing logged: "—" everywhere.
    expect(flowNodes(null, null).map((n) => n.value)).toEqual([null, null, null, null, null, null])
    expect(flowNodes([], 2).map((n) => n.value)).toEqual([null, null, null, null, null, null])
    expect(flowWords(12)).toBe('in the last 12 decisions (the log keeps 50) · click a step to see its decisions')
    expect(flowWords(1)).toBe('in the last 1 decision (the log keeps 50) · click a step to see its decisions')
    expect(flowWords(0)).toBe('no decisions logged yet, so no counts')
    expect(flowWords(null)).toBe('reading the last decisions…')
  })
  it('a method filters in place; "" shows all', () => {
    expect(filterRows(rows, 'scored').map((r) => r.id)).toEqual(['b', 'c'])
    expect(filterRows(rows, '')).toHaveLength(4)
  })
  it('the select offers Any way, the five, then the kinds a shipment choice saves', () => {
    expect(METHOD_OPTIONS.map((o) => o.label)).toEqual(['Any way', 'Rule match', 'Scored', 'Shared stock', 'Fallback', 'No warehouse', 'Held stock', 'Chosen by hand', 'Default warehouse'])
    expect(logMethodOf('mystery')).toEqual({ word: 'mystery', tone: 'neutral' })
  })
  it('count and empty words', () => {
    expect(logCountWords(2, 4)).toBe('2 of the last 4 decisions')
    expect(logCountWords(0, 0)).toBe('No decisions logged')
    expect(logCountWords(12, 12)).toBe('12 decisions')
    expect(logCountWords(1, 1)).toBe('1 decision')
    expect(emptyWords(0).title).toBe('No routing decisions yet')
    expect(emptyWords(3).title).toBe('No decision of this kind')
    expect(MORE_FILTERS_HELD).toBe('Coming later: more filters. Today: by method only.')
  })
  it('the method tag (markup)', () => {
    expect(renderToStaticMarkup(createElement(MethodTag, { method: 'fallback' }))).toMatch(/nds-tag warning[^>]*>Fallback</)
  })
})
