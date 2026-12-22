import { ACCESS_ASK_CODE } from '../baskets/signals'
import { SAFETY_CODE } from './place'
import type { CallKind } from './rules'

/**
 * The help calls every site has: every button of "Call for help", of a basket's Problem and Ask windows and of the team leader's asks, by
 * the ready HELP_CALL codes, SAFETY first. A new site gets them at once; "Fill in the usual things" gives every site those it lacks, also a
 * site with some calls of its own. They go to the site's team leaders; a call nobody saw in its minutes goes to the office. The office
 * changes who answers and the minutes, or switches one off (Floor rules & codes › Help calls): one switched off stays off, except SAFETY,
 * because a person who is hurt must always find the button. Pure.
 */
export interface UsualCall {
  readonly code: string
  readonly kind: CallKind
  /** Minutes until the office is told of a call nobody saw; null: never (the office's from the start, or a basket's own ask). */
  readonly escalateAfterMinutes: number | null
}

export const USUAL_CALLS = [
  { code: SAFETY_CODE, kind: 'OTHER', escalateAfterMinutes: 2 },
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

/** A help call of a site: switched on, or switched off on purpose. */
export interface SiteCall {
  readonly code: string
  readonly active: boolean
}

/** How many help buttons a site shows. The locked basket's ask alone (every site was given that one) is none. */
export function helpButtonsOf(calls: readonly SiteCall[]): number {
  const on = calls.filter((call) => call.active)
  return on.some((call) => call.code !== ACCESS_ASK_CODE) ? on.length : 0
}

/** Can a person who is hurt call at a site? READY; OFF: somebody switched the call off; NONE: the site never had it. */
export const SAFETY_STATES = ['READY', 'OFF', 'NONE'] as const
export type SafetyState = (typeof SAFETY_STATES)[number]
export function safetyOf(calls: readonly SiteCall[]): SafetyState {
  const safety = calls.find((call) => call.code === SAFETY_CODE)
  return safety === undefined ? 'NONE' : safety.active ? 'READY' : 'OFF'
}

/**
 * The usual calls a site with these codes lacks, SAFETY first. `words`: the factory's own list of help reasons, by code, and whether each is
 * in use. One the factory switched off there is off on purpose and never made (SAFETY always is); one the list never had is made, with its
 * ready words.
 */
export const usualCallsFor = (words: ReadonlyMap<string, boolean>, codes: readonly string[] = []): readonly UsualCall[] =>
  USUAL_CALLS.filter((call) => !codes.includes(call.code) && (call.code === SAFETY_CODE || words.get(call.code) !== false))

/** Where each call to make stands among the site's own (`orders`), which keep their places: SAFETY before them, the others after them. */
export function usualOrders(calls: readonly UsualCall[], orders: readonly number[]): number[] {
  const first = orders.length === 0 ? null : Math.max(0, Math.min(...orders) - 1)
  let last = Math.max(0, ...orders)
  return calls.map((call) => (call.code === SAFETY_CODE && first !== null ? first : (last += 10)))
}
