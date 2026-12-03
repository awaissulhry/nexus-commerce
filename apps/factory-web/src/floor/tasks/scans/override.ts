import type { TaskProblem } from '../shared/task-api'
import type { OverrideSign } from './api'
import { isOverridable } from './checks'
import type { OverrideAction, OverrideModel, OverrideProblem } from './view/OverrideDialog'

/**
 * owr-s5-ov-c2a (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C35, with C18 and C29) — the team leader's override (PIN and a reason)
 * as ONE model for every screen that offers it: the tablet's Operation screen and the phone's basket page draw the same pop-up
 * (view/OverrideDialog) and step it with these rules. Pure, so the tests hold them. The PIN is never kept: it goes from the pad into the
 * sign (the request's body, api.ts overrideReport / overrideStart) and nowhere else — no state, no log, no address, no storage.
 */

/** The act a refusal held: a report (Done) or a Start. */
export type OverrideAct = 'report' | 'start'

/**
 * The refusal codes a team leader may override for the act, or null (a hard stop: offer nothing). The tablet's rule: a report held by a
 * check before it counts (checks.ts isOverridable: factory-domain production/guards OVERRIDABLE_REFUSALS — the step before not reported,
 * more than the step before passed, fewer than the next took, a basket of another line), every line of it; a Start held by a skill
 * (NOT_QUALIFIED; an authorisation, NOT_AUTHORISED, never: Operation.tsx timingRefused). Anything else — an authorisation, a wall, another
 * team's restricted basket, four eyes, no network — is no override.
 */
export function overridableCodes(target: OverrideAct, problem: TaskProblem): readonly string[] | null {
  if (problem.kind !== 'refused') return null
  const codes = [problem.code, ...(problem.others ?? []).map((other) => other.code)]
  const lifts = target === 'report' ? isOverridable : (code: string) => code === 'NOT_QUALIFIED'
  return codes.every(lifts) ? codes : null
}

/** The pop-up as it opens: what is signed, what is overridden, the reason tiles, the names a team leader may pick. */
export const overrideOpened = (open: Pick<OverrideModel, 'subject' | 'lines' | 'reasons' | 'people'> & { readonly online: boolean }): OverrideModel => ({
  subject: open.subject,
  lines: open.lines,
  reasons: open.reasons,
  reasonCode: null,
  words: '',
  lead: null,
  people: open.people,
  picking: false,
  busy: false,
  problem: null,
  offline: !open.online,
})

/** A tap or a word in the pop-up. Cancel (overrideClose) and the PIN's sign (overrideSign) are the screen's: they leave it as it is. */
export function overrideAfter<M extends OverrideModel>(now: M, action: OverrideAction): M {
  switch (action.type) {
    case 'overrideReason':
      return { ...now, reasonCode: action.code, words: action.code ? now.words : '', lead: action.code ? now.lead : null, problem: null }
    case 'overrideWords':
      return { ...now, words: action.words }
    case 'overrideBadge':
      return { ...now, lead: { kind: 'badge', code: action.code }, picking: false, problem: null }
    case 'overrideNames':
      return { ...now, picking: action.open }
    case 'overrideName':
      return { ...now, lead: { kind: 'name', workerId: action.workerId, name: action.name }, picking: false, problem: null }
    case 'overrideLeadBack':
      return { ...now, lead: null, problem: null }
    case 'overrideClose':
    case 'overrideSign':
      return now
  }
}

/** What the PIN signs: who (a badge read, or a name picked), the PIN, the reason tile and its words; null: nothing to sign yet. */
export function overrideSignOf(model: Pick<OverrideModel, 'lead' | 'reasonCode' | 'words'>, pin: string): OverrideSign | null {
  if (!model.lead || !model.reasonCode) return null
  const note = model.words.trim()
  return { lead: model.lead.kind === 'badge' ? { badgeCode: model.lead.code } : { workerId: model.lead.workerId }, pin, reasonCode: model.reasonCode, ...(note ? { note } : {}) }
}

const SIGN_REFUSALS: ReadonlyMap<string, NonNullable<OverrideProblem>> = new Map<string, NonNullable<OverrideProblem>>([
  ['OVERRIDE_PIN_WRONG', 'wrong'],
  ['OVERRIDE_SELF', 'self'],
  ['OVERRIDE_NOT_LEAD', 'notLead'],
  ['OVERRIDE_NOTE_MISSING', 'note'],
])

/**
 * A signature the office refused, in the pop-up's words (a wrong badge or PIN, one's own act — four eyes, not a team leader, "Other"
 * without words, too many tries, no answer); null: another rule still says no — the pop-up closes on the screen's refusal.
 */
export function overrideProblemOf(found: TaskProblem): NonNullable<OverrideProblem> | null {
  if (found.kind === 'refused') return SIGN_REFUSALS.get(found.code) ?? null
  return found.kind === 'rateLimited' ? 'locked' : 'unavailable'
}
