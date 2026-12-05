import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { STRUCTURE_CHANGE_KINDS } from '@nexus/factory-domain/production/structures/changes'
import { STRUCTURE_CATEGORIES, STRUCTURE_FROM, STRUCTURE_LIMITS } from '@nexus/factory-domain/production/structures/rules'
import { WHO_FACES } from '@nexus/factory-domain/sales/order-log/faces'
import { pictureOut } from '../order-teams/contract'

/**
 * Order structures and their rules (owb-ss6 steps 6.2, 6.3; build/briefs/owb-ss6.md § Shape — FIXED: web B codes against it).
 * Office only; nothing here carries money, and the customer never reads any of it. The company of a list or a new structure is
 * the screen's (`x-factory-company`); a rule's is its structure's; an order's its own.
 */

const version = z.number().int().min(1)
const category = z.enum(STRUCTURE_CATEGORIES)
/** A note: blank is none. */
const noteIn = z.string().trim().max(STRUCTURE_LIMITS.note)

// ---- owr-s3-4 step 4 (R6 B6; design rules.js "1 · The route"): where a structure's steps come from ----------------------------------
const ROUTE_KINDS = ['PRODUCT', 'TEMPLATE', 'OWN'] as const
/** Minutes per piece: 0 to 10000 with up to three decimals, as a plain decimal string. */
const minutesIn = z.string().regex(/^\d{1,5}(\.\d{1,3})?$/, 'Expected minutes such as 12 or 12.5.').refine((value) => Number(value) <= 10_000, 'At most 10000 minutes.')
/** "1 · The route": As the product says · a ready-made route · Its own route (its steps in order: a department and its minutes). */
export const structureRouteIn = z.discriminatedUnion('kind', [
  input({ kind: z.literal('PRODUCT') }),
  input({ kind: z.literal('TEMPLATE'), templateId: id() }),
  input({ kind: z.literal('OWN'), steps: z.array(input({ departmentId: id(), minutes: minutesIn.nullable().optional() })).min(1).max(40) }),
])
const structureRouteOut = output({
  kind: z.enum(ROUTE_KINDS),
  /** The ready-made route (TEMPLATE), or null; `closed`: closed since it was named (it stays named; the screen says so). */
  template: output({ id: id(), name: z.string(), closed: z.boolean() }).nullable(),
  /** The steps it has now (the ready-made route's or its own), in order; none: "As the product says". */
  steps: z.array(output({ seq: z.number().int(), departmentId: id(), minutes: z.string().nullable() })),
})
// ---- end owr-s3-4 ----------------------------------------------------------------------------------------------------------------

export const structureRowOut = output({
  id: id(),
  name: z.string(),
  teams: z.array(
    output({
      id: id(),
      name: z.string(),
      picture: pictureOut,
      /**
       * owr-a-f8c: Confirm gives this team to an order (a team of the structure's company, ACTIVE and taking orders: handlers.ts
       * structurePlanOf); false: named here, never given (closed, or taking no orders). The row stays: the structure still names it.
       */
      takesOrders: z.boolean(),
    }),
  ),
  /** Its office people: name and role word (the names of the office roles they hold, owb-ss-lm4c) — never a personal field. */
  people: z.array(output({ userId: id(), name: z.string(), role: z.string() })),
  note: z.string().nullable(),
  closed: z.boolean(),
  /** The open rules that give it. */
  usedByRules: z.number().int(),
  /** The open orders not printed yet a line of which follows it now (count, and the first 5) — the list's only (owb-ss-lm4b). */
  openOrders: output({ count: z.number().int(), orders: z.array(output({ id: id(), number: z.string() })) }).optional(),
  /** owr-s3-4 (R6 B6): "1 · The route". */
  route: structureRouteOut.optional(),
  version: z.number().int(),
})

export const ruleRowOut = output({
  id: id(),
  sortOrder: z.number().int(),
  party: output({ id: id(), name: z.string() }).nullable(),
  category: z.string().nullable(),
  structure: output({ id: id(), name: z.string(), closed: z.boolean() }),
  active: z.boolean(),
  note: z.string().nullable(),
  closed: z.boolean(),
  /** "Never used": a rule above takes all its orders (deadBecause names it). */
  dead: z.boolean(),
  deadBecause: output({ ruleId: id() }).nullable(),
  /** The open orders not printed yet that this rule gives their structure now (count, and the first 5). */
  fitsNow: output({ count: z.number().int(), orders: z.array(output({ id: id(), number: z.string() })) }),
  version: z.number().int(),
})

const structureParams = input({ structureId: id() })
const ruleParams = input({ ruleId: id() })
const closeBody = input({ version: version.optional() }).optional()

export const listStructuresContract = defineContract({
  response: { 200: output({ structures: z.array(structureRowOut), may: output({ manage: z.boolean() }) }) },
})

