import { askTo, isAccessAskCode, type AskTo } from '../baskets/signals'
import { isTeamAskCode } from '../baskets/team-day'
import { ringKindOf } from './phone-ring'
import { isPerPersonCode } from './place'
import type { CallKind } from './rules'

/**
 * Who hears an open help call, now. One rule for the four places that need it: the calls on a person's own floor screen, the phones that ring
 * (./phone-ring), the words the caller reads (who has it, or that nobody has it), and the office's bell. Pure.
 *
 *   to the office      a team leader's ask of the Team card: the people who keep the site's help calls
 *   to the Design desk an ask the designer answers, about a basket of an order (the desk lists it with its order)
 *   to the floor       everything else: only people who may answer a call there; for a person hurt also the site's first aiders
 *
 * On the floor, one group after the other until somebody who is there now has it: signed in on a device. A phone in a pocket that will ring is
 * somebody only for a call that rings there and is about no person hurt: a push service takes a message for a phone in a drawer too.
 *
 *   1. a person hurt: the first aiders of the site, whatever their role. Then who the kind is for: the team the site named for it; no team named: the inspectors for a quality call, the technicians for a
 *      machine or maintenance call
 *   2. the leaders of the caller's team, and of the team the basket is with
 *   3. the leaders of the place (the teams of the line the call is on)
 *   4. every team leader of the site
 *   5. everybody who may answer a call
 *
 * A leader always hears it, unless somebody of the team the site named is signed in. A group that is asked keeps the call also while its
 * people are away: it is the first thing they see when they sign in. A person hurt (SAFETY) and a call nobody came to in its minutes go to
 * every team leader at once; a person hurt whom nobody answered for half a minute goes to everybody who may answer a call. The caller never hears
 * their own call.
 */

/** A person of the floor who may answer calls, or a first aider. */
export interface FloorEar {
  readonly workerId: string
  /** Their role answers calls (production.calls.answer). */
  readonly answers: boolean
  /** The site named them a first aider, in force today: a call for a person hurt is theirs too. */
  readonly firstAider: boolean
  /** They have it on a screen now: signed in on a device. */
  readonly on: boolean
  /** Their own phone rings for them in this shift, also when it sleeps. That it was sent there proves nothing. */
  readonly rings: boolean
  /** May act as a team leader (floor.lead). */
  readonly leader: boolean
  readonly inspector: boolean
  readonly technician: boolean
  /** The teams they are in today, and those they lead. */
  readonly teamIds: readonly string[]
  readonly leads: readonly string[]
}

export interface HeardCall {
  readonly code: string
  readonly kind: CallKind
  /** Whom the worker picked for an ask; null: by its code. */
  readonly chosen: AskTo | null
  /** It is about a basket of an order: the Design desk lists it there. A basket made for stock has no desk. */
  readonly onOrder: boolean
  readonly callerId: string | null
  /** The team the site named for this kind; null: none. */
  readonly responderTeamId: string | null
  readonly callerTeamId: string | null
  readonly basketTeamId: string | null
  /** The teams of the line the call is on. */
  readonly placeTeamIds: readonly string[]
  readonly escalated: boolean
  /** A person hurt: nobody came for half a minute (./phone-ring isUnanswered). */
  readonly unanswered: boolean
}

export const HEARD_AT = ['FLOOR', 'DESIGN_DESK', 'OFFICE'] as const
export type HeardAt = (typeof HEARD_AT)[number]

export interface Heard {
  readonly at: HeardAt
  /** The people of the floor whose screen shows it, in the order they are asked. */
  readonly workerIds: readonly string[]
  /** Those of them who are there now. None: nobody on the floor has it now. */
  readonly now: readonly string[]
}

const NOBODY = { workerIds: [], now: [] } as const

/** A person of the office, and what they are for the call. */
export interface OfficeEar {
  /** May answer calls at the site, and is of the group the kind goes to, or keeps the site's help calls. */
  readonly answers: boolean
  readonly responder: boolean
  readonly keepsCalls: boolean
  /** Keeps the accidents of the site (the safety officer), or is a first aider in force there. */
  readonly safety: boolean
  readonly firstAider: boolean
}

/**
 * Whose bell in the office rings for a call for help. A person hurt rings also for the safety officer and for a first aider who works in the
 * office: to know it needs no right to answer it.
 */
export const officeHears = (hurt: boolean, ear: OfficeEar): boolean => (ear.answers && (ear.responder || ear.keepsCalls)) || (hurt && (ear.safety || ear.firstAider))

/** The people a kind is for when the site named no team. */
function kindsOwn(kind: CallKind): (ear: FloorEar) => boolean {
  if (kind === 'QUALITY') return (ear) => ear.inspector
  if (kind === 'MACHINE' || kind === 'MAINTENANCE') return (ear) => ear.technician
  return () => false
}

export function hearersOf(call: HeardCall, ears: readonly FloorEar[]): Heard {
  if (isTeamAskCode(call.code)) return { at: 'OFFICE', ...NOBODY }
  if (call.onOrder && askTo(call.code, call.chosen) === 'DESIGNER') return { at: 'DESIGN_DESK', ...NOBODY }

  // Only a team leader answers the ask for a locked basket.
  const hurt = isPerPersonCode(call.code)
  const able = ears.filter((ear) => ear.workerId !== call.callerId && (ear.answers || (hurt && ear.firstAider)) && (ear.leader || !isAccessAskCode(call.code)))
  const asked = new Map<string, FloorEar>()
  const ask = (who: (ear: FloorEar) => boolean): boolean => {
    const group = able.filter(who)
    for (const ear of group) asked.set(ear.workerId, ear)
    return group.length > 0
  }
  const has = (ear: FloorEar) => ear.on || (ear.rings && ringKindOf(call.code) === 'ONCE')
  const somebody = () => [...asked.values()].some(has)
  const leadsOneOf = (teamIds: readonly (string | null)[]) => (ear: FloorEar) => ear.leads.some((id) => teamIds.includes(id))
  const answer = (): Heard => ({ at: 'FLOOR', workerIds: [...asked.keys()], now: [...asked.values()].filter(has).map((ear) => ear.workerId) })

  const everyLeader = hurt || call.escalated
  const team = call.responderTeamId
  if (hurt) ask((ear) => ear.firstAider)
  ask(team !== null ? (ear) => ear.teamIds.includes(team) : kindsOwn(call.kind))
  if (team !== null && !everyLeader && somebody()) return answer()

  let leaderAsked = false
  for (const group of [leadsOneOf([call.callerTeamId, call.basketTeamId]), leadsOneOf(call.placeTeamIds), (ear: FloorEar) => ear.leader || ear.leads.length > 0]) {
    if (ask(group)) leaderAsked = true
    if (leaderAsked && !everyLeader && somebody()) return answer()
  }
  if (!somebody() || (hurt && call.unanswered)) ask(() => true)
  return answer()
}
