import { createElement } from 'react'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { MarginHandLine, OrderMargin, OrderMarginRow } from '../../../margins/api'
import { asSeenBy, canAs, DETAIL_1043, inShell, MARGINS, PREFIX, ROWS, SO_1043, TODAY, type Role } from '../../../margins/demo/fixtures'
import { CostsTabs, type CostsTab } from '../../top/CostsTop'
import { ByOrderView, type ByOrderModel } from '../view/ByOrderView'
import { CostPane, type CostPaneProps } from '../view/CostPane'
import { AddCostWindow, GoalWindow } from '../view/CostWindows'
import { GroupsView } from '../view/GroupsView'
import { toggled } from '../model'

/** Costs & margins. Every name, number and amount is made up. */
export const EXTRA: MarginHandLine = { id: '0190f0e2-1515-7000-8000-000000000001', kind: 'OTHER', amount: 20000, currency: 'EUR', reason: 'New pattern', by: 'Otto Verdi', at: '2026-10-30T08:00:00.000Z' }
/** 12,000.00 − 7,180.00 − sending 90.00 − the pattern 200.00 = 4,530.00 (37.8 %). */
export const WITH_EXTRA: OrderMargin = { ...DETAIL_1043, estimateCost: 747000, estimateMargin: 453000, estimateMarginPct: '37.7500', estimate: { ...DETAIL_1043.estimate, cost: 747000, margin: 453000, marginPct: '37.7500', freight: 9000, handCost: 20000 }, handLines: [EXTRA], target: { pct: '40', by: 'Otto Verdi', at: null } }
/** One product has no cost yet: no number for what we earn. */
export const UNKNOWN: OrderMargin = { ...DETAIL_1043, estimateCost: null, estimateMargin: null, estimateMarginPct: null, estimate: { ...DETAIL_1043.estimate, cost: null, parts: null, margin: null, marginPct: null }, lines: DETAIL_1043.lines.map((line, index) => (index === 1 ? { ...line, estimateCost: null } : line)) }
const LOSS: OrderMarginRow = { ...ROWS[3]!, order: { ...ROWS[3]!.order, id: '0190f0e2-1313-7000-8000-000000001029', number: 'SO-2026-1029' }, value: 84000, estimateCost: 90500, estimateMargin: -6500, estimateMarginPct: '-7.7381' }

interface Case {
  readonly role?: Role
  readonly model?: Partial<ByOrderModel>
  readonly side?: Partial<CostPaneProps>
  readonly window?: 'cost' | 'goal'
  readonly group?: boolean
}
const tabs = (tab: CostsTab) => createElement(WithMessages, { namespaces: ['finance-costs'], children: createElement(CostsTabs, { tab }) })
function CostsDesign({ model: item }: { model: Case }) {
  const role = item.role ?? 'finance'
  const can = canAs(role)
  if (item.group) return inShell('/finance/margins', createElement(GroupsView, { can, margins: asSeenBy(MARGINS, can), problem: null, top: tabs('group') }), role)
  const manage = role === 'finance' || role === 'owner'
  const pane = item.side ? createElement(WithMessages, { namespaces: ['finance-costs', 'finance-margins'], children: createElement(CostPane, { prefix: PREFIX, can: { ...can, add: manage, goal: manage }, problem: null, busy: false, ...item.side, detail: item.side.detail ? asSeenBy(item.side.detail, can) : null }) }) : null
  const page = createElement(ByOrderView, { model: { can, today: TODAY, term: '', query: '', open: item.side ? SO_1043 : null, rows: asSeenBy([...ROWS, LOSS], can), more: false, problem: null, updates: 0, ...item.model }, top: tabs('order'), side: pane })
  const window = item.window ? createElement(WithMessages, { namespaces: ['finance-costs'], children: item.window === 'cost' ? createElement(AddCostWindow, { number: 'SO-2026-1043', currency: 'EUR', busy: false, problem: null }) : createElement(GoalWindow, { number: 'SO-2026-1043', now: '40', floor: null, busy: false, problem: null }) }) : null
  return inShell('/finance/margins', createElement('div', null, page, window), role)
}

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-155C',
  title: 'Costs & margins: did we earn on it? One order from its price to that number',
  view: CostsDesign,
  cases: [
    { id: 'list', label: 'Finance · Every order: price, cost, what we earn', model: {} },
    { id: 'open', label: 'Finance · One order beside the list, with a cost added by hand', model: { side: { detail: WITH_EXTRA } } },
    { id: 'unknown', label: 'Finance · Not every cost is known: no number', model: { side: { detail: UNKNOWN } } },
    { id: 'closed', label: 'Finance · A finished order keeps its costs', model: { side: { detail: { ...WITH_EXTRA, order: { ...WITH_EXTRA.order, status: 'CLOSED' } } } } },
    { id: 'reading', label: 'Finance · The order is read', model: { side: { detail: null } } },
    { id: 'add', label: 'Finance · Add a cost', model: { side: { detail: DETAIL_1043 }, window: 'cost' } },
    { id: 'goal', label: 'Finance · The goal of this order', model: { side: { detail: DETAIL_1043 }, window: 'goal' } },
    { id: 'year', label: 'Finance · This year, below our goal', model: { model: { term: toggled(toggled('', 'year', TODAY), 'goal', TODAY), rows: ROWS.filter((row) => row.belowFloor) } } },
    { id: 'sales', label: 'Sales · price and percent, never a cost', model: { role: 'sales', side: { detail: WITH_EXTRA } } },
    { id: 'buyer', label: 'Buyer · costs, no price and no margin', model: { role: 'buyer' } },
    { id: 'group', label: 'Finance · By customer or product', model: { group: true } },
    { id: 'empty', label: 'Finance · No order has a cost yet', model: { model: { rows: [] } } },
    { id: 'none', label: 'Warehouse · not part of the access', model: { role: 'warehouse', model: { rows: null } } },
  ],
})
