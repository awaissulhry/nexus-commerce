/** On a phone the list is cards: its cells are drawn without a table, also when the list is grouped. */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { cardFieldsOf } from '@/design-system/grid/card-list/cardListModel'
import type { ColDef } from '@/design-system/grid'
import { withContext } from '../_parts/cardContext'
import { waitingCols } from './cols'

const ask = (p: Partial<AdsTodayAsk> = {}): AdsTodayAsk => ({
  id: `${p.from ?? 'rule'}:${p.ref ?? 'r1'}`, from: 'rule', ref: 'r1', kind: 'bid', does: 'bid', channel: 'amazon', market: 'IT', currency: 'EUR', name: 'red lamp', match: 'EXACT', lane: null, campaign: { id: 'c1', name: 'Lamp exact' }, group: null, product: { id: 'p1', name: 'Lamp' }, portfolio: null,
  by: { kind: 'rule', id: 'u1', name: 'Too dear' }, why: null, checks: null, over: null, now: { unit: 'money', v: 50 }, next: { unit: 'money', v: 40 }, money: { cents: 600, way: 'less' }, numbers: { days: 14, views: 900, clicks: 31, spendCents: 1240, salesCents: 2400, orders: 2 }, goal: null, volume: null,
  askedAt: '2026-03-10T06:00:00Z', seenAt: null, strong: null, atOnce: false, set: null, noYes: null, own: true, lands: [], ...p,
})
const hands = { current: { textOf: () => undefined, onText: () => {}, toldOf: () => undefined } }

describe('the cells of a question on a phone', () => {
  for (const group of ['none', 'rule', 'campaign', 'kind'] as const) it(`grouped by ${group}: every cell can be drawn`, () => {
    const fields = cardFieldsOf(withContext(waitingCols(true, group) as unknown as ColDef<AdsTodayAsk>[], hands as never))
    for (const f of fields) expect(() => renderToStaticMarkup(createElement('div', null, f.draw(ask()))), f.id).not.toThrow()
  })
})
