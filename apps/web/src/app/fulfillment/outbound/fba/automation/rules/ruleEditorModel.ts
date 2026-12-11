/**
 * Outbound › FBA automation › New rule (`…/fba/automation/rules/new`, plan U12 PR 3; board F02FbaRuleEditor) — the pure
 * part. Fully held (plan D4, Today half): FBA rules have no service yet (R-13), so the editor is shown for reference.
 * Its five steps (When · How many · From · Pack · Then) carry the board's words and, where the server has one today,
 * the value a new rule would start from (the business's FBA send settings and From warehouse, read from
 * `GET /api/fulfillment/replenishment/fba`). Every control — Save, Test on today's data, Run the test, each step's
 * own — is a held button with the board's reason. Nothing is written. Framework-free (Node tests).
 */
import type { FbaSendSettings } from '@nexus/shared/fba-send-qty'

import { comingLater } from '../../../_lib/heldWords'
import type { FbaSkuAnswer } from '../fbaAutoModel'
import { PACK_WORDS, ROUNDING_WORDS } from '../settings/settingsModel'

export const RULE_COPY = {
  title: 'New rule',
  subtitle: 'When, how many, from where, how to pack, and what the rule may do. Empty fields use FBA settings.',
  back: 'Back to rules',
  todayTitle: 'Today: no FBA rules exist yet',
  todayText: 'This editor comes with the FBA rules. Today a person types each quantity in the Send to FBA draft (a product’s Matrix, or FBA shipments) and reads Amazon’s Restock number as advice. The steps below are shown for reference only; the values are the FBA settings a new rule would start from.',
  cancel: 'Cancel',
  test: 'Test on today’s data',
  save: 'Save',
  runTest: 'Run the test',
  testTitle: 'Test on today’s data',
  testEmpty: 'No rule, no test: the test will list per SKU the FBA cover, our quantity and the packing, and the drafts the rule would make. Nothing is saved.',
} as const

const FBA_RULES_LATER = 'FBA rules have no service yet; a new rule will start OFF'

/** The held reasons, in the board's words (F02: "Coming later: FBA rules are not on main", said for a person). */
export const RULE_HELD = {
  save: comingLater(FBA_RULES_LATER),
  test: comingLater('a test runs a saved rule on today’s data and saves nothing; FBA rules come first'),
  when: comingLater('a rule will pick products by brand and product type, and start a send at the reorder point, a cover or a unit count'),
  howMany: comingLater('a rule may set its own days and cover; empty fields use FBA settings'),
  from: comingLater('a rule will name one or two warehouses that may feed FBA, each with its own draft'),
  pack: comingLater('a rule will choose Case-only, Case + loose or Loose only, with the smallest line and draft'),
  then: comingLater('levels come with the rules: OBSERVE (dry run, log only), PROPOSE (a rule makes a draft). AUTO stays locked until 14 days, 10 real runs and 1 match, the Owner’s switch and Amazon writes on'),
} as const

export interface RuleStep {
  id: 'when' | 'howMany' | 'from' | 'pack' | 'then'
  step: number
  title: string
  text: string
  items: Array<{ label: string; value: string; hint?: string }>
  held: { label: string; reason: string }
}

const d = (n: number) => `${n} d`

/** The editor's five steps (board F02 1–5), with the values a new rule would start from; "—" while unread or unset. */
export function ruleSteps(answer: Pick<FbaSkuAnswer, 'settings' | 'from'> | null): RuleStep[] {
  const s: FbaSendSettings | null = answer?.settings ?? null
  const v = (fn: (x: FbaSendSettings) => string) => (s ? fn(s) : '—')
  return [
    {
      id: 'when', step: 1, title: 'When',
      text: 'Which products, and what starts a send. A SKU matches when any switched-on condition is true.',
      items: [
        { label: 'Name', value: '—' },
        { label: 'Brand', value: '—' },
        { label: 'Product type', value: '—' },
        { label: 'Reorder point', value: v((x) => `FBA cover ≤ ${d(x.daysToAmazon + x.safetyDays)}`), hint: 'Days to Amazon + safety · default' },
        { label: 'FBA units ≤', value: '—', hint: 'Available + in transit' },
        { label: 'FBA cover ≤', value: '—' },
      ],
      held: { label: 'Choose products', reason: RULE_HELD.when },
    },
    {
      id: 'howMany', step: 2, title: 'How many',
      text: 'need = Amazon sales a day × (days to Amazon + safety + target cover), rounded up, − FBA available − FBA in transit − in open plans / drafts. The same speed as Replenishment.',
      items: [
        { label: 'Days to Amazon', value: v((x) => d(x.daysToAmazon)), hint: 'Prep + transit + check-in' },
        { label: 'Safety', value: v((x) => d(x.safetyDays)), hint: 'Owner-set days' },
        { label: 'Target cover', value: v((x) => d(x.targetCoverDays)) },
        { label: 'Most per SKU per run', value: '—' },
      ],
      held: { label: 'Set the days', reason: RULE_HELD.howMany },
    },
    {
      id: 'from', step: 3, title: 'From',
      text: 'Each warehouse makes its own draft (one open draft per business, From and market). The second warehouse only takes what the first is short of.',
      items: [
        { label: 'Warehouse', value: answer?.from.code ?? '—', hint: 'The default warehouse' },
        { label: 'Keep back for eBay, Shopify and FBM', value: v((x) => `own channels a day × ${d(x.keepBackDays)}`) },
      ],
      held: { label: 'Choose warehouses', reason: RULE_HELD.from },
    },
    {
      id: 'pack', step: 4, title: 'Pack',
      text: 'Cases come from the product’s case size and the sealed cases free at that warehouse. The warehouse cap always wins.',
      items: [
        { label: 'Pack', value: v((x) => PACK_WORDS[x.packMode]) },
        { label: 'Rounding', value: v((x) => ROUNDING_WORDS[x.rounding]) },
        { label: 'Smallest line', value: '—' },
        { label: 'Smallest draft', value: '—' },
      ],
      held: { label: 'Choose packing', reason: RULE_HELD.pack },
    },
    {
      id: 'then', step: 5, title: 'Then',
      text: 'What the rule may do. The business level in FBA settings caps it; a SKU set to OFF is never touched. A rerun never changes a line a person edited.',
      items: [
        { label: 'Level', value: 'OFF', hint: 'A new rule starts OFF' },
        { label: 'Runs a day', value: '—' },
        { label: 'Units a day, all drafts', value: '—' },
      ],
      held: { label: 'Level: OFF', reason: RULE_HELD.then },
    },
  ]
}
