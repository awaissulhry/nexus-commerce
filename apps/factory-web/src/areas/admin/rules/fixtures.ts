import { FACTORY_RULES, type RuleAnswer, type RuleId } from '@nexus/factory-domain/org/rules'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { RuleFact } from './api'
import { rowsOf } from './model'
import { RulesListView, type RulesListModel } from './view/RulesListView'

/** Settings › Rules with made-up answers: the usual ones, five of them changed by made-up people. */

const USUAL: Readonly<Record<RuleId, RuleAnswer>> = {
  quoteDiscount: '15', quoteMargin: null, quoteDays: 30, quoteDeposit: '30', quoteReminders: false, fittingReminders: false,
  cancelUntil: null, cancelDays: null, changeUntil: null, cancelFee: null, invoiceQuantity: '0.0000', invoicePrice: '0.0000', smallRest: null, costKeeper: false,
  returnDays: null, returnGoodsDays: null, returnFreight: null, returnFee: null,
  supplierReminders: false, supplierAnswerHours: null, supplierReminderDays: 1, paymentMail: false, moneyInMail: false,
  basketsAtPrint: true, tooMany: 'STRICT', stepSkipped: 'WARN', noSkill: 'WARN', scrapLimit: null, bundleSize: 10, oneShade: 'ORDER', hidePhoto: false, leatherMore: '2.00', bundleCodes: 'ONE_CODE', bundleStuck: 4, smallestRest: '10 DM2',
  whoReleases: 'WHEN_REQUIRED', whoLetsGo: false, stopAtFaults: false, checkUndo: 10, productStates: 0, materialMore: 'MAY_DIFFER', lockReport: true,
  backDays: null, adjustYes: null, lowStock: true, countYes: true, receiveYes: true, cutOff: null, carriedBy: 'CARRIER',
  morningRun: '05:00', planWeeks: 26, planDays: 2, planWeekly: 13, planEfficiency: '100.00', sizeRuns: 'ONE_GRID',
  earlyIn: true, lateMinutes: 0, overtimeSteps: 15, roundTimes: 0, closeOpenClock: null, fixedBreaks: true, smallestGroup: 3, standardPercent: 10, standardBundles: 5,
  leatherReport: 'SUPPLIER_REPORT_ACCEPTED',
}
const OTTO = { id: '0190f0e2-3333-7000-8000-000000000001', name: 'Otto Demo' }
const SAM = { id: '0190f0e2-3333-7000-8000-000000000002', name: 'Sam Esempio' }
const CHANGED: Partial<Record<RuleId, { readonly now: RuleAnswer; readonly by: typeof OTTO | null; readonly at: string | null }>> = {
  scrapLimit: { now: 3, by: OTTO, at: '2026-12-12T09:00:00.000Z' },
  noSkill: { now: 'STRICT', by: OTTO, at: '2026-12-22T08:00:00.000Z' },
  quoteDays: { now: 45, by: SAM, at: '2026-12-02T09:00:00.000Z' },
  backDays: { now: 0, by: SAM, at: '2026-11-20T09:00:00.000Z' },
  morningRun: { now: null, by: null, at: null },
}

export const demoFacts = (mayChange = true, changed: typeof CHANGED = CHANGED): RuleFact[] =>
  FACTORY_RULES.map(({ id }) => {
    const other = changed[id]
    const fact = { id, now: other ? other.now : USUAL[id], usual: USUAL[id], changed: other?.at != null, ...(other && !other.at ? { fromStart: true } : {}), changedAt: other?.at ?? null, changedBy: other?.by ?? null, mayChange, mayGoBack: mayChange && other?.at != null }
    if (id === 'quoteMargin') return { ...fact, margin: { nowPct: '20', usualPct: '20' } }
    if (id === 'smallRest') return { ...fact, mayChange: false, price: { now: 100, currency: 'EUR' }, changed: false, fromStart: true, mayGoBack: false }
    if (id === 'adjustYes') return { ...fact, cost: { now: 50_000, currency: 'EUR' }, changed: true, changedAt: '2026-12-01T09:00:00.000Z', changedBy: OTTO, mayGoBack: false }
    return fact
  })

