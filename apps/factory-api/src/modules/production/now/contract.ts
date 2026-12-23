import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { LATE_REASONS, LATE_STATES } from '@nexus/factory-domain/production/baskets/signals'
import { MAX_BASKETS_PER_ACT } from '@nexus/factory-domain/production/baskets/moves'
import { STEP_STATES } from '@nexus/factory-domain/production/baskets/steps'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { WORK_LEFT_UNITS } from '@nexus/factory-domain/production/now/pace'
import { NOW_ACTS, NOW_FILTERS, NOW_GROUPS, NOW_REASONS } from '@nexus/factory-domain/production/now/rows'
import { TITLE_MAX } from '@nexus/factory-domain/tasks/rules'
import { departmentLook } from '../baskets/board-contract'
import { lateView } from '../late-view'

/**
 * Production › Now (./now.ts): ONE read for the page, and the office's own acts on it that no other route has. Office only. No money anywhere,
 * not even hidden: the people who run production hold no right to it. A customer's name and an order's subject come only for a customer the
 * reader reaches; a worker's name only where the site shows names.
 */

const words = output({ it: z.string(), en: z.string(), i18n: z.record(z.string(), z.string()) })
const picture = output({ fileId: id(), src: z.string().nullable() }).nullable()

const basket = output({
  bundleId: id(),
  code: z.string(),
  workOrderId: id(),
  size: z.string(),
  /** What it is, and its pieces when not one garment. */
  label: z.string().nullable(),
  pieces: z.number().int().nullable(),
  departmentId: id().nullable(),
  ready: z.boolean(),
  state: z.enum(['WAITING', 'WORKING', 'PAUSED']),
  /** When it came to its step; null: it has stood there since it was printed. */
  since: instant().nullable(),
  /** Who works on it: the name where the site shows names; `someone`: somebody does, and the name is kept. */
  worker: z.string().nullable(),
  someone: z.boolean(),
  /** Who it is given to today, the same way. */
  given: output({ name: z.string().nullable() }).nullable(),
  first: z.boolean(),
  held: z.boolean(),
  /** Its own route, for Move and Route: each step's department and where the basket stands in it. */
  route: z.array(output({ operationId: id(), departmentId: id().nullable(), state: z.enum(STEP_STATES), added: z.boolean() })),
})

const call = output({
  id: id(),
  version: z.number().int(),
  bundleId: id().nullable(),
  code: z.string(),
  words,
  icon: z.string().nullable(),
  note: z.string().nullable(),
  place: z.string(),
  status: z.enum(OPEN_CALL_STATUSES),
  sentAt: instant(),
  /** Who asks: the name where the site shows names. */
  by: z.string().nullable(),
  /** It waits for the designer: it stands on the Design desk too. */
  designer: z.boolean(),
})

const hold = output({
  workOrderId: id().nullable(),
  holdId: id(),
  version: z.number().int(),
  /** PRODUCTION: whoever may hold work lets it go on; CUSTOMER: the customer's own pause; QUALITY: Quality lets it go on, with the code. */
  kind: z.enum(['PRODUCTION', 'CUSTOMER', 'QUALITY']),
  words,
  since: instant(),
})

const lateWarning = output({ id: id(), version: z.number().int(), days: z.number().int(), reason: z.enum(LATE_REASONS), state: z.enum(LATE_STATES), at: instant(), by: z.string().nullable() })

const row = output({
  key: z.string(),
  kind: z.enum(['ORDER', 'WORK', 'CALL']),
  /** Work of its own: a garment that came back and is mended. */
  repair: z.boolean(),
  orderId: id().nullable(),
  /** The order's number, or the work order's when no order stands behind it; null: a call that names no work. */
  number: z.string().nullable(),
  /** The order's subject (a reader of the order), else what is made. */
  title: z.string().nullable(),
  customer: output({ code: z.string().nullable(), name: z.string().nullable() }).nullable(),
  picture,
  due: businessDate().nullable(),
  late: lateView.nullable(),
  reason: z.enum(NOW_REASONS),
  act: z.enum(NOW_ACTS),
  group: z.enum(NOW_GROUPS),
  filters: z.array(z.enum(NOW_FILTERS)),
  /** The baskets the reason is about: the ones ticked first. */
  about: z.array(id()),
  /** The baskets at each department now, in route order; the ready ones last (departmentId null). */
  places: z.array(output({ departmentId: id().nullable(), baskets: z.number().int() })),
  /** The pieces of an order that is not started. */
  pieces: z.number().int().nullable(),
  baskets: z.array(basket),
  calls: z.array(call),
  /** The floor's "will be late": the open ones, and the last one answered (it may be answered again). */
  lates: z.array(lateWarning),
  holds: z.array(hold),
  /** The pieces that are made first, while the rest of each waits for the customer's yes (../one-first): what needs a person comes first. Empty: none, or everything is started. */
  firsts: z.array(output({ id: id(), version: z.number().int(), step: z.enum(['MAKING', 'WAITS', 'YES', 'CHANGE']), note: z.string().nullable(), /** The yes was for another version: which, and what changed. */ other: output({ en: z.string(), it: z.string() }).nullable(), /** What to ask when they say yes: is this piece changed to the version the order takes now? null: nothing. */ ask: output({ en: z.string(), it: z.string() }).nullable(), /** Its work was cancelled: nobody makes it any more. */ lost: z.boolean(), /** "Race suit · Black", for an order with several. */ label: z.string(), size: z.string() })),
  /** Beside them: the pieces of the order that wait for none of these and are not started. */
  others: z.number().int(),
  /** The pieces of a printed order that did not start: they still have no size. */
  leftOut: z.number().int(),
  /** The pieces of a printed order that have no work, and can start now. */
  toStart: z.number().int(),
  /** One piece can be made first: a product in a colour has two pieces or more. */
  oneFirst: z.boolean(),
  teams: z.array(output({ id: id(), name: z.string() })),
  /** The open work orders of the row; `shared`: it also carries another order's baskets, so a stop of it stops those too. */
  workOrders: z.array(output({ id: id(), number: z.string(), version: z.number().int(), held: z.boolean(), shared: z.boolean() })),
})