/**
 * The office people a structure may name (its window's picker): active office users, by name, each with its role word (the names of
 * the office roles it holds, "Sales · Night shift lead"; owb-ss-lm4c) — never a personal field; `complete` false when more are left.
 */
export const structurePeopleContract = defineContract({
  response: { 200: output({ people: z.array(output({ id: id(), name: z.string(), role: z.string() })), complete: z.boolean() }) },
})

/** A rule's "when" in a change: its customer (one the reader reaches, by name) or any, its category or any. */
const changeWhenOut = output({ party: output({ id: id(), name: z.string() }).nullable(), category: z.string().nullable() })
const changeNamedOut = output({ id: id(), name: z.string() })

/**
 * "Changes" (owb-ss-lm4c; prototype rules.js rulesPage S.ruleLog): who changed a rule, a structure or one order's structure by hand,
 * and when — newest first, ONE row per change (a command's audit rows of one request: a new rule and the others it moved are one
 * change). Typed facts, never a raw audit value; the words are the web's. `who` through the base's faces (office door).
 */
export const structureChangeOut = output({
  /** The change's audit row (the lead row of its request). */
  id: id(),
  at: z.string(),
  who: output({ face: z.enum(WHO_FACES), name: z.string().nullable() }),
  kind: z.enum(STRUCTURE_CHANGE_KINDS),
  /** A rule's place: where it went (added, moved, opened again), its number before (closed), its number now (changed, on/off; null when closed since). */
  place: z.number().int().nullable(),
  /** A rule's when (after the change) and, for a changed rule, before it. */
  when: changeWhenOut.nullable(),
  wasWhen: changeWhenOut.nullable(),
  /** The rule's structure (after), the structure itself (its name at the change), the structure an order took by hand (null: the normal way). */
  structure: changeNamedOut.nullable(),
  wasStructure: changeNamedOut.nullable(),
  /** One order by hand: the order. */
  order: output({ id: id(), number: z.string() }).nullable(),
})

export const structureChangesContract = defineContract({
  response: { 200: output({ changes: z.array(structureChangeOut), count: z.number().int() }) },
})

export const createStructureContract = defineContract({
  body: input({
    name: z.string().trim().min(1).max(STRUCTURE_LIMITS.name),
    teamIds: z.array(id()).max(STRUCTURE_LIMITS.teams),
    peopleUserIds: z.array(id()).max(STRUCTURE_LIMITS.people),
    note: noteIn.optional(),
    route: structureRouteIn.optional(), // owr-s3-4
  }),
  response: { 200: structureRowOut, 201: structureRowOut },
})

export const updateStructureContract = defineContract({
  params: structureParams,
  body: input({
    version,
    name: z.string().trim().min(1).max(STRUCTURE_LIMITS.name).optional(),
    teamIds: z.array(id()).max(STRUCTURE_LIMITS.teams).optional(),
    peopleUserIds: z.array(id()).max(STRUCTURE_LIMITS.people).optional(),
    note: noteIn.nullable().optional(),
    route: structureRouteIn.optional(), // owr-s3-4
  }),
  response: { 200: structureRowOut },
})

export const closeStructureContract = defineContract({ params: structureParams, body: closeBody, response: { 200: structureRowOut } })

export const listRulesContract = defineContract({
  response: {
    200: output({
      rules: z.array(ruleRowOut),
      neverUsed: z.number().int(),
      /** The open orders not printed yet chosen by hand, and those no rule gives anything (they go the normal way) — owb-ss-lm4b. */
      byHand: z.number().int(),
      normalNow: z.number().int(),
      may: output({ write: z.boolean() }),
    }),
  },
})

export const createRuleContract = defineContract({
  body: input({
    partyId: id().nullable(),
    category: category.nullable(),
    structureId: id(),
    note: noteIn.optional(),
    /** Its place on the list (1 first); without it, above the first rule that would take all its orders (rulePlace). */
    place: z.number().int().min(1).max(10_000).optional(),
  }),
  response: { 200: ruleRowOut, 201: ruleRowOut },
})

export const updateRuleContract = defineContract({
  params: ruleParams,
  body: input({
    version,
    partyId: id().nullable().optional(),
    category: category.nullable().optional(),
    structureId: id().optional(),
    active: z.boolean().optional(),
    note: noteIn.nullable().optional(),
  }),
  response: { 200: ruleRowOut },
})

export const orderRulesContract = defineContract({
  body: input({ ids: z.array(id()).min(1).max(500) }),
  response: { 200: output({ rules: z.array(ruleRowOut) }) },
})

export const closeRuleContract = defineContract({ params: ruleParams, body: closeBody, response: { 200: ruleRowOut } })

