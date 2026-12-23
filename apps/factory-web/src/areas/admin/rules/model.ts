import type { Part } from '@nexus/factory-domain/org/parts'
import { FACTORY_RULES, RULE_TABS, type FactoryRule, type RuleAnswer, type RuleId, type RuleTab } from '@nexus/factory-domain/org/rules'
import { currencyPlaces, formatDate, formatMoney, formatNumber } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import type { Translate } from '../../../lib/i18n/messages'
import { findAmong } from '../../../shell/palette/find-list'
import { findTexts } from '../../../shell/palette/find-words'
import { isApiError, issuePath } from '../../../lib/api/errors'
import type { RuleFact } from './api'

/** The page Rules: which rows stand where, and each answer in words. Pure. */

export const NS = 'rules-list'

/** How the answer of a rule is said: yes or no, a figure with its unit, words of its own, a text as it is. */
type Said = 'yesNo' | 'words' | 'text' | 'percent' | 'days' | 'hours' | 'minutes' | 'seconds' | 'weeks' | 'pieces' | 'people' | 'bundles' | 'states'

const SAID: Readonly<Record<RuleId, Said>> = {
  quoteDiscount: 'percent', quoteMargin: 'percent', quoteDays: 'days', quoteDeposit: 'percent', quoteReminders: 'yesNo', fittingReminders: 'yesNo',
  cancelUntil: 'words', cancelDays: 'days', changeUntil: 'words', cancelFee: 'percent', invoiceQuantity: 'percent', invoicePrice: 'percent', smallRest: 'text', costKeeper: 'yesNo',
  returnDays: 'days', returnGoodsDays: 'days', returnFreight: 'words', returnFee: 'percent',
  supplierReminders: 'yesNo', supplierAnswerHours: 'hours', supplierReminderDays: 'days',
  paymentMail: 'yesNo', moneyInMail: 'yesNo',
  basketsAtPrint: 'yesNo', tooMany: 'words', stepSkipped: 'words', noSkill: 'words', scrapLimit: 'pieces', bundleSize: 'pieces', oneShade: 'words', hidePhoto: 'yesNo', leatherMore: 'percent',
  bundleCodes: 'words', bundleStuck: 'hours', smallestRest: 'text',
  whoReleases: 'words', whoLetsGo: 'words', stopAtFaults: 'yesNo', checkUndo: 'seconds',
  productStates: 'states', materialMore: 'words', lockReport: 'yesNo',
  backDays: 'days', adjustYes: 'text', lowStock: 'yesNo', countYes: 'words', receiveYes: 'words',
  cutOff: 'text', carriedBy: 'words',
  morningRun: 'text', planWeeks: 'weeks', planDays: 'weeks', planWeekly: 'weeks', planEfficiency: 'percent', sizeRuns: 'words',
  earlyIn: 'words', lateMinutes: 'minutes', overtimeSteps: 'minutes', roundTimes: 'minutes', closeOpenClock: 'minutes', fixedBreaks: 'yesNo',
  smallestGroup: 'people', standardPercent: 'percent', standardBundles: 'bundles',
  leatherReport: 'words',
}
/** Which rules have words of their own for "nothing set", and for the figure 0. */
export const NOTHING: ReadonlySet<RuleId> = new Set(['quoteDeposit', 'returnFee', 'supplierAnswerHours', 'scrapLimit', 'backDays', 'adjustYes', 'cutOff', 'morningRun', 'closeOpenClock', 'cancelUntil', 'cancelDays', 'changeUntil', 'cancelFee', 'smallRest'])
export const ZERO: ReadonlySet<RuleId> = new Set(['lateMinutes', 'roundTimes', 'checkUndo', 'productStates', 'backDays', 'invoiceQuantity', 'invoicePrice'])

export function answerWords(id: RuleId, value: RuleAnswer, t: Translate, locale: Locale): string {
  if (value === null) return t(NOTHING.has(id) ? `none.${id}` : 'none.any')
  const said = SAID[id]
  if (Number(value) === 0 && ZERO.has(id)) return t(`zero.${id}`)
  if (said === 'yesNo') return t(value === true ? 'yes' : 'no')
  if (said === 'words') return t(`is.${id}.${String(value)}`)
  if (said === 'text') return id === 'smallestRest' ? String(value).replace('DM2', 'dm²').replace('M2', 'm²') : String(value)
  if (said === 'percent') return t('unit.percent', { value: formatNumber(Number(value), locale, { maximumFractionDigits: 2 }) })
  return t(`unit.${said}`, { count: Number(value) })
}

/** The answer now and the usual one of a rule; a rule about money says its amount. */
export function answersOf(fact: RuleFact, t: Translate, locale: Locale): { readonly now: string; readonly usual: string } {
  if (fact.cost) {
    const { now, currency } = fact.cost
    return { now: now == null ? t(`none.${fact.id}`) : t('above', { amount: formatMoney(now / 10 ** currencyPlaces(currency ?? 'EUR'), currency ?? 'EUR', locale) }), usual: t(`none.${fact.id}`) }
  }
  if (fact.price) {
    const { now, currency } = fact.price
    return { now: now == null ? t(`none.${fact.id}`) : t('upTo', { amount: formatMoney(now / 10 ** currencyPlaces(currency ?? 'EUR'), currency ?? 'EUR', locale) }), usual: t(`none.${fact.id}`) }
  }
  if (fact.margin) return { now: answerWords(fact.id, fact.margin.nowPct ?? null, t, locale), usual: answerWords(fact.id, fact.margin.usualPct ?? null, t, locale) }
  return { now: answerWords(fact.id, fact.now, t, locale), usual: answerWords(fact.id, fact.usual, t, locale) }
}