const holdReason = output({ code: z.string(), words, needsNote: z.boolean() })

export const nowContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: {
    200: output({
      today: businessDate(),
      asOf: instant(),
      departments: z.array(output({ department: departmentLook, baskets: z.number().int(), nobody: z.number().int(), work: output({ unit: z.enum(WORK_LEFT_UNITS), days: z.number().int() }).nullable() })),
      ready: output({ baskets: z.number().int(), orders: z.number().int() }),
      rows: z.array(row),
      /** Whom a basket is given to: the people of the sites that show names, free ones first; null: no such site here. */
      people: z.array(output({ workerId: id(), siteId: id(), name: z.string(), departmentIds: z.array(id()), teams: z.array(z.string()), works: z.array(z.string()), given: z.array(z.string()), elsewhere: z.boolean(), signedIn: z.boolean() })).nullable(),
      /** The teams an order may be given to; their figures null for a team too small to show one. */
      teams: z.array(output({ id: id(), siteId: id(), name: z.string(), leader: z.string().nullable(), baskets: z.number().int().nullable(), most: z.number().int().nullable(), takesNewOrders: z.boolean() })),
      /** Why work is put on hold: for a whole order, for a basket alone. */
      holdReasons: output({ order: z.array(holdReason), basket: z.array(holdReason) }),
      /** More baskets or orders than one read lists (the oldest are here). */
      more: z.boolean(),
    }),
  },
})

/** Every person of a site with the basket they have now, and the baskets nobody has (./teams.ts). */
export const teamsNowContract = defineContract({
  querystring: input({ siteId: id() }),
  response: {
    200: output({
      /** The site shows its workers' names in the office; false: the lists are empty and the page shows the teams only. */
      named: z.boolean(),
      asOf: instant(),
      people: z.array(
        output({
          workerId: id(),
          employeeId: id().nullable(),
          name: z.string(),
          teamIds: z.array(id()),
          departmentIds: z.array(id()),
          works: z.array(output({ bundleId: id(), name: z.string(), since: instant(), paused: z.boolean() })),
          given: z.array(output({ bundleId: id(), name: z.string() })),
          /** They work on something this reader may not see. */
          elsewhere: z.boolean(),
          free: z.boolean(),
        }),
      ),
      waiting: z.array(
        output({
          bundleId: id(),
          code: z.string(),
          size: z.string(),
          label: z.string().nullable(),
          /** Its order's number, else its work order's. */
          number: z.string(),
          departmentId: id().nullable(),
          since: instant().nullable(),
          due: businessDate().nullable(),
          late: lateView.nullable(),
          first: z.boolean(),
          teams: z.array(output({ id: id(), name: z.string() })),
        }),
      ),
    }),
  },
})

// ---- the office's own acts ------------------------------------------------------------------------------------------------------

/** "Do this first" from the office: set, or taken off; its Undo is the same with `on` turned round, for the baskets that changed. */
export const firstContract = defineContract({
  body: input({ bundleIds: z.array(id()).min(1).max(MAX_BASKETS_PER_ACT), on: z.boolean() }),
  response: { 200: output({ changed: z.array(id()) }) },
})

/** A solved call opened again: it waits as it did before. */
export const reopenContract = defineContract({
  params: input({ callId: id() }),
  body: input({ version: z.number().int().min(1).optional() }),
  response: { 200: output({ call: output({ id: id(), status: z.enum(OPEN_CALL_STATUSES), version: z.number().int() }) }) },
})

/** "Ask Sales…": one card on the Today of the person who may answer for this customer, in the asker's own words. Its Undo is the task's (POST /tasks/:id/status, CANCELLED). */
export const askSalesContract = defineContract({
  params: input({ orderId: id() }),
  body: input({ title: z.string().trim().min(3).max(TITLE_MAX), note: z.string().trim().min(1).max(500).optional() }),
  /** `asked`: who has it now; null: nobody holds the right yet, the card waits for one. */
  response: { 201: output({ task: output({ id: id(), version: z.number().int() }), asked: z.string().nullable() }) },
})

/** "Ask for a new team…": one card on the Today of a person who may make one. */
export const askTeamContract = defineContract({
  body: input({ siteId: id(), title: z.string().trim().min(3).max(TITLE_MAX), note: z.string().trim().min(1).max(500).optional() }),
  response: { 201: output({ task: output({ id: id(), version: z.number().int() }), asked: z.string().nullable() }) },
})