const base: RulesListModel = { state: 'ready', prefix: '/w/DEMO', rows: rowsOf(demoFacts()), tab: 'making', show: 'all', query: '', sites: [], siteId: null, mayAudit: true, maySettings: true }

export const designScreen = defineDesignScreen<RulesListModel>({
  screen: 'SCR-165-rules',
  title: 'Settings › Rules',
  view: RulesListView,
  part: true,
  cases: [
    { id: 'rules-making', label: 'One tab', model: base, note: 'Question, answer now, usual answer, who changed it. "Change…" opens the card of today in a window.' },
    { id: 'rules-changed', label: 'Changed by us', model: { ...base, show: 'changed' }, note: 'Every rule that is not the usual one, over all tabs.' },
    { id: 'rules-back', label: 'One press gave the usual answer again; another was refused', model: { ...base, rows: rowsOf(demoFacts(true, Object.fromEntries(Object.entries(CHANGED).filter(([id]) => id !== 'noSkill')))), back: { undoable: new Set(['noSkill']), busy: null, problem: { id: 'scrapLimit', key: 'refused.changed' } } }, note: '"Undo" stands in the row until the page is left.' },
    { id: 'rules-why', label: 'A rule gets softer: the row asks why', model: { ...base, tab: 'stock', back: { undoable: new Set(), busy: null, problem: null, asks: { id: 'backDays', undo: false } } } },
    { id: 'rules-mine', label: 'Changed by me, this month', model: { ...base, show: 'changed', mine: true, month: true, monthStart: '2026-11-30T23:00:00.000Z', rows: rowsOf(demoFacts().map((fact) => (fact.id === 'quoteDays' ? { ...fact, changed: false, now: fact.usual, times: 2, changedAt: '2026-12-12T09:00:00.000Z', changedBy: OTTO, mineAt: '2026-12-12T09:00:00.000Z', mayGoBack: false } : fact.id === 'scrapLimit' ? { ...fact, times: 1, changedAt: '2026-12-14T09:00:00.000Z', changedBy: OTTO, mineAt: '2026-12-14T09:00:00.000Z' } : fact))) }, note: 'Also what was put back: "As usual · changed 2 times, last by …".' },
    { id: 'rules-find', label: 'Find a rule', model: { ...base, query: 'scrap' } },
    { id: 'rules-off', label: 'Found: of a part that is not used yet', model: { ...base, query: 'overtime', rows: rowsOf(demoFacts(true, {}), (part) => part !== 'clock') } },
    { id: 'rules-others', label: 'Other answers for some roles and carriers', model: { ...base, tab: 'selling', rows: rowsOf(demoFacts().map((fact) => (fact.id === 'quoteMargin' ? { ...fact, others: { of: 'roles' as const, count: 2 } } : fact))) } },
    { id: 'rules-technician', label: 'For a technician, unfolded', model: { ...base, tab: 'stock', technical: true } },
    { id: 'rules-papers', label: 'Papers, two sites', model: { ...base, tab: 'papers', sites: [{ id: 's1', name: 'Seed plant A1' }, { id: 's2', name: 'Seed plant A2' }], siteId: 's1' } },
    { id: 'rules-look', label: 'May look, not change', model: { ...base, tab: 'people', rows: rowsOf(demoFacts(false, {})), mayAudit: false } },
    { id: 'rules-none', label: 'Nothing changed', model: { ...base, show: 'changed', rows: rowsOf(demoFacts(true, {}).filter((fact) => fact.id !== 'adjustYes')) } },
    { id: 'rules-loading', label: 'Being read', model: { ...base, state: 'loading', rows: [] } },
    { id: 'rules-failed', label: 'Could not be read', model: { ...base, state: 'failed', rows: [] } },
  ],
})
