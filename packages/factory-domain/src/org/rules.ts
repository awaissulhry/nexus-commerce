import type { Part } from './parts'

/**
 * The rules of a factory as one list of questions, each with the answer that holds now and the usual one. This is only the list: what a
 * rule means and what it may be stays with its own part (its rules file, its settings page), and no right comes from here. A rule that
 * the law fixes, or that one paper or one brand decides, is not a question and is not in it.
 */

/** The tabs of the page Rules, in its order. */
export const RULE_TABS = ['selling', 'making', 'stock', 'people', 'papers'] as const
export type RuleTab = (typeof RULE_TABS)[number]

export interface FactoryRule {
  readonly id: string
  readonly tab: RuleTab
  /** The heading it stands under. */
  readonly group: string
  /** It holds for a site; the others hold for the company. */
  readonly site?: true
  /** Few people ever ask it: it stands folded under "For a technician". */
  readonly technical?: true
  /** It says something only while the company uses this part (./parts); a part that is off does not show it, unless somebody changed it. */
  readonly part?: Part
}

const rules = <const Id extends string>(tab: RuleTab, group: string, ids: readonly Id[], kind: Pick<FactoryRule, 'site' | 'technical' | 'part'> = {}): (FactoryRule & { readonly id: Id })[] => ids.map((id) => ({ id, tab, group, ...kind }))

export const FACTORY_RULES = Object.freeze([
  ...rules('selling', 'quotes', ['quoteDiscount', 'quoteMargin', 'quoteDays', 'quoteDeposit', 'quoteReminders']),
  ...rules('selling', 'quotes', ['fittingReminders'], { part: 'riders' }),
  ...rules('selling', 'orders', ['cancelUntil', 'cancelDays', 'changeUntil', 'cancelFee']),
  ...rules('selling', 'returns', ['returnDays', 'returnGoodsDays', 'returnFreight', 'returnFee']),
  ...rules('selling', 'buying', ['supplierReminders', 'supplierAnswerHours', 'supplierReminderDays']),
  ...rules('selling', 'money', ['paymentMail', 'moneyInMail']),
  ...rules('selling', 'sums', ['invoiceQuantity', 'invoicePrice', 'smallRest', 'costKeeper']),
  ...rules('making', 'floor', ['basketsAtPrint', 'tooMany', 'stepSkipped', 'noSkill', 'scrapLimit', 'bundleSize', 'oneShade', 'hidePhoto'], { site: true }),
  ...rules('making', 'floor', ['leatherMore']),
  ...rules('making', 'floor', ['bundleCodes', 'bundleStuck', 'smallestRest'], { site: true, technical: true }),
  ...rules('making', 'quality', ['whoReleases', 'whoLetsGo', 'stopAtFaults']),
  ...rules('making', 'quality', ['checkUndo'], { technical: true }),
  ...rules('making', 'products', ['productStates', 'materialMore']),
  ...rules('making', 'machines', ['lockReport'], { site: true }),
  ...rules('stock', 'stock', ['backDays', 'adjustYes', 'lowStock', 'countYes', 'receiveYes']),
  ...rules('stock', 'sending', ['cutOff', 'carriedBy'], { site: true }),
  ...rules('stock', 'planning', ['morningRun'], { site: true }),
  ...rules('stock', 'planning', ['planWeeks', 'planDays', 'planWeekly', 'planEfficiency', 'sizeRuns'], { site: true, technical: true }),
  ...rules('people', 'hours', ['earlyIn', 'lateMinutes', 'overtimeSteps', 'roundTimes', 'closeOpenClock', 'fixedBreaks'], { part: 'clock' }),
  ...rules('people', 'figures', ['smallestGroup']),
  ...rules('people', 'figures', ['standardPercent', 'standardBundles'], { part: 'clock' }),
  ...rules('papers', 'leather', ['leatherReport']),
])
export type RuleId = (typeof FACTORY_RULES)[number]['id']
export const RULE_IDS = Object.freeze(FACTORY_RULES.map((rule) => rule.id)) as readonly [RuleId, ...RuleId[]]

/** What an answer is made of: a choice or a decimal figure as text, a whole number, a switch, or nothing set. */
export type RuleAnswer = string | number | boolean | null

/** "20" and "20.0000" are one answer. */
const plain = (value: RuleAnswer): string => (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value) ? String(Number(value)) : JSON.stringify(value))
export const sameAnswer = (one: RuleAnswer, other: RuleAnswer): boolean => plain(one) === plain(other)

/** One saved change of a settings row, as the audit trail keeps it. */
export interface RuleChange {
  readonly recordType: string
  readonly before: unknown
  readonly after: unknown
}

/** What stands at `path` ("standardReview.minBundles"); undefined where the row does not speak of it. */
const at = (value: unknown, path: string): unknown => path.split('.').reduce<unknown>((found, key) => (found !== null && typeof found === 'object' && !Array.isArray(found) ? (found as Record<string, unknown>)[key] : undefined), value)

/** A money figure in the trail stands under its mark: the figure itself. */
const bare = (value: unknown): unknown => (value !== null && typeof value === 'object' && '$money' in value && 'value' in value ? (value as { readonly value: unknown }).value : value)
const isAnswer = (value: unknown): value is RuleAnswer => value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/**
 * The changes that gave a rule another answer, newest first: those of `changes` (newest first, all of the row the answer comes from) that say
 * something else at one of `paths` than before. No change: a row that does not speak of the rule, that was saved the same again (it may say
 * so: `unchanged`), or that was made for the first time with the usual answer (`usual`): its maker gave another answer to another rule.
 */
export function changesOf<Change extends RuleChange>(changes: readonly Change[], recordType: string, paths: readonly string[], usual?: RuleAnswer): Change[] {
  const made = (change: Change): boolean => change.before === null || change.before === undefined
  return changes.filter(
    (change) =>
      change.recordType === recordType &&
      at(change.after, 'unchanged') !== true &&
      paths.some((path) => {
        const [before, after] = [bare(at(change.before, path)), bare(at(change.after, path))]
        if (after === undefined) return false
        if (made(change) && usual !== undefined && isAnswer(after)) return !sameAnswer(after, usual)
        return isAnswer(before) && isAnswer(after) ? !sameAnswer(before, after) : JSON.stringify(before) !== JSON.stringify(after)
      }),
  )
}
export const lastChangeOf = <Change extends RuleChange>(changes: readonly Change[], recordType: string, paths: readonly string[], usual?: RuleAnswer): Change | null => changesOf(changes, recordType, paths, usual)[0] ?? null

/** What a settings row held at `path`, also where it is more than one answer (a list, a figure for each role). */
export const valueAt = (row: unknown, path: string): unknown => bare(at(row, path))

/** The answer a settings row held at the first of these paths it speaks of; undefined: it speaks of none, or holds more than one value there. */
export function answerAt(row: unknown, paths: readonly string[]): RuleAnswer | undefined {
  for (const path of paths) {
    const value = bare(at(row, path))
    if (isAnswer(value)) return value
  }
  return undefined
}
