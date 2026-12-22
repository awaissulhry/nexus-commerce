import { MAX_LADDER_STEPS, MAX_OFFSET_DAYS, MIN_OFFSET_DAYS, READY_STEPS } from '@nexus/factory-domain/receivables/ladder'
import { OPENINGS, templateOfStep } from '@nexus/factory-domain/receivables/wording'
import type { Locale } from '../../../../lib/i18n/locales'
import { parsePrice } from '../../../../lib/typed-price'
import type { ReminderAction } from '../../receivables/api'
import type { Phrase } from '../../_shared/model'
import type { ReminderRules, RulesBody } from './api'

export interface StepDraft {
  readonly offsetDays: number
  readonly action: ReminderAction
  readonly template: string | null
  readonly en: string
  readonly it: string
}
/** What the page asks: no late interest, what the law says, or an own percent a year. */
export type Interest = 'NONE' | 'STATUTORY' | 'AGREED'
export interface RemindersDraft {
  readonly steps: readonly StepDraft[]
  readonly interest: Interest
  readonly pct: string
}
export { MAX_LADDER_STEPS, MAX_OFFSET_DAYS, MIN_OFFSET_DAYS }

/** What the page starts from: the company's rules; with none, the ready steps and no late interest (shown, not stored). */
export function draftOf(rules: ReminderRules): RemindersDraft {
  const row = rules.effective
  const steps = row && row.ladder.length > 0 ? row.ladder : READY_STEPS.map((step) => ({ ...step, ownText: null }))
  return {
    steps: steps.map((step) => ({ offsetDays: step.offsetDays, action: step.action, template: step.template, en: step.ownText?.en ?? '', it: step.ownText?.it ?? '' })),
    interest: row && row.lateInterestMode !== 'UNDECIDED' ? row.lateInterestMode : 'NONE',
    pct: row?.lateInterestAgreedPct ?? '',
  }
}

/** Nothing stored yet that this draft shows: the steps are the app's proposal. */
export const isProposal = (rules: ReminderRules): boolean => !rules.effective || rules.effective.ladder.length === 0 || rules.effective.lateInterestMode === 'UNDECIDED'
export const changed = (rules: ReminderRules, draft: RemindersDraft): boolean => JSON.stringify(draftOf(rules)) !== JSON.stringify(draft)

/** An own yearly percent as the server takes it ("8", "8.5"); null: not one. */
export function pctOf(text: string): string | null {
  const value = parsePrice(text)
  return value !== null && /^\d{1,3}(\.\d{1,4})?$/.test(value) && Number(value) > 0 && Number(value) <= 100 ? value : null
}

/** Why it cannot be saved now, in words; null: it can. */
export function draftProblem(draft: RemindersDraft): Phrase | null {
  if (draft.steps.length === 0) return { key: 'reminders.problem.none' }
  for (const [index, step] of draft.steps.entries()) if (index > 0 && step.offsetDays <= draft.steps[index - 1]!.offsetDays) return { key: 'reminders.problem.order', params: { step: index + 1 } }
  if (draft.interest === 'AGREED' && pctOf(draft.pct) === null) return { key: 'reminders.problem.pct' }
  return null
}

/** The next step: a week after the last one, by mail, in the firmer words. */
export function withStep(draft: RemindersDraft): RemindersDraft {
  const last = draft.steps.at(-1)
  return { ...draft, steps: [...draft.steps, { offsetDays: Math.min(MAX_OFFSET_DAYS, (last?.offsetDays ?? 0) + 7), action: 'EMAIL', template: last ? 'LATE_30' : 'LATE_7', en: '', it: '' }] }
}
export const withoutStep = (draft: RemindersDraft, index: number): RemindersDraft => ({ ...draft, steps: draft.steps.filter((_, at) => at !== index) })
export const withChange = (draft: RemindersDraft, index: number, change: Partial<StepDraft>): RemindersDraft => ({ ...draft, steps: draft.steps.map((step, at) => (at === index ? { ...step, ...change } : step)) })

/** The opening sentence a step's mail has now, in the reader's language: the company's own, else the app's. */
export const openingOf = (step: StepDraft, locale: Locale): string => (locale === 'it' ? step.it : step.en).trim() || OPENINGS[templateOfStep(step.template, step.offsetDays)][locale]
export const appOpening = (step: StepDraft, language: 'en' | 'it'): string => OPENINGS[templateOfStep(step.template, step.offsetDays)][language]

/** The draft as the server takes it. What this page does not show (the smallest amount, the fixed cost) stays as it was. */
export function bodyOf(rules: ReminderRules, companyId: string, draft: RemindersDraft): RulesBody {
  const words = (text: string) => (text.trim() === '' ? null : text.trim())
  return {
    companyId,
    ...(rules.company ? { version: rules.company.version } : {}),
    ladder: draft.steps.map((step) => ({ offsetDays: step.offsetDays, action: step.action, template: step.template, ownText: words(step.en) || words(step.it) ? { en: words(step.en), it: words(step.it) } : null })),
    lateInterestMode: draft.interest,
    lateInterestAgreedPct: draft.interest === 'AGREED' ? pctOf(draft.pct) : null,
    recoveryChargeAmount: rules.effective?.recoveryChargeAmount ?? null,
    minimumAmount: rules.effective?.minimumAmount ?? null,
  }
}
