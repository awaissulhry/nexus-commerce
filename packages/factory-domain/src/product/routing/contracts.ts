import { filterTerm } from '../../views/filters/term' // N33
import { z } from 'zod'
import { bothWords, id, input, instant, output, unitPrice } from '../../core/contracts'
import { fitsDecimal } from '../../core/money'
import { money } from '../../money/marked'
import { bomRevisionView } from '../bom/contracts'
import { localisedNames } from '../materials/contracts'
import { REVISION_STATUSES } from '../styles/revisions'
import { STYLE_STATUSES } from '../styles/rules'
import { MAX_INSTRUCTIONS, MINUTES_INPUT_SCALE, MINUTES_PRECISION, MINUTES_SCALE, OPERATION_CODE, OPERATION_CODE_RULE, OPERATION_STATUSES, WORK_CENTRE_KINDS } from './operations'
import { MAX_PARALLEL_GROUP } from './parallel'
import { MAX_ROUTING_STEPS, ROUTE_ERRORS, ROUTE_WARNINGS, ROUTING_ISSUE_CODES } from './rules'
import { MAX_TRANSIT_DAYS } from './subcontract'

/**
 * The operation library's and the routing's contracts (plan A1 D2; A2 SCR-049 "Libraries: operations", SCR-043
 * "Style › Routing & minutes"): what apps/factory-api's modules/product/operations and modules/product/routing accept
 * and answer, and what the web's typed client reads. No money: the labour cost of the minutes is the cost sheet's
 * (B-W1-16). Minutes travel as plain decimal strings ("96.5"); a typed value with more than 3 decimals is rounded half
 * up to 3 (factory-domain product/routing/operations minutesOf). Every routing write sends the REVISION's `version`
 * (COL-078): a revision's BOM and routing are one versioned record.
 *
 * W2a (PRD-120): a step's subcontract details (./subcontract) carry the workshop's fee per piece, marked `money.cost`:
 * the API drops it from the answer of a caller without the cost grain and refuses a request that sends one without it.
 */

const text = (max: number) => z.string().trim().min(1).max(max)
const version = () => z.number().int().min(1)
const code = () => z.string().trim().toUpperCase().regex(OPERATION_CODE, { message: `Expected ${OPERATION_CODE_RULE}.` })
/** Typed standard minutes per garment: above 0 (checked by the rules), at most 7 digits and 6 decimals (rounded to 3). */
const minutes = () =>
  z.string().refine((value) => /^\d+(?:\.\d+)?$/.test(value) && fitsDecimal(value, MINUTES_PRECISION - MINUTES_SCALE + MINUTES_INPUT_SCALE, MINUTES_INPUT_SCALE), {
    message: `Expected minutes with at most ${MINUTES_PRECISION - MINUTES_SCALE} digits and ${MINUTES_INPUT_SCALE} decimals.`,
  })
const kind = () => z.enum(WORK_CENTRE_KINDS)

// ---- the operation library (SCR-049) -----------------------------------------------------------------------------------

const editable = {
  name: text(200),
  /** The name per language (it, en): the floor screen shows the worker's. */
  nameI18n: localisedNames().nullish(),
  /** The department: the kind of work centre it runs at. */
  workCentreKind: kind(),
  /** Flat-bed, post-bed, twin-needle, skiving, press, laser … */
  machineType: text(60).nullish(),
  skill: text(60).nullish(),
  /** Per garment (SMV). */
  standardMinutes: minutes(),
  /** How it is done, for the traveller and the floor screen. */
  instructions: text(MAX_INSTRUCTIONS).nullish(),
}

export const createOperationBody = input({
  /** The company it belongs to; left out or null: tenant-wide (every company of the tenant). */
  companyId: id().nullish(),
  code: code(),
  ...editable,
})
export type CreateOperationBody = z.output<typeof createOperationBody>

/** A change: only the fields sent change (null clears an optional one). The code changes only while no routing uses it. */
export const updateOperationBody = input(editable)
  .partial()
  .extend({ version: version(), code: code().optional() })
