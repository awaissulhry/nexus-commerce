import { z } from 'zod'
import { businessDate, defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { MAX_ORDER_TEAMS, ORDER_TEAM_MODES } from '@nexus/factory-domain/production/order-teams/rules'
import { PICTURE_KINDS } from '@nexus/factory-domain/people/teams/picture'
import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
import { lateView } from '../late-view'

/**
 * Teams own the work (owb-ss5 step 5.1; build/briefs/owb-ss5.md § Shape — FIXED: web B codes against it). Office only. A team's
 * figure (baskets in work, missing today, late, an order's baskets in its column) is null for a team smaller than its company's
 * smallest group (people settings `minimumGroupSize`): never a figure about one person. The customer is named by its CODE.
 */

/** owb-ss-lm3f: where an order stands in one department of its route (progress.ts). */
export const DEPT_STATES = ['DONE', 'NOW', 'NEXT'] as const

export const pictureOut = output({ kind: z.enum(PICTURE_KINDS), icon: z.string().nullable(), colour: z.string().nullable(), letters: z.string() })

export const teamFaceOut = output({
  id: id(),
  name: z.string(),
  picture: pictureOut,
  leader: output({ employeeId: id(), name: z.string() }).nullable(),
  people: z.number().int().nullable(),
})

const factsOut = output({
  inWork: z.number().int().nullable(),
  maxBaskets: z.number().int().nullable(),
  workedForCustomer: z.boolean(),
  takesNewOrders: z.boolean(),
  overLimit: z.boolean(),
  missingToday: z.number().int().nullable(),
  late: z.number().int().nullable(),
})

export const orderTeamsOut = output({
  orderId: id(),
  version: z.number().int(),
  printed: z.boolean(),
  /** Restricted on the floor: only the team leaders and who is named for it see its baskets, with a team or without. */
  restricted: z.boolean(),
  mode: z.enum(ORDER_TEAM_MODES),
  plannedBaskets: z.number().int(),
  rows: z.array(output({ team: teamFaceOut, inCharge: z.boolean(), basketShare: z.number().int().nullable(), givenBy: z.enum(['USER', 'RULE']), facts: factsOut })),
  may: output({ give: z.boolean(), ask: z.boolean() }),
})

export const orderTeamsContract = defineContract({
  params: input({ orderId: id() }),
  response: { 200: orderTeamsOut },
})

export const putOrderTeamsContract = defineContract({
  params: input({ orderId: id() }),
  body: input({
    version: z.number().int().min(1),
    rows: z.array(input({ teamId: id(), inCharge: z.boolean(), basketShare: z.number().int().min(1).nullable() })).max(MAX_ORDER_TEAMS),
    why: z.string().trim().min(1).max(500).optional(),
  }),
  response: { 200: orderTeamsOut },
})

export const teamAskContract = defineContract({
  params: input({ orderId: id() }),
  // owr-s3-fin2 (finish audit row 17; prototype teams.js:152 teamAskSales): "Ask for another team" is ONE press — the why is optional
  body: input({ why: z.string().trim().min(3).max(500).optional() }),
  response: { 200: output({ taskId: id() }), 201: output({ taskId: id() }) },
})

export const teamsBoardContract = defineContract({
  /** N33: `f`, the filter bar's term (factory-domain views/filters, TEAMS_BOARD_FILTERS): it narrows the columns' orders, never the teams, their load or `counts`. */
  querystring: input({ siteId: id(), f: filterTerm() }),
  response: {
    200: output({
      /** N33: the page's head line: the orders with a team and with none, of the whole board. */
      counts: output({ withTeam: z.number().int(), noTeam: z.number().int() }),
      columns: z.array(
        output({
          /** null: "No team yet". */
          team: teamFaceOut.nullable(),
          load: output({ inWork: z.number().int().nullable(), maxBaskets: z.number().int().nullable() }),
          /** Mark codes: OVER_LIMIT, NO_NEW_ORDERS, MISSING_TODAY:<n>, LATE:<n> (rules.ts teamMarks); the words are the web's. */
          marks: z.array(z.string()),
          /** owb-ss-lm3c: `started` = past Confirmed (in production); `share` = the column team's baskets when the teams split them (null: together, no team, or a small team). */
          orders: z.array(output({ orderId: id(), number: z.string(), customerCode: z.string(), baskets: z.number().int().nullable(), inCharge: z.boolean(), due: businessDate().nullable(), late: z.boolean(), started: z.boolean(), share: z.number().int().nullable(),
            /** Late by the one rule every page asks (`late` = this is not null): the promised day is over, or the floor says it will be. */
            lateBy: lateView.nullable(),
            /** owb-ss-lm3f: the customer — its name only for an office reader with orders.view over it (else null); the order's subject likewise. */
            customer: output({ code: z.string(), name: z.string().nullable() }),
            subject: z.string().nullable(),
            /** owb-ss-lm3f: the order's route by department, the least-far basket deciding (progress.ts); [] when not known. */
            departments: z.array(output({ no: z.number().int(), tone: z.string(), name: z.string(), state: z.enum(DEPT_STATES) })),
            /** owr-s3-fin2 (prototype teams.js:61 "on a chain"): a live work order of the order runs on a line (a chain). */
            onChain: z.boolean(),
          })),
        }),
      ),
      /** workedFor: the customers (codes) the team was ever given an order of, each with its last time, the most recent first. */
      teams: z.array(teamFaceOut.extend({ takesNewOrders: z.boolean(), workedFor: z.array(output({ customerCode: z.string(), last: z.string() })) })),
    }),
  },
})
