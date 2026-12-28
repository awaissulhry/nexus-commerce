/**
 * The writes of a repair, as steps of the Ad Manager (`campaigns/_manager/send.ts`): the same routes, limits, questions, Stop and way
 * back as a change made there. Pure (`alert.vitest.test.ts`).
 */
import type { AdsTodayAlert, AdsTodayAlertLine, AdsTodayChoice } from '@nexus/shared/ads-today'
import { unitsOf } from '../campaigns/_manager/format'
import { keywordWords } from '../campaigns/_manager/levels'
import type { Req, Step } from '../campaigns/_manager/changes'
import { HELD } from '../_parts/stopTime'
import { valueWords } from '../_today/values'

const A = '/api/advertising', E = '/api/ebay-ads', REASON = 'Repair of an alert'
const id = encodeURIComponent, amount = (l: AdsTodayAlertLine, k: 'now' | 'next') => (typeof l[k]?.v === 'number' ? (l[k]!.v as number) : 0)
const post = (path: string, body: Record<string, unknown>): Req => ({ method: 'POST', path, body })

export function stepsOf(a: AdsTodayAlert, c: AdsTodayChoice, lines: readonly AdsTodayAlertLine[] = c.lines): Step[] {
  const shop = a.channel === 'ebay' ? 'EBAY' : 'AMAZON', units = unitsOf(a.currency ?? 'EUR')
  const step = (l: AdsTodayAlertLine, kind: Step['kind'], req: Req, more: Partial<Step> = {}): Step => ({ id: `${a.id}:${c.repair}:${l.id}`, kind, line: { key: l.id, id: l.id, name: keywordWords(l.name), channel: shop, currency: a.currency }, now: valueWords(l.now, a.currency), next: valueWords(l.next, a.currency), to: 'shop', req, ...more })
  const low = (l: AdsTodayAlertLine, kind: 'suppress' | 'restore') => post(`${A}/budget-manager/scenario/commit`, { changes: [{ entityType: 'campaign', entityId: l.id, kind }] })
  return lines.flatMap((l): Step[] => {
    switch (c.repair) {
      case 'budget_more': case 'budget_down': return [step(l, 'budget', { method: 'PATCH', path: `${A}/campaigns/${id(l.id)}`, body: { dailyBudget: amount(l, 'next') / units, expectedDailyBudget: amount(l, 'now') / units, ...HELD, reason: REASON } })]
      case 'bids_down': {
        if (a.channel === 'amazon') return [step(l, 'bid', post(`${A}/ad-targets/bulk-bid`, { entries: [{ adTargetId: l.id, bidCents: amount(l, 'next') }], ...HELD, reason: REASON }), { many: 'bids' })]
        const rate = (v: number) => post(`${E}/campaigns/${id(l.campaign!.id)}/ad-rates`, { items: [{ listingId: l.id, ratePct: v }] })
        return l.campaign ? [step(l, 'rate', rate(amount(l, 'next')), { back: rate(amount(l, 'now')) })] : []
      }
      case 'bids_low': return [step(l, 'onoff', low(l, 'suppress'), { many: 'suppress', stops: true, back: low(l, 'restore') })]
      case 'give_back': return [step(l, 'onoff', low(l, 'restore'), { many: 'restore', back: low(l, 'suppress') })]
      case 'month_more': { const plan = (cents: number) => post(`${A}/budget-manager/plans`, { id: a.facts.planId, monthlyBudgetCents: cents }); return a.facts.planId ? [step(l, 'budget', plan(amount(l, 'next')), { to: 'nexus', back: plan(amount(l, 'now')) })] : [] }
      case 'drift_back': case 'drift_keep': {
        const [campaignId, kind, listingId] = l.id.split('|')
        return [step(l, 'rate', post(`${E}/reconciliation/repair`, { campaignId, kind, ...(listingId ? { listingId } : {}), action: c.repair === 'drift_back' ? 'reapply' : 'accept' }), c.repair === 'drift_keep' ? { to: 'nexus' } : {})]
      }
      default: return []
    }
  })
}