export type UpdateOperationBody = z.output<typeof updateOperationBody>

export const operationStatusBody = input({ version: version(), reason: text(500).optional() })
export type OperationStatusBody = z.output<typeof operationStatusBody>

/** The list's filters (SCR-049): a search over code, name, machine and skill; kinds as `CUTTING,SEWING`. */
export const listOperationsQuery = input({
  q: z.string().trim().max(100).optional(),
  /** N33: the filter bar's term. */
  f: filterTerm(),
  kind: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined || value.trim() === '') return undefined
      const kinds = [...new Set(value.split(',').map((part) => part.trim().toUpperCase()))]
      if (kinds.some((entry) => !(WORK_CENTRE_KINDS as readonly string[]).includes(entry))) {
        ctx.addIssue({ code: 'custom', message: `Expected kinds from ${WORK_CENTRE_KINDS.join(', ')}.` })
        return z.NEVER
      }
      return kinds as (typeof WORK_CENTRE_KINDS)[number][]
    }),
  status: z.enum([...OPERATION_STATUSES, 'ALL']).default('ACTIVE'),
  /** UNUSED: in no routing; DIFFERS: a draft or released routing has other minutes than the library. */
  usage: z.enum(['UNUSED', 'DIFFERS']).optional(),
  /** Exactly this company's operations and the tenant-wide ones (null: every company the caller sees). */
  companyId: id().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** `nextCursor` of the previous page, as it came. */
  cursor: z.string().max(200).optional(),
})
export type ListOperationsQuery = z.output<typeof listOperationsQuery>

const operationFields = {
  id: id(),
  companyId: id().nullable(),
  code: z.string(),
  name: z.string(),
  nameI18n: localisedNames().nullable(),
  workCentreKind: kind(),
  machineType: z.string().nullable(),
  skill: z.string().nullable(),
  standardMinutes: z.string(),
  status: z.enum(OPERATION_STATUSES),
  /** Style revisions (any status) whose routing names it. */
  usedIn: z.number().int(),
  /** Draft or released revisions where a step of it has other minutes than the library. */
  differing: z.number().int(),
  version: z.number().int(),
  updatedAt: instant(),
}

/** A row of the operation list. */
export const operationRow = output(operationFields)
export type OperationRow = z.infer<typeof operationRow>

/** The operation record: its definition and minutes, and every routing step made from it (where used). */
export const operationView = output({
  ...operationFields,
  instructions: z.string().nullable(),
  createdAt: instant(),
  createdById: id().nullable(),
  whereUsed: z.array(
    output({
      style: output({ id: id(), code: z.string(), name: z.string() }),
      revision: output({ id: id(), revision: z.number().int(), status: z.enum(REVISION_STATUSES) }),
      stepId: id(),
      seq: z.number().int(),
      /** The step's minutes, and how far they are from the library's (step − library). */
      standardMinutes: z.string(),
      difference: z.string(),
    }),
  ),
})
export type OperationView = z.infer<typeof operationView>

// ---- a revision's routing (SCR-043) ------------------------------------------------------------------------------------

const stepInput = {
  /** For this style; left out: the library's. */
  standardMinutes: minutes(),
  /** The floor scans every bundle at it; left out on a new step: scanned. */
  scanRequired: z.boolean(),
  /** For this style; left out on a new step: the library's; null clears it. */
  instructions: text(MAX_INSTRUCTIONS).nullable(),
  /** B-W2b-88 (MES-025): steps with the same number run side by side and count as one step; null: in sequence. */
  parallelGroup: z.number().int().min(1).max(MAX_PARALLEL_GROUP).nullable(),
}

/** Operations from the library, added at the end of the draft's routing in the order sent. */
export const addStepsBody = input({
  version: version(),
  operations: z
    .array(input({ operationId: id(), standardMinutes: stepInput.standardMinutes.optional(), scanRequired: stepInput.scanRequired.optional(), instructions: stepInput.instructions.optional() }))
    .min(1)
    .max(50),
})
export type AddStepsBody = z.output<typeof addStepsBody>

