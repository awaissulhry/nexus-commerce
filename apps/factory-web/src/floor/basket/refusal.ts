import { STAY_CODES, STAY_WORDS, type StayCode } from '@nexus/factory-domain/production/baskets/moves'
import type { Translate } from '../../lib/i18n/messages'
import type { TaskProblem } from '../tasks/shared/task-api'

/**
 * owr-s5-24 step 9 (b) (look W-93: after "Moved by mistake" a Start said the server's "You reported bundle BN-… already at Op 10 at
 * 21:16." — a card code, an Op number, the office's English) — EVERY refusal the floor's basket screens show, in the floor's OWN words
 * (floor-basket `refused.*`, en · it · ur): a code the floor knows says what it means for the basket and what the person can do; any other
 * code says one sentence, "This cannot be done now. Ask your team leader." Never the server's words, a card code, an Op number or a code.
 * A refusal the phone made itself (the Steps window's plan: its words are the floor's already) keeps its words. Pure.
 */

/** The refusal codes the floor says in its own words (the start, pause, Done, give and move of a basket, and their checks). */
export const FLOOR_REFUSALS = [
  'ALREADY_REPORTED',
  // a basket that came back: its count at the step stands; its new count waits for a yes
  'COUNT_STANDS',
  'ASKED_ALREADY',
  // a product with a final inspection on a page of its own
  'WAITS_INSPECTION',
  'SIGN_AGAIN',
  'NOT_CHECKED',
  // the team leader's own move of a basket whose new count waits for them
  'COUNT_WAITS',
  'OPEN_BY_OTHER',
  'ALREADY_RUNNING',
  'OTHER_RUNNING',
  'ALREADY_PAUSED',
  'NOT_STARTED',
  'PAUSED_RESUME',
  'BUNDLE_RUNNING',
  'ON_HOLD',
  'PREVIOUS_NOT_REPORTED',
  'WORK_ORDER_NOT_OPEN',
  'VOIDED',
  'REPLACED',
  'FLOOR_NOT_READY',
  'NOTICE_NOT_ACKNOWLEDGED',
  'FIRST_PIECE',
  'NOT_QUALIFIED',
  'MACHINE_UNSAFE',
  // a help call or the locked basket's one-tap ask (the phone's own "pick your department" says the same words)
  'NO_STATION',
  // the site writes only the station on a record of work, and this device has none (a person's own phone)
  'DEVICE_NO_STATION',
  'ACCESS_ASKED',
  // owr-s5-pr2a (C14 KEEP): the pass of a hold met a customer's pause (the kit's hard stop, never passed on the floor)
  'CUSTOMER_PAUSE',
  // owr-a-gh-walk2-floor (E32): a step of another kind of work than the station's (said where the "Do it anyway?" window cannot open)
  'OTHER_KIND',
  // S5 N25: the team leader's hand acts (give, take back, a whole order, its Undo; Start for and Done for a person)
  'RESTRICTED_OTHER_TEAM',
  'NOT_GIVEN',
  'WHOLE_STEP_ROW',
  'WHOLE_STEP_SHARED',
  'NO_TEAM',
  'NOTHING_TO_GIVE',
  'NOTHING_TO_TAKE_BACK',
  'GROUP_UNKNOWN',
  'PAUSE_FOR_NOTICE',
  'BEHALF_STATION_UNKNOWN',
  'BEHALF_PERSON_NEEDED',
  'BEHALF_PERSON_UNKNOWN',
  'BEHALF_SELF',
  'BEHALF_NAMES_NOBODY',
  'BEHALF_NO_NOTICE',
  'BEHALF_NOTE_MISSING',
  // fix round 21 Dec (R3 #2): the quality check's ticks — Done or Passed while a required point is open (CHECKLIST_OPEN), a tick on a
  // step already reported (CHECKLIST_REPORTED), a tick for a point the operation no longer has (CHECKLIST_STEP_UNKNOWN). Before, the
  // first said "This cannot be done now. Ask your team leader." when the person only had a point left to tick.
  'CHECKLIST_OPEN',
  'CHECKLIST_REPORTED',
  'CHECKLIST_STEP_UNKNOWN',
  // the final check on the basket's page: a tile's points, a tick taken off that does not stand, "Passed and release" and its quick undo
  'CHECKLIST_POINTS',
  'CHECKLIST_NOT_TICKED',
  'CHECK_NOT_HERE',
  // who made the garments never checks them
  'MADE_IT',
  'MADE_IT_ALONE',
  'CHECK_ON_ITS_PAGE',
  'CHECK_POINTS',
  'BASKET_RELEASED',
  'CHECK_SIGNED',
  'NOTHING_TO_CHECK',
  'RELEASE_UNDO_LATE',
] as const
export type FloorRefusal = (typeof FLOOR_REFUSALS)[number]

