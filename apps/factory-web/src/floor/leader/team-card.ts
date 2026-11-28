import { z } from 'zod'
import { missingStep, TEAM_ASK_KINDS, TEAM_MISSING_LIMITS, type TeamAskKind } from '@nexus/factory-domain/production/baskets/team-day'
import type { ApiClient } from '../../lib/api/client'
import type { BasketTeam } from '../basket/api'
import { onlineFirst, type KeepsActions } from '../queue/online-first'
import { floorWrite } from '../tasks/shared/task-api'
import type { TickState } from '../tasks/shared/view/TaskParts'

/**
 * owb-fl-lm4 (S5 LM round; design prototype teams.js leaderTeamCard, teamNeedModal, teamShort, teamAsk) — the team leader's Team card
 * writes and what the card shows:
 *
 *   People missing today   − / + (square buttons; − held at 0, + held at 9): a NUMBER of the team, never a name. Each tap sends the
 *                          number it shows (the last tap stands), online first, kept on the phone with no network (floor-sync
 *                          `production.team.missing`).
 *   Ask the office         ONE purple button → a window of three purple tiles (More people today · Another team for an order ·
 *                          Too much work this week); one tap sends it and closes the window (floor-sync `production.team.ask`).
 *                          While the team has an open ask: "The office is told" in yellow in place of the button.
 * One tick: saved on this phone; two ticks: the office has it (the queue's ticks, as the leader's other taps).
 */

export { TEAM_ASK_KINDS, TEAM_MISSING_LIMITS, type TeamAskKind }

/** The three tiles of the window in the design's order: the ask, its words (floor-board `leader.<key>`), its icon. */
export const TEAM_NEEDS: readonly { readonly kind: TeamAskKind; readonly key: 'needPeople' | 'needTeam' | 'needLess'; readonly icon: 'users' | 'swap' | 'hourglass' }[] = Object.freeze([
  { kind: 'PEOPLE', key: 'needPeople', icon: 'users' },
  { kind: 'TEAM', key: 'needTeam', icon: 'swap' },
  { kind: 'LESS', key: 'needLess', icon: 'hourglass' },
])

/** What the Team card's write part shows. */
export interface TeamCardModel {
  /** The number shown: the one being sent (or kept on this phone), else the read's. */
  readonly missing: number
  /** − may run (above 0) · + may run (below 9). */
  readonly canLess: boolean
  readonly canMore: boolean
  /** A tap is on its way: the buttons wait. */
  readonly busy: boolean
  /** The team has an open ask (the read's, or one kept on this phone): "The office is told" in place of the button. */
  readonly told: boolean
  /** The ticks of the last tap (one: saved here; two: the office has it), or null. */
  readonly ticks: TickState | null
  /** The last refusal or failure, in words, or null. */
  readonly said: string | null
}

/** The card's state from the read and what this phone holds. */
export function teamCardOf(team: Pick<BasketTeam, 'missing' | 'ask'>, local: { readonly missing: number | null; readonly askKept: boolean; readonly busy: boolean; readonly ticks: TickState | null; readonly said: string | null }): TeamCardModel {
  const missing = local.missing ?? team.missing
  return {
    missing,
    canLess: missing > TEAM_MISSING_LIMITS.min,
    canMore: missing < TEAM_MISSING_LIMITS.max,
    busy: local.busy,
    told: team.ask !== null || local.askKept,
    ticks: local.ticks,
    said: local.said,
  }
}

/** The number one − or + makes, or null when it stays (− at 0, + at 9). */
export function nextMissing(current: number, step: -1 | 1): number | null {
  const next = missingStep(current, step)
  return next === current ? null : next
}

const missingAnswer = z.object({ missing: z.number().int(), missingSet: z.boolean().optional() })
const askAnswer = z.object({ ask: z.object({ callId: z.string(), kind: z.enum(TEAM_ASK_KINDS), at: z.string() }) })

/** People missing today: the number shown, online first (kept on the phone with no network). */
export function setTeamMissing(api: ApiClient, queue: KeepsActions, online: boolean, missing: number) {
  const body = { missing }
  return onlineFirst(queue, {
    online,
    kind: 'production.team.missing',
    payload: body,
    attempt: (clientEventId) => floorWrite(api, 'POST', '/production/baskets/team/missing', { body: { ...body, clientEventId }, schema: missingAnswer, idempotencyKey: clientEventId }),
  })
}

/** Ask the office for help: one of the three asks, online first (kept on the phone with no network). */
export function askTeamOffice(api: ApiClient, queue: KeepsActions, online: boolean, kind: TeamAskKind) {
  const body = { kind }
  return onlineFirst(queue, {
    online,
    kind: 'production.team.ask',
    payload: body,
    attempt: (clientEventId) => floorWrite(api, 'POST', '/production/baskets/team/ask', { body: { ...body, clientEventId }, schema: askAnswer, idempotencyKey: clientEventId }),
  })
}

/** A refusal that says the office has the team's ask already (a second ask, or a second phone): the card shows it told. */
export const isAskOpen = (problem: { readonly kind: string; readonly code?: string }): boolean => problem.kind === 'refused' && problem.code === 'ASK_OPEN'