/**
 * A step's subcontract details (PRD-120): the workshop (a party with the SUBCONTRACTOR role), its fee per piece in euros
 * (the cost grain) and the days the pieces travel there and back. What is left out stays (another workshop starts with
 * none); null clears the fee or the days.
 */
export const subcontractBody = input({
  supplierId: id().optional(),
  pricePerPiece: money.cost(unitPrice().nullable()),
  transitDays: z.number().int().min(0).max(MAX_TRANSIT_DAYS).nullable().optional(),
})
export type SubcontractBody = z.output<typeof subcontractBody>

/** A change to a step: only what it names. */
export const updateStepBody = input({
  version: version(),
  standardMinutes: stepInput.standardMinutes.optional(),
  scanRequired: stepInput.scanRequired.optional(),
  instructions: stepInput.instructions.optional(),
  /** B-W2b-88: the step's parallel group; null takes it back into the sequence. */
  parallelGroup: stepInput.parallelGroup.optional(),
  /** W2a: the step's subcontract details; null takes the step back in-house. */
  subcontract: subcontractBody.nullable().optional(),
})
export type UpdateStepBody = z.output<typeof updateStepBody>

/** A step out of the draft's routing: the revision's version in the query. */
export const removeStepQuery = input({ version: z.coerce.number().int().min(1) })
export type RemoveStepQuery = z.output<typeof removeStepQuery>

/** The new order: every step of the routing once; they are numbered 10, 20, 30 … in it. */
export const reorderStepsBody = input({ version: version(), stepIds: z.array(id()).min(1).max(MAX_ROUTING_STEPS) })
export type ReorderStepsBody = z.output<typeof reorderStepsBody>

// ---- owb-pd2 (S4 products, step 2.2): the route builder's ONE save of a product route --------------------------------------
/**
 * PUT …/revisions/:revisionId/routing/steps: the whole route in its new order, under the revision's version (DRAFT only). A step
 * with `stepId` keeps its row (its depth — cells, checkpoint, settings, size times — stays; only its place, minutes and department
 * change); a step without one is new: the department's default library operation; a step of the routing not named is removed.
 * `minutes` left out: a kept step keeps its own, a new one takes its operation's. Refused (400, `refusal/<code>`) on a route rule
 * error (./rules routeProblems).
 */
export const routeStepInput = input({ stepId: id().optional(), departmentId: id(), minutes: minutes().optional() })
export const saveRouteStepsBody = input({ version: version(), steps: z.array(routeStepInput).max(MAX_ROUTING_STEPS) })
export type SaveRouteStepsBody = z.output<typeof saveRouteStepsBody>

/** What a route breaks (errors: a save is refused) and points out (warnings): ./rules routeProblems. */
export const routeRulesView = output({ errors: z.array(z.enum(ROUTE_ERRORS)), warnings: z.array(z.enum(ROUTE_WARNINGS)) })
export type RouteRulesView = z.infer<typeof routeRulesView>

/** One step of a route as the builder reads it (a product route's step: `stepId` = the RoutingOperation's id). */
export const routeStepView = output({ stepId: id().optional(), departmentId: id(), number: z.number().int(), minutes: z.string().nullable() })
export type RouteStepView = z.infer<typeof routeStepView>

/** owb-pd2 2.3: a model or customer route of a revision (StyleRoute; see the 2.3 block below). */
export const STYLE_ROUTE_KINDS = ['MODEL', 'CUSTOMER'] as const
export type StyleRouteKind = (typeof STYLE_ROUTE_KINDS)[number]
export const styleRouteView = output({
  id: id(),
  name: z.string(),
  kind: z.enum(STYLE_ROUTE_KINDS),
  party: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
  steps: z.array(routeStepView),
  rules: routeRulesView,
  version: z.number().int(),
})
export type StyleRouteView = z.infer<typeof styleRouteView>
// ---- end owb-pd2 2.2

