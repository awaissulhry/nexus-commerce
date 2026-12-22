import { ACCESS_ASK_CODE } from '../baskets/signals'
import type { CallKind } from './rules'

/**
 * The help calls a site starts with: every button of "Call for help", of a basket's Problem and Ask windows and of the team leader's asks,
 * by the ready HELP_CALL codes. Without them a floor shows no help button at all, so a new site gets them at once and "Fill in the usual
 * things" gives them to a site that has none. They go to the site's team leaders; a call nobody saw in its minutes goes to the office.
 * The office changes who answers and the minutes, or switches one off (Floor rules & codes › Help calls). Pure.
 */
export interface UsualCall {
  readonly code: string
  readonly kind: CallKind
  /** Minutes until the office is told of a call nobody saw; null: never (the office's from the start, or a basket's own ask). */
  readonly escalateAfterMinutes: number | null
}

export const USUAL_CALLS = [
  { code: 'SAFETY', kind: 'OTHER', escalateAfterMinutes: 2 },
  { code: 'TEAM_LEADER', kind: 'SUPERVISOR', escalateAfterMinutes: 10 },
  { code: 'MACHINE', kind: 'MACHINE', escalateAfterMinutes: 10 },
  { code: 'MATERIAL', kind: 'MATERIAL', escalateAfterMinutes: 10 },
  { code: 'QUALITY', kind: 'QUALITY', escalateAfterMinutes: 10 },
  { code: 'MAINTENANCE', kind: 'MAINTENANCE', escalateAfterMinutes: 10 },
  { code: 'DAMAGED', kind: 'QUALITY', escalateAfterMinutes: 10 },
  { code: 'UNCLEAR', kind: 'OTHER', escalateAfterMinutes: 10 },
  { code: 'PAPER', kind: 'OTHER', escalateAfterMinutes: 10 },
  { code: 'TEAM_PEOPLE', kind: 'OTHER', escalateAfterMinutes: null },
  { code: 'TEAM_OTHER_TEAM', kind: 'OTHER', escalateAfterMinutes: null },
  { code: 'TEAM_LESS_WORK', kind: 'OTHER', escalateAfterMinutes: null },
  { code: 'ASK_LOGO', kind: 'OTHER', escalateAfterMinutes: 10 },
  { code: 'ASK_PATCH', kind: 'OTHER', escalateAfterMinutes: 10 },
  { code: 'ASK_TO_PATCH', kind: 'OTHER', escalateAfterMinutes: 10 },
  { code: 'ASK_UNCLEAR', kind: 'OTHER', escalateAfterMinutes: 10 },
  { code: 'ASK_OTHER', kind: 'OTHER', escalateAfterMinutes: 10 },
  { code: ACCESS_ASK_CODE, kind: 'OTHER', escalateAfterMinutes: null },
] as const satisfies readonly UsualCall[]

/** A site whose only call is the locked basket's ask (every site was given that one) still shows no help button. */
export const hasHelpButtons = (codes: Iterable<string>): boolean => [...codes].some((code) => code !== ACCESS_ASK_CODE)

/** The calls to make for a site with these codes: none when it has buttons of its own, else those whose words the factory's list has in use. */
export const usualCallsFor = (listed: ReadonlySet<string>, codes: readonly string[] = []): readonly UsualCall[] => (hasHelpButtons(codes) ? [] : USUAL_CALLS.filter((call) => listed.has(call.code) && !codes.includes(call.code)))