const KNOWN: ReadonlySet<string> = new Set(FLOOR_REFUSALS)

/**
 * The refusals the phone makes itself, in the floor's words already: the Steps window's plan (only the leader moves back, pack first), a
 * basket that stays (STAY: the words stayWordsOf or `steps.stay` made from the move's answer), a quality photo that did not go (PHOTO)
 * and owr-s5-41's take over the server refused (TAKE_OVER: takeOverProblemOf).
 */
export const PHONE_REFUSALS = ['leaderBack', 'packFirst', 'STAY', 'PHOTO', 'TAKE_OVER'] as const
const PHONE: ReadonlySet<string> = new Set(PHONE_REFUSALS)

/**
 * What a release still waits for, when its press was refused for it: said by its name ("Not released yet: the garment label is missing"),
 * and the page reads the basket again, so the way out stands on it. GARMENT_LABELS_OUTSIDE: the press said no reason for the missing label.
 */
const RELEASE_LACKS: Readonly<Record<string, string>> = Object.freeze({ DOCUMENTS: 'DOCUMENTS', CERTIFICATE: 'CERTIFICATE', COMPLIANCE: 'COMPLIANCE', LOTS: 'LOTS', LABELS: 'LABELS', GARMENT_LABELS_OUTSIDE: 'LABELS' })

/** A refusal's code in the floor's words; a code it does not know: "This cannot be done now. Ask your team leader." */
export function refusalWordsOf(code: string, tb: Translate): string {
  if (Object.hasOwn(RELEASE_LACKS, code)) return tb('check.notReleased', { count: 1, missing: tb(`check.missing.${RELEASE_LACKS[code]!}`) })
  return KNOWN.has(code) ? tb(`refused.${code}`) : tb('refused.other')
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const STAY_PATTERNS: readonly (readonly [StayCode, RegExp])[] = STAY_CODES.map((code) => [code, new RegExp(`^${escaped(STAY_WORDS[code]).replace(escaped('{code}'), '.+')}$`)] as const)

/**
 * Why a basket stays where it is, read back from the move's answer (the API answers the domain's STAY_WORDS with the card code in them,
 * `stayWords`; the floor says its own words for the same code); null: words of no stay code.
 */
export function stayCodeOf(words: string): StayCode | null {
  return STAY_PATTERNS.find(([, pattern]) => pattern.test(words.trim()))?.[0] ?? null
}

/** A basket that stays, in the floor's words ("The basket is at this step already."); unknown words: the one sentence. */
export function stayWordsOf(words: string | null | undefined, tb: Translate): string {
  const code = words ? stayCodeOf(words) : null
  return code ? tb(`refused.stay.${code}`) : tb('refused.other')
}

/**
 * owr-s5-41: the team leader's Start on another worker's paused basket (a take over) refused OPEN_BY_OTHER — the work runs again (the
 * worker came back first) or is no longer the leader's team's: the floor's words for a team leader (`refused.takeOver`), never
 * today's "Ask your team leader". Any other problem stays as it is.
 */
export function takeOverProblemOf(problem: TaskProblem, tb: Translate): TaskProblem {
  return problem.kind === 'refused' && problem.code === 'OPEN_BY_OTHER' ? { kind: 'refused', code: 'TAKE_OVER', message: tb('refused.takeOver'), fix: null } : problem
}

/** A failed action of a basket screen, in the floor's words: a refusal by its code, no network, not allowed, anything else "try again". */
export function problemWordsOf(problem: TaskProblem, tb: Translate): string {
  switch (problem.kind) {
    case 'refused':
      return PHONE.has(problem.code) && problem.message ? problem.message : refusalWordsOf(problem.code, tb)
    case 'offline':
      return tb('dock.needsNetwork')
    case 'forbidden':
      return tb('refused.forbidden')
    default:
      return tb('dock.failed')
  }
}