/** The steps of a style's RELEASED routing copied into this draft: after its steps, or instead of them. */
export const copyStepsBody = input({
  version: version(),
  fromStyleId: id(),
  /** A released revision of that style; left out: its current (released) one. */
  fromRevisionId: id().optional(),
  /** true: the draft's steps are removed first. */
  replace: z.boolean().default(false),
})
export type CopyStepsBody = z.output<typeof copyStepsBody>

/** Two revisions of one style: what changed in the routing from the first to the second. */
export const compareRoutingQuery = input({ from: id(), to: id() })
export type CompareRoutingQuery = z.output<typeof compareRoutingQuery>

const issue = output({ code: z.enum(ROUTING_ISSUE_CODES), stepId: id().nullable(), message: z.string(), words: bothWords().optional() })

export const stepView = output({
  id: id(),
  seq: z.number().int(),
  /** The library operation it was copied from, as the library has it now. */
  operation: output({
    id: id(),
    code: z.string(),
    name: z.string(),
    status: z.enum(OPERATION_STATUSES),
    machineType: z.string().nullable(),
    skill: z.string().nullable(),
    standardMinutes: z.string(),
  }),
  code: z.string(),
  name: z.string(),
  nameI18n: localisedNames().nullable(),
  workCentreKind: kind(),
  standardMinutes: z.string(),
  /** The step's minutes are not the library's now ('Library: 4.20 · Use library value'). */
  differsFromLibrary: z.boolean(),
  scanRequired: z.boolean(),
  /** The final operation: the last scanned step, where the batch or serial is given (B-W1-44). */
  final: z.boolean(),
  instructions: z.string().nullable(),
  /** B-W2b-88 (MES-025): its parallel group (side by side with the other steps of the number); null: in sequence. */
  parallelGroup: z.number().int().nullable(),
  /** W2a (PRD-120): the workshop that does it, its fee per piece (the cost grain) and the transit days; null: in-house. */
  subcontract: output({
    supplier: output({ id: id(), code: z.string(), name: z.string() }),
    pricePerPiece: money.cost(z.string().nullable()),
    transitDays: z.number().int().nullable(),
  }).nullable(),
  version: z.number().int(),
  createdAt: instant(),
  updatedAt: instant(),
  /**
   * owb-pd2 2.2: the step's department — its own (RoutingOperation.departmentId), else its kind's (an old released routing:
   * production/departments/kinds departmentOfKind); null: done outside (a subcontracted step) or none of that number.
   */
  department: output({ id: id(), number: z.number().int() }).nullable(),
})
export type StepView = z.infer<typeof stepView>

/** The routing's minutes (the "Minutes" strip and the department subtotals). */
export const routingMinutesView = output({
  perGarment: z.string(),
  byKind: z.array(output({ workCentreKind: kind(), minutes: z.string(), steps: z.number().int() })),
  bySize: z.array(output({ size: z.string(), minutes: z.string() })),
  steps: z.number().int(),
  scanPoints: z.number().int(),
  /** W2a: steps an outside workshop does (PRD-120). */
  subcontracted: z.number().int(),
})

/** The routing of one revision (SCR-043): its steps in order, its minutes, and what the release check will say. */
export const routingView = output({
  revision: bomRevisionView,
  style: output({ id: id(), code: z.string(), name: z.string(), companyId: id().nullable(), status: z.enum(STYLE_STATUSES) }),
  /** The style's range, in the scale's order. */
  sizes: z.array(output({ code: z.string(), label: z.string() })),
  steps: z.array(stepView),
  minutes: routingMinutesView,
  finalStepId: id().nullable(),
  /** What the release refuses (issues) and points out (warnings): a draft only; a frozen routing is not checked again. */
  issues: z.array(issue),
  warnings: z.array(issue),
  /** A DRAFT revision of a style that is not archived: its routing may be changed. */
  editable: z.boolean(),
  /** owb-pd2 2.2: the route rules on the steps as they are (./rules routeProblems; nothing is "added new" here). */
  rules: routeRulesView,
  /** owb-pd2 2.3: the revision's model and customer routes (StyleRoute), in their order. */
  routes: z.array(styleRouteView),
})
export type RoutingView = z.infer<typeof routingView>

