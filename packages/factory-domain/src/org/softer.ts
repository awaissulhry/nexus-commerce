import { floorsOf, lowersAFloor } from '../sales/price-waterfall/rules'
import { QUOTE_RULE_DEFAULTS } from '../sales/quotes/rules'
import { answerAt, sameAnswer, valueAt, type RuleAnswer, type RuleId } from './rules'

/**
 * The rules of law, of safety and of money, and what "softer" means for each: an answer that lets more through than the one before. The Owner
 * is told of it (apps/factory-api platform/admin/rules/softer.ts); a stricter answer is nobody's news. What a rule means stays with its part.
 */

/** The settings rows these rules stand in. */
export const RULE_TABLES = ['SalesSettings', 'PayablesSettings', 'PurchasingSettings', 'ReceivablesSettings', 'CostingSettings', 'InventorySettings', 'QualitySettings', 'PeopleSettings', 'ProductionSettings', 'PlantSettings'] as const
export type RuleTable = (typeof RULE_TABLES)[number]

export interface WatchedRule {
  readonly id: RuleId
  readonly table: RuleTable
  readonly path: string
  /** Its name in the history, where that is not the column's. */
  readonly written?: string
  /** A higher figure lets more through, a lower one does, or the answers in their order from strict to soft. */
  readonly softer: 'higher' | 'lower' | readonly RuleAnswer[]
  /** What holds while nobody gave an answer. */
  readonly usual: RuleAnswer
  /** "Nothing set" is no limit at all (absent: it is nothing, 0). */
  readonly unlimited?: true
  /** An empty value follows the group's, though the rest of the row holds whole. */
  readonly follows?: true
}

/** Part of a rule with a sentence of its own on the bell, and the rule of the list it opens. */
export const NEWS_OF_A_PART = Object.freeze({ quoteMarginRole: 'quoteMargin', figureRoles: 'smallestGroup' } as const satisfies Record<string, RuleId>)
export type SofterNews = RuleId | keyof typeof NEWS_OF_A_PART
export const ruleOfNews = (news: SofterNews): RuleId => (NEWS_OF_A_PART as Partial<Record<SofterNews, RuleId>>)[news] ?? (news as RuleId)

export const WATCHED_RULES: readonly WatchedRule[] = Object.freeze([
  { id: 'quoteDiscount', table: 'SalesSettings', path: 'discountLimitPct', softer: 'higher', usual: QUOTE_RULE_DEFAULTS.discountLimitPct },
  { id: 'quoteMargin', table: 'SalesSettings', path: 'marginFloorPct', softer: 'lower', usual: QUOTE_RULE_DEFAULTS.marginFloorPct },
  { id: 'quoteDeposit', table: 'SalesSettings', path: 'defaultDepositPct', softer: 'lower', usual: QUOTE_RULE_DEFAULTS.defaultDepositPct },
  { id: 'cancelFee', table: 'SalesSettings', path: 'cancelFeePct', softer: 'lower', usual: null },
  { id: 'returnFee', table: 'SalesSettings', path: 'returnRestockingFeePct', written: 'restockingFeePct', softer: 'lower', usual: null, follows: true },
  { id: 'invoiceQuantity', table: 'PayablesSettings', path: 'quantityTolerancePct', softer: 'higher', usual: '0' },
  { id: 'invoicePrice', table: 'PayablesSettings', path: 'priceTolerancePct', softer: 'higher', usual: '0' },
  { id: 'invoicePrice', table: 'PayablesSettings', path: 'differenceToleranceAmount', softer: 'higher', usual: null },
  { id: 'leatherMore', table: 'PurchasingSettings', path: 'leatherAreaTolerancePct', softer: 'higher', usual: '2' },
  { id: 'smallRest', table: 'ReceivablesSettings', path: 'writeOffToleranceAmount', softer: 'higher', usual: null },
  { id: 'costKeeper', table: 'CostingSettings', path: 'oneKeeperAllowed', softer: [false, true], usual: false },
  { id: 'backDays', table: 'InventorySettings', path: 'backDatingDays', softer: 'higher', usual: null, unlimited: true },
  { id: 'adjustYes', table: 'InventorySettings', path: 'adjustmentApprovalAmount', softer: 'higher', usual: null, unlimited: true },
  { id: 'countYes', table: 'InventorySettings', path: 'counterNotApprover', softer: [true, false], usual: true },
  { id: 'receiveYes', table: 'InventorySettings', path: 'receiverNotMatcher', softer: [true, false], usual: true },
  { id: 'whoReleases', table: 'QualitySettings', path: 'releaseFourEyes', softer: ['ALWAYS', 'WHEN_REQUIRED'], usual: 'WHEN_REQUIRED' },
  { id: 'whoLetsGo', table: 'QualitySettings', path: 'placerMayRelease', softer: [false, true], usual: false },
  { id: 'leatherReport', table: 'QualitySettings', path: 'crViEvidenceRule', softer: ['LOT_REPORT_REQUIRED', 'SUPPLIER_REPORT_ACCEPTED'], usual: 'SUPPLIER_REPORT_ACCEPTED' },
  { id: 'smallestGroup', table: 'PeopleSettings', path: 'minimumGroupSize', softer: 'lower', usual: 3 },
  { id: 'noSkill', table: 'ProductionSettings', path: 'qualificationRule', softer: ['STRICT', 'WARN', 'FREE'], usual: 'WARN' },
  { id: 'lockReport', table: 'PlantSettings', path: 'hazardReportOnLock', softer: [true, false], usual: true },
])

