import { answerAt, sameAnswer, type RuleAnswer, type RuleId } from './rules'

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
  /** A higher figure lets more through, a lower one does, or the answers in their order from strict to soft. */
  readonly softer: 'higher' | 'lower' | readonly RuleAnswer[]
  /** What holds while nobody gave an answer. */
  readonly usual: RuleAnswer
  /** "Nothing set" is no limit at all (absent: it is nothing, 0). */
  readonly unlimited?: true
}

export const WATCHED_RULES: readonly WatchedRule[] = Object.freeze([
  { id: 'quoteDiscount', table: 'SalesSettings', path: 'discountLimitPct', softer: 'higher', usual: '15' },
  { id: 'quoteMargin', table: 'SalesSettings', path: 'marginFloorPct', softer: 'lower', usual: '20' },
  { id: 'quoteDeposit', table: 'SalesSettings', path: 'defaultDepositPct', softer: 'lower', usual: null },
  { id: 'cancelFee', table: 'SalesSettings', path: 'cancelFeePct', softer: 'lower', usual: null },
  { id: 'returnFee', table: 'SalesSettings', path: 'returnRestockingFeePct', softer: 'lower', usual: null },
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

/**
 * The rules one change made softer. `change` is the row's line in the history (`before` empty: the row was made); `group` is the row for every
 * company, which holds where a company says nothing itself (null: the change is that row's own, or nobody has one).
 */
export function softerRules(change: { readonly recordType: string; readonly before: unknown; readonly after: unknown }, group: unknown): RuleId[] {
  const made = change.before === null || change.before === undefined
  const found = WATCHED_RULES.filter((rule) => {
    if (rule.table !== change.recordType) return false
    const after = answerAt(change.after, [rule.path])
    const before = answerAt(change.before, [rule.path])
    // The history says nothing of this rule: it is another card's change of the same row.
    if (after === undefined || (before === undefined && !made)) return false
    const followed = group === null || group === undefined ? undefined : answerAt(group, [rule.path])
    const withoutOwn = WHOLE.has(rule.table) ? (followed === undefined ? rule.usual : followed) : (followed ?? rule.usual)
    const inForce = (own: RuleAnswer | undefined): RuleAnswer => (own === undefined ? withoutOwn : own === null && !WHOLE.has(rule.table) ? withoutOwn : own)
    return isSofter(rule, inForce(after), inForce(before))
  })
  return [...new Set(found.map((rule) => rule.id))]
}