const fieldValue = z.union([z.string(), z.number(), z.boolean(), z.null()])
const stepRef = output({ stepId: id(), seq: z.number().int(), operationId: id(), code: z.string(), standardMinutes: z.string() })
const revisionRef = output({ id: id(), revision: z.number().int(), status: z.enum(REVISION_STATUSES) })

/** What changed from one revision's routing to another's. */
export const routingDiffView = output({
  from: revisionRef,
  to: revisionRef,
  added: z.array(stepRef),
  removed: z.array(stepRef),
  changed: z.array(output({ from: stepRef, to: stepRef, fields: z.array(output({ field: z.string(), from: fieldValue, to: fieldValue })) })),
  unchanged: z.number().int(),
  minutes: output({ from: z.string(), to: z.string() }),
})
export type RoutingDiffView = z.infer<typeof routingDiffView>

// ---- owb-pd2 (S4 products, step 2.3): model and customer routes, ready-made routes, the routes of other products ----------------
/**
 * A route that is not the revision's routing: a MODEL route (sales picks it on an order line; it may be "only for" one customer) or
 * a CUSTOMER route (one customer's, used by itself on that customer's orders) of one style revision, frozen with it (StyleRoute);
 * a ready-made route of the factory (RouteTemplate: closed = gone from "Start from a copy", kept, never deleted). A step is a
 * department (and, on a style route, that department's default library operation) with minutes per garment or none. The route
 * rules of ./rules routeProblems hold for every one (errors refuse a save: 400 `refusal/<code>`).
 */
export const ROUTE_TEMPLATE_STATUSES = ['OPEN', 'CLOSED'] as const
export const ROUTE_NAME_MAX = 80

const routeName = () => z.string().trim().min(1).max(ROUTE_NAME_MAX)
/** A route's steps as the builder sends them: a department and, when typed, minutes per garment. */
export const routeStepsInput = () => z.array(input({ departmentId: id(), minutes: minutes().optional() })).max(MAX_ROUTING_STEPS)

export const styleRouteBody = input({
  name: routeName(),
  kind: z.enum(STYLE_ROUTE_KINDS),
  /** CUSTOMER: the customer (required); MODEL: "only for" this customer, or null: any customer. */
  partyId: id().nullable(),
  steps: routeStepsInput(),
})
export type StyleRouteBody = z.output<typeof styleRouteBody>
export const updateStyleRouteBody = styleRouteBody.extend({ version: version() })
export type UpdateStyleRouteBody = z.output<typeof updateStyleRouteBody>
export const deleteStyleRouteQuery = input({ version: z.coerce.number().int().min(1) })


export const listRouteTemplatesQuery = input({ status: z.enum([...ROUTE_TEMPLATE_STATUSES, 'ALL']).default('OPEN') })
export const routeTemplateBody = input({ name: routeName(), steps: routeStepsInput() })
export type RouteTemplateBody = z.output<typeof routeTemplateBody>
export const updateRouteTemplateBody = input({ version: version(), name: routeName().optional(), steps: routeStepsInput().optional() })
export type UpdateRouteTemplateBody = z.output<typeof updateRouteTemplateBody>
export const routeTemplateMoveBody = input({ version: version() })
export const routeTemplateView = output({ id: id(), name: z.string(), steps: z.array(routeStepView), status: z.enum(ROUTE_TEMPLATE_STATUSES), version: z.number().int() })
export type RouteTemplateView = z.infer<typeof routeTemplateView>

export const routeSourcesQuery = input({ q: z.string().trim().max(100).optional() })
export const routeSourceView = output({
  styleId: id(),
  code: z.string(),
  name: z.string(),
  revision: z.number().int(),
  /** The product's route: its current revision's routing (its RELEASED one, else its newest draft). */
  product: z.array(routeStepView),
  routes: z.array(output({ id: id(), name: z.string(), kind: z.enum(STYLE_ROUTE_KINDS), steps: z.array(routeStepView) })),
})
export type RouteSourceView = z.infer<typeof routeSourceView>
// ---- end owb-pd2 2.3
