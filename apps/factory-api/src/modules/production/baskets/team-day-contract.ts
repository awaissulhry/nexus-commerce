import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { TEAM_ASK_KINDS, TEAM_MISSING_LIMITS } from '@nexus/factory-domain/production/baskets/team-day'
import { CLIENT_SCAN_ID } from '@nexus/factory-domain/production/scans/rules'

/**
 * The team leader's Team card writes and the office's line of them (owb- order workflow, S5 LM round, owb-fl-lm4; design prototype
 * teams.js leaderTeamCard, teamNeedModal, teamsPage "Asked by a team leader"). floor.lead on the floor (offline as
 * production.team.missing / production.team.ask with the same body); the office reads with production.calls.view and says Done with
 * today's POST /production/calls/:callId/solve (production.calls.answer). No money, no customer, a person's name only where the site
 * names workers.
 */

const clientEventId = z.string().regex(CLIENT_SCAN_ID, 'Expected 8 to 64 letters, digits, dots, colons, underscores or hyphens.')

export const missingBody = input({
  /** How many of the leader's team are missing today: 0 to 9 (a number, never who). */
  missing: z.number().int().min(TEAM_MISSING_LIMITS.min).max(TEAM_MISSING_LIMITS.max),
  /** The phone's id for the tap (A1 §3.8): one tap, once, also from the offline queue. */
  clientEventId,
  occurredAt: instant().optional(),
})
export type MissingBody = z.infer<typeof missingBody>

const missingAnswer = output({
  teamId: id(),
  /** The site's business day ('YYYY-MM-DD'). */
  day: z.string(),
  missing: z.number().int(),
  missingSet: z.boolean(),
  replayed: z.boolean(),
})
export const missingContract = defineContract({ body: missingBody, response: { 200: missingAnswer } })

export const askBody = input({
  /** More people today · another team for an order · too much work this week. */
  kind: z.enum(TEAM_ASK_KINDS),
  clientEventId,
  occurredAt: instant().optional(),
})
export type AskBody = z.infer<typeof askBody>

const askAnswer = output({
  ask: output({ callId: id(), kind: z.enum(TEAM_ASK_KINDS), at: instant() }),
  replayed: z.boolean(),
})
export const askContract = defineContract({ body: askBody, response: { 201: askAnswer, 200: askAnswer } })

export const teamAsksContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: {
    200: output({
      /** The open asks of the team leaders, oldest first, of the sites the reader reaches. */
      asks: z.array(
        output({
          callId: id(),
          siteId: id(),
          team: output({ id: id(), name: z.string(), pictureKind: z.string(), pictureIcon: z.string().nullable(), pictureColour: z.string().nullable() }),
          kind: z.enum(TEAM_ASK_KINDS),
          at: instant(),
          /** Who asked: the leader's name only where the site names workers; else null. */
          by: z.string().nullable(),
          version: z.number().int(),
          /** The reader may say Done (production.calls.answer at the call's site). */
          canDone: z.boolean(),
        }),
      ),
      more: z.boolean(),
    }),
  },
})