export const orderStructureOut = output({
  orderId: id(),
  /** The order's head (owb-ss-lm4b): its number, status and customer; its subject (owb-ss-lm4e: its request's, else the customer's reference). */
  order: output({ number: z.string(), subject: z.string().nullable(), status: z.string(), party: output({ id: id(), name: z.string() }) }),
  /** Its FIRST print happened: the work started, it keeps its structure. */
  printed: z.boolean(),
  /** The work started (a FIRST print, or the order is past Confirmed): nothing changes its structure (owb-ss-lm4d). */
  started: z.boolean(),
  byHand: output({ structureId: id().nullable(), why: z.string(), by: z.string(), at: z.string() }).nullable(),
  lines: z.array(
    output({
      salesOrderLineId: id(),
      /** The line's words (style, name, colour): never a price. */
      label: z.string(),
      /** Its style's product type (what a rule reads; owb-ss-lm4b: the window reads the rules per category). */
      category: z.string().nullable(),
      structure: output({ id: id(), name: z.string() }).nullable(),
      rule: output({ id: id() }).nullable(),
      from: z.enum(STRUCTURE_FROM),
      why: z.string(),
      /** Kept at the first print (OrderLineStructureKept). */
      kept: z.boolean(),
      /**
       * What it kept (owb-ss-lm4c; prototype planKeep, planKeptHTML): the structure's name and the rule's when at the print (null on a
       * row kept before they were kept), the structure's teams (a team that still exists with its picture) and its office people, by
       * name. owr-s3-fin1 (prototype rules.js:85 `snap.steps`): the steps of the route it kept (a ready-made one or its own, owr-s3-4),
       * each its department, in order; none: as the product says (or kept before owr-s3-4). null on a line not kept.
       */
      /** Its garment picture (owb-ss-lm4e): the style's main picture as its small preview, presigned (null: none, or no files.read). */
      picture: output({ url: z.string(), expiresAt: z.string() }).nullable(),
      keptAs: output({
        name: z.string().nullable(),
        when: changeWhenOut.nullable(),
        teams: z.array(output({ id: id(), name: z.string(), picture: pictureOut.nullable() })),
        people: z.array(output({ id: id(), name: z.string() })),
        steps: z.array(output({ departmentId: id() })),
      }).nullable(),
    }),
  ),
  may: output({ change: z.boolean() }),
})

const orderParams = input({ orderId: id() })

export const orderStructureContract = defineContract({ params: orderParams, response: { 200: orderStructureOut } })

export const putOrderStructureContract = defineContract({
  params: orderParams,
  body: input({ structureId: id().nullable(), why: z.string().trim().min(STRUCTURE_LIMITS.whyMin).max(STRUCTURE_LIMITS.why) }),
  response: { 200: orderStructureOut },
})

export const endOrderStructureContract = defineContract({ params: orderParams, response: { 200: orderStructureOut } })

export const customerRulesContract = defineContract({
  params: input({ partyId: id() }),
  response: { 200: output({ rules: z.array(ruleRowOut), may: output({ write: z.boolean() }) }) },
})

// ---- owr-s3-4 step 5 (G5, walk 122): "what the new rule does now" (W2's shape, shared-asks 02:32 c) ----------------------------
const structureSide = output({ structureId: id().nullable(), name: z.string().nullable() })
export const rulePreviewContract = defineContract({
  querystring: input({
    /** The rule being changed (its place is kept); none: a NEW rule, placed where it would be made (rulePlace). */
    ruleId: id().optional(),
    /** None: any customer. */
    partyId: id().optional(),
    /** None: any category. */
    category: z.enum(STRUCTURE_CATEGORIES).optional(),
    structureId: id(),
  }),
  response: {
    200: output({
      /** The open orders not started yet that the rule would give their structure: orders, lines, the first orders named. */
      fits: output({ count: z.number().int(), lines: z.number().int(), orders: z.array(output({ id: id(), number: z.string() })) }),
      /** Each line whose structure CHANGES (from → to; structureId and name null: the normal way), the first ones. */
      changes: z.array(output({ orderId: id(), orderNumber: z.string(), lineId: id(), label: z.string(), from: structureSide, to: structureSide })),
      /** Where the rule would stand on the list (1 first). */
      place: z.number().int(),
    }),
  },
})

// ---- owr-s3-fin3 (finish audit row 21; prototype rules.js:130): the routes made on ONE product for ONE customer, read before the rules ----
/**
 * The CUSTOMER routes of each style's current revision (its RELEASED one, else its newest DRAFT) the reader may see, with their style
 * and customer by name — the page's last note, each a link to the product's routing. Names only: no step, no minute.
 */
export const customerRoutesContract = defineContract({
  response: {
    200: output({
      routes: z.array(
        output({
          id: id(),
          name: z.string(),
          style: output({ id: id(), code: z.string(), name: z.string() }),
          revisionId: id(),
          party: output({ id: id(), name: z.string() }),
        }),
      ),
    }),
  },
})