/** In these rows a company's own row holds whole, also where a value is empty; in the others an empty value follows the group's. */
const WHOLE: ReadonlySet<string> = new Set<RuleTable>(['SalesSettings'])

function isSofter(rule: WatchedRule, after: RuleAnswer, before: RuleAnswer): boolean {
  if (sameAnswer(after, before)) return false
  if (typeof rule.softer !== 'string') {
    const [now, was] = [rule.softer.findIndex((answer) => sameAnswer(answer, after)), rule.softer.findIndex((answer) => sameAnswer(answer, before))]
    return now >= 0 && was >= 0 && now > was
  }
  const figure = (value: RuleAnswer): number => (value === null ? (rule.unlimited ? Number.POSITIVE_INFINITY : 0) : Number(value))
  return rule.softer === 'higher' ? figure(after) > figure(before) : figure(after) < figure(before)
}

const list = (row: unknown, path: string): readonly string[] | null => {
  const value = valueAt(row, path)
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : null
}

/** What got softer in a list or in a figure for each role: more than one answer stands there. */
function softerParts(change: Change, group: unknown, row: unknown): SofterNews[] {
  const [before, after] = [(path: string) => list(change.before, path), (path: string) => list(change.after, path)]
  if (change.recordType === 'SalesSettings' && valueAt(change.after, 'marginFloorByRole') !== undefined) {
    // The roles' floors of the group hold while the company has none; a role without one is held to the company's own.
    const inForce = (own: unknown) => floorsOf(valueAt(own, 'marginFloorByRole')) ?? floorsOf(valueAt(group, 'marginFloorByRole'))
    const company = answerAt(row, ['marginFloorPct'])
    if (lowersAFloor(inForce(change.before), inForce(change.after), String(company ?? QUOTE_RULE_DEFAULTS.marginFloorPct))) return ['quoteMarginRole']
  }
  if (change.recordType === 'QualitySettings') {
    // Who releases and who lets go are judged on their own card with all it knows; it writes what it found.
    const found = after('loosened')
    if (found) return [...(found.some((code) => code !== 'PLACER_RELEASES') ? (['whoReleases'] as const) : []), ...(found.includes('PLACER_RELEASES') ? (['whoLetsGo'] as const) : [])]
    const kept = new Set([...(after('secondPersonPartyIds') ?? []), ...(list(group, 'secondPersonPartyIds') ?? [])])
    if (after('secondPersonPartyIds') && before('secondPersonPartyIds')?.some((customer) => !kept.has(customer))) return ['whoReleases']
  }
  if (change.recordType === 'PeopleSettings') {
    const had = before('figureRoleKeys')
    if (had && after('figureRoleKeys')?.some((role) => !had.includes(role))) return ['figureRoles']
  }
  return []
}

interface Change {
  readonly recordType: string
  readonly before: unknown
  readonly after: unknown
}

/**
 * The rules one change made softer. `change` is the row's line in the history (`before` empty: the row was made); `group` is the row for every
 * company, which holds where a company says nothing itself (null: the change is that row's own, or nobody has one); `row` the changed row as it
 * is, for what the change does not name.
 */
export function softerRules(change: Change, group: unknown, row: unknown = null): SofterNews[] {
  const made = change.before === null || change.before === undefined
  const judged = list(change.after, 'loosened') !== null
  const found = WATCHED_RULES.filter((rule) => {
    if (rule.table !== change.recordType) return false
    if (judged && (rule.id === 'whoReleases' || rule.id === 'whoLetsGo')) return false
    const after = answerAt(change.after, [rule.written ?? rule.path])
    const before = answerAt(change.before, [rule.written ?? rule.path])
    // The history says nothing of this rule: it is another card's change of the same row.
    if (after === undefined || (before === undefined && !made)) return false
    const followed = group === null || group === undefined ? undefined : answerAt(group, [rule.path])
    const whole = WHOLE.has(rule.table) && !rule.follows
    const withoutOwn = whole ? (followed === undefined ? rule.usual : followed) : (followed ?? rule.usual)
    const inForce = (own: RuleAnswer | undefined): RuleAnswer => (own === undefined ? withoutOwn : own === null && !whole ? withoutOwn : own)
    return isSofter(rule, inForce(after), inForce(before))
  })
  return [...new Set<SofterNews>([...found.map((rule) => rule.id), ...softerParts(change, group, row)])]
}

/**
 * Does a company follow the rule for every company: it has no row of its own (`own` null), or its row says nothing of this rule. A row can stand
 * there for another card's sake. Who releases counts always: the customers named for every company are added to its own.
 */
export function followsGroup(news: SofterNews, table: string, own: unknown): boolean {
  if (own === null || own === undefined || news === 'whoReleases') return true
  if (news === 'quoteMarginRole') return floorsOf(valueAt(own, 'marginFloorByRole')) === null
  if (news === 'figureRoles') return (list(own, 'figureRoleKeys') ?? []).length === 0
  return WATCHED_RULES.some((rule) => {
    if (rule.id !== news || rule.table !== table || (WHOLE.has(rule.table) && !rule.follows)) return false
    const answer = answerAt(own, [rule.path])
    return answer === undefined || answer === null
  })
}
