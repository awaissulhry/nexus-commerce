import { FACTORY_RULES, type RuleId } from '@nexus/factory-domain/org/rules'

/**
 * Where each rule is changed today: the settings page it stands on and the card of it (lib/one-card marks the cards). "Change…" shows
 * that one card in a window, with the page's own read, save, code and refusals. `setting` is the page's entry of the find list (the
 * "n changed" beside it on Settings), `needs` the right the page's read asks (the search offers a rule only with it).
 */

/** The settings pages a window can show; RuleWindow.tsx loads each when it is asked for. */
export const RULE_PAGES = ['sales', 'purchasing', 'finance', 'production', 'quality', 'products', 'plant', 'warehouse', 'shipping', 'planning', 'people', 'compliance', 'orders', 'invoices', 'leather'] as const
export type RulePage = (typeof RULE_PAGES)[number]

export interface RuleCardOf {
  readonly page: RulePage
  readonly card: string
  /** The tab of that page the card stands on. */
  readonly tab?: string
  readonly setting: string
  readonly needs: string
  /** Its own page keeps it: the list only says it, no window. */
  readonly onlyShown?: true
}

const CARDS: readonly (RuleCardOf & { readonly rules: readonly RuleId[] })[] = [
  { page: 'sales', card: 'approval', setting: 'quotes', needs: 'quotes.view', rules: ['quoteDiscount'] },
  // The two rules about money are there only for who sees that money.
  { page: 'sales', card: 'approval', setting: 'quotes', needs: 'money.margin', rules: ['quoteMargin'] },
  { page: 'sales', card: 'quote', setting: 'quotes', needs: 'quotes.view', rules: ['quoteDays', 'quoteDeposit'] },
  { page: 'sales', card: 'reminders', setting: 'quotes', needs: 'quotes.view', rules: ['quoteReminders', 'fittingReminders'] },
  { page: 'sales', card: 'policy', setting: 'quotes', needs: 'sales.returns.view', rules: ['returnDays', 'returnGoodsDays', 'returnFreight', 'returnFee'] },
  // Small cards of the list itself: no settings page has them.
  { page: 'orders', card: 'cutoffs', setting: 'quotes', needs: 'orders.view', rules: ['cancelUntil', 'cancelDays', 'changeUntil', 'cancelFee'] },
  { page: 'invoices', card: 'invoices', setting: 'money', needs: 'payables.view', rules: ['invoiceQuantity', 'invoicePrice'] },
  { page: 'finance', card: 'smallRest', setting: 'money', needs: 'money.price', rules: ['smallRest'], onlyShown: true },
  { page: 'purchasing', card: 'confirmation', setting: 'buying', needs: 'purchasing.view', rules: ['supplierReminders', 'supplierAnswerHours', 'supplierReminderDays'] },
  { page: 'finance', card: 'approvals', setting: 'money', needs: 'payables.view', rules: ['paymentMail'] },
  { page: 'finance', card: 'approvals', setting: 'money', needs: 'receivables.view', rules: ['moneyInMail'] },
  { page: 'production', card: 'checks', setting: 'floorRules', needs: 'production.settings.view', rules: ['basketsAtPrint', 'tooMany', 'stepSkipped', 'noSkill', 'scrapLimit'] },
  { page: 'production', card: 'bundle', setting: 'floorRules', needs: 'production.settings.view', rules: ['bundleSize'] },
  { page: 'production', card: 'coupons', setting: 'floorRules', needs: 'production.settings.view', rules: ['bundleCodes', 'bundleStuck'] },
  { page: 'production', card: 'cutting', setting: 'floorRules', needs: 'production.settings.view', rules: ['oneShade', 'hidePhoto', 'smallestRest'] },
  // Kept by who buys: a card of the list itself, the Floor rules page is not open to them.
  { page: 'leather', card: 'leather', setting: 'floorRules', needs: 'purchasing.view', rules: ['leatherMore'] },
  { page: 'quality', card: 'duties', setting: 'qualityRules', needs: 'quality.rules.view', rules: ['whoReleases', 'whoLetsGo'] },
  { page: 'quality', card: 'results', setting: 'qualityRules', needs: 'quality.rules.view', rules: ['stopAtFaults', 'checkUndo'] },
  { page: 'products', card: 'states', setting: 'productRules', needs: 'product.styles.view', rules: ['productStates'] },
  { page: 'products', card: 'tolerance', setting: 'productRules', needs: 'product.styles.view', rules: ['materialMore'] },
  { page: 'products', card: 'keeper', setting: 'productRules', needs: 'money.cost', rules: ['costKeeper'] },
  { page: 'plant', card: 'lock', setting: 'machineRules', needs: 'plant.view', rules: ['lockReport'] },
  { page: 'warehouse', card: 'posting', setting: 'stockRules', needs: 'inventory.stock.view', rules: ['backDays'] },
  { page: 'warehouse', card: 'adjust', setting: 'stockRules', needs: 'inventory.stock.view', rules: ['lowStock'] },
  { page: 'warehouse', card: 'adjust', setting: 'stockRules', needs: 'money.cost', rules: ['adjustYes'] },
  { page: 'warehouse', card: 'separation', setting: 'stockRules', needs: 'inventory.stock.view', rules: ['countYes', 'receiveYes'] },
  { page: 'shipping', card: 'defaults', setting: 'sending', needs: 'shipping.settings.view', rules: ['cutOff', 'carriedBy'] },
  { page: 'planning', card: 'horizon', tab: 'horizon', setting: 'planning', needs: 'planning.view', rules: ['morningRun', 'planWeeks', 'planDays', 'planWeekly', 'planEfficiency'] },
  { page: 'planning', card: 'sizeRun', tab: 'items', setting: 'planning', needs: 'planning.view', rules: ['sizeRuns'] },
  { page: 'people', card: 'rounding', setting: 'peopleRules', needs: 'people.attendance.view', rules: ['earlyIn', 'lateMinutes', 'overtimeSteps', 'roundTimes', 'closeOpenClock', 'fixedBreaks'] },
  { page: 'people', card: 'privacy', setting: 'peopleRules', needs: 'people.privacy.view', rules: ['smallestGroup'] },
  { page: 'people', card: 'review', setting: 'peopleRules', needs: 'people.efficiency.view', rules: ['standardPercent', 'standardBundles'] },
  { page: 'compliance', card: 'cr6', tab: 'cr6', setting: 'certificateRules', needs: 'quality.lots.view', rules: ['leatherReport'] },
]

