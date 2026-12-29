import { inWords } from '@nexus/factory-domain/core/errors'
import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { teamBasketRow } from './board-contract'
import { basketPictureView } from './pictures-contract'

/**
 * S5 N25 (owner round 2026-12-17; session-5 plan.md § 2 N25 "the same in the office") — who has what, for the office: the person window of
 * Production › Teams (`teamId`: the team's people and their baskets) and the basket window's "Give it to" (`bundleId`: the people of the
 * basket's site with their state, and that basket). The same shape as the leader's own read (GET /production/baskets/team), so ONE web
 * part draws both. Exactly one of the two. No money, no figure of one person; names only where the site names workers and its PERFORMANCE
 * gate lets the office see them (`named` false: no people at all).
 */
export const handsContract = defineContract({
  querystring: input({ teamId: id().optional(), bundleId: id().optional() }).refine((query) => (query.teamId === undefined) !== (query.bundleId === undefined), { ...inWords('Name a team or a basket, one of the two.', 'Indica una squadra o un cesto, uno dei due.'), path: ['teamId'] }),
  response: {
    200: output({
      team: output({ id: id(), name: z.string() }).nullable(),
      named: z.boolean(),
      orders: z.array(
        output({
          salesOrderId: id().nullable(),
          customerCode: z.string().nullable(),
          picture: basketPictureView.nullable(),
          baskets: z.array(teamBasketRow),
          subject: z.string().nullable(),
          number: z.string().nullable(),
          due: businessDate().nullable(),
        }),
      ),
      /**
       * `employeeId`: the person of People (the Teams page taps a member by it). `elsewhere`: works on a basket that is not in this answer;
       * `otherGiven`: was given one today that is not in it (never which).
       */
      people: z.array(
        output({
          key: z.string(),
          employeeId: id().nullable(),
          name: z.string().nullable(),
          holds: output({ bundleId: id(), code: z.string() }).nullable(),
          elsewhere: z.boolean(),
          working: z.array(z.string()),
          given: z.array(z.string()),
          otherGiven: z.boolean(),
          signedIn: z.boolean().nullable(),
          signedInAt: instant().nullable(),
        }),
      ),
      /** More baskets or people than one read lists. */
      more: z.boolean(),
      asOf: instant(),
    }),
  },
})