/** What the list says under "Changed": who and when, how often it was changed and put back, or that nobody ever did. */
export function historyOf(fact: Pick<RuleFact, 'changed' | 'fromStart' | 'times' | 'changedAt' | 'changedBy'>, t: Translate, locale: Locale): string {
  const times = fact.times ?? 0
  const last = fact.changedAt ? { name: fact.changedBy?.name ?? t('someone'), day: dayOf(fact.changedAt, locale) } : null
  if (fact.changed) return last ? (times > 1 ? t('byTimes', { ...last, count: times }) : t('by', last)) : t('someone')
  if (fact.fromStart) return t('fromStart')
  return last && times > 0 ? t('putBack', { ...last, count: times }) : t('never')
}

/** The rule's own part refused because it gets softer and nobody said why (body/reason). */
export const asksWords = (error: unknown): boolean => isApiError(error) && error.issues.some((issue) => /(^|[./])reason$/.test(issuePath(issue)))

export const dayOf = (at: string, locale: Locale): string => formatDate(at, { locale })

// ---- what stands where ------------------------------------------------------------------------------------------------------------------

export type Show = 'all' | 'changed'
/** Under "Changed by us": only what I changed, only since the first of this month; both also show what was put back. */
export interface ChangedOnly {
  readonly mine: boolean
  /** The first moment of this month where the factory is; null: any time. */
  readonly since: string | null
}
export const changedRows = (rows: readonly RuleRow[], { mine, since }: ChangedOnly): RuleRow[] =>
  rows.filter((row) => {
    if (!mine && since === null) return row.changed
    const at = mine ? row.mineAt : row.changedAt
    return at != null && (since === null || at >= since)
  })
export interface RuleRow extends RuleFact {
  readonly tab: RuleTab
  readonly technical: boolean
  /** It belongs to a part of the app the company does not use yet: no tab shows it, "Find a rule…" and its address do, and say so. */
  readonly off?: Part
}
export interface RuleGroup {
  /** The group's heading (`group.<id>`), or in "Changed by us" the tab's (`tab.<id>`). */
  readonly key: string
  readonly rows: readonly RuleRow[]
}

const PLACE = new Map<string, FactoryRule>(FACTORY_RULES.map((rule) => [rule.id, rule]))
/** The rules of this person; one of a part the company does not use is marked `off`, unless somebody changed it. */
export const rowsOf = (facts: readonly RuleFact[], uses: (part: Part) => boolean = () => true): RuleRow[] =>
  facts.flatMap((fact) => {
    const place = PLACE.get(fact.id)
    return place ? [{ ...fact, tab: place.tab, technical: place.technical === true, ...(place.part && !uses(place.part) && !fact.changed ? { off: place.part } : {}) }] : []
  })

/** The tabs with something in them for this person, with how many rules each has. */
export const tabsOf = (rows: readonly RuleRow[]): { readonly id: RuleTab; readonly count: number }[] => RULE_TABS.map((id) => ({ id, count: rows.filter((row) => row.tab === id && !row.off).length })).filter((tab) => tab.count > 0)

export interface Shown {
  readonly groups: readonly RuleGroup[]
  /** The rules few people ask for, folded at the end of a tab. */
  readonly technical: readonly RuleRow[]
}

/** What the page draws: one tab by its groups; every changed rule by its tab; or what "Find a rule…" finds, over all tabs. */
export function shownOf(rows: readonly RuleRow[], view: { readonly tab: RuleTab; readonly show: Show; readonly query: string; readonly only?: ChangedOnly }, find: Translate): Shown {
  const byTab = (list: readonly RuleRow[]): Shown => ({ groups: RULE_TABS.map((tab) => ({ key: `tab.${tab}`, rows: list.filter((row) => row.tab === tab) })).filter((group) => group.rows.length > 0), technical: [] })
  const asked = view.show === 'changed' ? changedRows(rows, view.only ?? { mine: false, since: null }) : rows
  if (view.query.trim() !== '') return byTab(findAmong(view.query, asked, (row) => findTexts({ id: row.id, kind: 'setting', place: 'rules' }, find)))
  if (view.show === 'changed') return byTab(asked)
  const here = rows.filter((row) => row.tab === view.tab && !row.off)
  const plain = here.filter((row) => !row.technical)
  const groups = [...new Set(plain.map((row) => PLACE.get(row.id)!.group))].map((group) => ({ key: `group.${group}`, rows: plain.filter((row) => PLACE.get(row.id)!.group === group) }))
  return { groups, technical: here.filter((row) => row.technical) }
}

/** What nobody can change, said at the end of each tab. */
export const ALWAYS = ['brands', 'ownAsk', 'numbers'] as const

export const tabOfRule = (id: RuleId): RuleTab => PLACE.get(id)!.tab