const BY_RULE: ReadonlyMap<string, RuleCardOf> = new Map(CARDS.flatMap(({ rules, ...card }) => rules.map((rule) => [rule, card] as const)))

export function cardOf(rule: RuleId): RuleCardOf {
  const card = BY_RULE.get(rule)
  if (!card) throw new Error(`No card changes the rule "${rule}": name it in areas/admin/rules/cards.ts.`)
  return card
}

/** How many of the changed rules stand on each settings page (by its entry of the find list). */
export function changedBySetting(changed: readonly RuleId[]): Readonly<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const rule of changed) out[cardOf(rule).setting] = (out[cardOf(rule).setting] ?? 0) + 1
  return out
}

/** The right a window's page asks before it shows anything, where the rule itself is read with another right. */
const PAGE_NEEDS: Partial<Record<RulePage, string>> = { finance: 'payables.view' }

/** Whether this person's window of a rule shows its card: not for a rule its own page keeps, nor where that page would say "no access". */
export const windowOpens = (rule: RuleId, can: (right: string) => boolean): boolean => {
  const card = cardOf(rule)
  const needs = PAGE_NEEDS[card.page]
  return !card.onlyShown && (needs === undefined || can(needs))
}

export const isRuleId = (value: string | null | undefined): value is RuleId => FACTORY_RULES.some((rule) => rule.id === value)
