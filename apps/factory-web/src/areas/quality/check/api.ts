import { readersOwnFix } from '../../../lib/api/readers-own'
import { basketNameOf } from '../../../lib/production/basket-name'
import { printGarmentLabels } from '../../../lib/garment-labels-pdf'
import { z } from 'zod'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { ApiClient } from '../../../lib/api/client'

/**
 * The calls of the Quality check page, and nothing else:
 *
 *   the lists     GET  /production/baskets/checks (quality.inspections.view; the reader's customers only)
 *   a basket      GET  /production/baskets/:id — its step's own list, what this reader may do, and what a signed check still waits for
 *   the press     POST /production/baskets/pass-and-release — one or many baskets, one code; each its own act with its own client id, so the
 *                 same press sent again after a lost answer is never done twice
 *   Undo          POST /production/baskets/:id/release/undo — one's own release, before packing reported it
 *   Not good      POST /production/baskets/move BACK, `REDO` — to the department that mends it; the word is the move's note
 */

const customerSchema = z.object({ code: z.string().nullable(), name: z.string().nullable() })
const rowSchema = z.object({
  bundleId: z.string(),
  code: z.string(),
  size: z.string(),
  toMeasure: z.boolean().optional(),
  garments: z.number().int(),
  label: z.string().nullable(),
  picture: z.object({ src: z.string().nullable() }).nullable().optional(),
  serials: z.array(z.string()),
  customer: customerSchema,
  salesOrderId: z.string().nullable(),
  orderNumber: z.string().nullable(),
  promised: z.string().nullable(),
  workOrderId: z.string(),
  workOrderNumber: z.string(),
  /** Its size and colour: baskets of the same one wait for the same papers. */
  workOrderSizeId: z.string().optional(),
  late: z.boolean(),
  onHold: z.boolean(),
  madeBy: z.array(z.string()),
  team: z.string().nullable(),
  department: z.string().nullable(),
})
export type CheckRow = z.infer<typeof rowSchema>

const waySchema = z.object({ way: z.enum(['TILES', 'PAGE']), why: z.string().nullable(), inspectionId: z.string().nullable() })
const waitingSchema = rowSchema.extend({
  state: z.enum(['TO_CHECK', 'SECOND_PERSON', 'RELEASE']),
  secondName: z.boolean(),
  way: waySchema,
  since: z.string().nullable(),
})
export type WaitingRow = z.infer<typeof waitingSchema>
const notGoodSchema = rowSchema.extend({ note: z.string().nullable(), sentAt: z.string() })
export type NotGoodRow = z.infer<typeof notGoodSchema>
const releasedSchema = z.object({
  releaseId: z.string(),
  number: z.string().nullable(),
  bundleId: z.string().nullable(),
  code: z.string().nullable(),
  size: z.string(),
  garments: z.number().int(),
  workOrderId: z.string(),
  workOrderNumber: z.string(),
  customer: customerSchema,
  releasedAt: z.string(),
  by: z.string().nullable(),
  undo: z.boolean(),
})
export type ReleasedRow = z.infer<typeof releasedSchema>

export const checksSchema = z.object({ waiting: z.array(waitingSchema), notGood: z.array(notGoodSchema), released: z.array(releasedSchema), more: z.boolean(), asOf: z.string() })
export type Checks = z.infer<typeof checksSchema>
export const readChecks = (api: ApiClient, signal?: AbortSignal): Promise<Checks> => api.get('/production/baskets/checks', { schema: checksSchema, signal })

// ---- one basket -------------------------------------------------------------------------------------------------------------------

const personSchema = z.object({ name: z.string().nullable(), where: z.enum(['OFFICE', 'SIGNED_IN']) })
export type Person = z.infer<typeof personSchema>
/** The facts behind a label that cannot print (the API's `labelWhy`). */
const labelWhySchema = z.object({
  size: z.string().nullable(),
  scaleId: z.string().nullable().optional(),
  profileId: z.string().nullable().optional(),
  again: z.object({ takenOn: z.string(), points: z.array(z.string()) }).nullable().optional(),
  lacks: z.array(z.string()).optional(),
  open: z.array(z.object({ point: z.string(), missing: z.string() })).optional(),
  parts: z.array(z.string()).optional(),
  materials: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), lacks: z.enum(['FIBRES', 'WEIGHT', 'SUBSTITUTE']), by: z.string().optional() })).optional(),
  languages: z.array(z.string()),
  printer: z.object({ id: z.string(), code: z.string(), widthMm: z.number(), heightMm: z.number() }).nullable(),
  label: z.object({ widthMm: z.string(), heightMm: z.string() }).nullable(),
})
export type LabelWhy = z.infer<typeof labelWhySchema>
const waitSchema = z.object({
  code: z.string(),
  message: z.string(),
  fix: z.string(),
  messageIt: z.string().optional(),
  fixIt: z.string().optional(),
  paper: z.boolean(),
  people: z.array(personSchema),
  toldAt: z.string().nullable(),
  /** This reader's own role clears it: the line has the button to do it. */
  mine: z.boolean().optional(),
  styleId: z.string().optional(),
  papers: z.array(z.string()).optional(),
  /** The languages those papers are not on file in; empty or absent: there is none at all. */
  languages: z.array(z.string()).optional(),
  /** Each of those papers with its own languages. */
  lacks: z.array(z.object({ paper: z.string(), languages: z.array(z.string()) })).optional(),
  /** The override code a reason passes it with (a garment label nobody can print here); null: nothing passes it. */
  pass: z.string().nullable().optional(),
  /** Why no label can be printed. */
  label: z.string().nullable().optional(),
  labelWhy: labelWhySchema.nullable().optional(),
}).transform(readersOwnFix)
export type Wait = z.infer<typeof waitSchema>

const standingSchema = z.object({
  inspectionId: z.string(),
  passedAt: z.string(),
  mine: z.boolean(),
  faults: z.string().nullable(),
  waits: z.array(waitSchema),
  secondPerson: z.object({ people: z.array(personSchema), toldAt: z.string().nullable() }).nullable(),
  mayRelease: z.boolean(),
})
export type Standing = z.infer<typeof standingSchema>

const departmentSchema = z.object({ id: z.string(), number: z.number(), name: z.string(), shortName: z.string().nullable().optional(), tone: z.string(), icon: z.string(), nameI18n: z.record(z.string(), z.string()).nullable().optional() })
export const checkBasketSchema = z.object({
  basket: z.object({ id: z.string(), code: z.string(), workOrderId: z.string() }),
  route: z.object({ steps: z.array(z.object({ operationId: z.string(), seq: z.number(), name: z.string(), department: departmentSchema.nullable().optional(), state: z.string() })) }),
  place: z.object({ operationId: z.string().nullable() }),
  quality: z
    .object({
      /** The points of the final check that this garment has not: they are not asked. */
      notOnIt: z.array(z.string()).optional(),
      steps: z.array(z.object({ code: z.string(), words: z.string(), required: z.boolean(), photo: z.boolean(), done: z.boolean(), points: z.array(z.object({ code: z.string() })).optional() })),
    })
    .nullable()
    .optional(),
  check: z
    .object({
      rights: z.object({ mayPass: z.boolean(), mayOverFault: z.boolean(), statementNeeded: z.boolean(), /** The garments have no label now: its points are asked when it is there. */ labelToCome: z.boolean().optional(), /** What the release would wait for if the check were signed now. */ waits: z.array(waitSchema).optional() }).nullable(),
      standing: standingSchema.nullable(),
    })
    .nullable()
    .optional(),
  can: z.object({ moveBack: z.boolean() }),
})
export type CheckBasket = z.infer<typeof checkBasketSchema>
export const readCheckBasket = (api: ApiClient, bundleId: string, signal?: AbortSignal): Promise<CheckBasket> =>
  api.get(`/production/baskets/${encodeURIComponent(bundleId)}`, { schema: checkBasketSchema, signal })

// ---- the acts ---------------------------------------------------------------------------------------------------------------------

export interface PassBody {
  readonly bundleId: string
  readonly clientEventId: string
  readonly points?: readonly string[]
  readonly steps?: readonly string[]
  readonly faults?: readonly { readonly code: string; readonly note: string }[]
  readonly notMakerStatement?: boolean
  /** Why the garments go without a garment label. */
  readonly override?: OverrideInput
}
const answerSchema = z.object({
  bundleId: z.string(),
  code: z.string(),
  released: z.boolean(),
  release: z.object({ id: z.string() }).nullable(),
  waits: z.array(waitSchema),
  labels: z.object({ printed: z.number(), problem: z.string().nullable(), pdf: z.array(z.string()).optional() }),
})
const resultsSchema = z.object({
  results: z.array(z.object({ bundleId: z.string(), answer: answerSchema.nullable(), problem: z.object({ code: z.string(), message: z.string(), messageIt: z.string().optional(), fix: z.string().nullable(), fixIt: z.string().optional() }).transform(readersOwnFix).nullable() })),
})
export type PassResult = z.infer<typeof resultsSchema>['results'][number]

export async function passBaskets(api: ApiClient, baskets: readonly PassBody[], /** The list on the page that offers their print again. */ listed: string): Promise<{ readonly results: readonly PassResult[] }> {
  const { results } = await api.request('POST', '/production/baskets/pass-and-release', { body: { baskets }, schema: resultsSchema })
  // Made as a PDF: the labels of all these baskets are one print. The releases stand, whatever becomes of the file.
  const came = await printGarmentLabels(api, results.flatMap(({ answer }) => answer?.labels.pdf ?? []), { of: listed, name: results.flatMap(({ answer }) => (answer?.labels.pdf?.length ? [basketNameOf(answer.code)] : [])).join(', '), count: results.reduce((sum, { answer }) => sum + (answer?.labels.pdf?.length ? answer.labels.printed : 0), 0) }).then(() => true, () => false)
  if (came) return { results }
  return { results: results.map((result) => (result.answer?.labels.pdf?.length ? { ...result, answer: { ...result.answer, labels: { ...result.answer.labels, problem: result.answer.labels.problem ?? 'pdf' } } } : result)) }
}

export const undoRelease = (api: ApiClient, bundleId: string, body: { readonly clientEventId: string; readonly releaseId: string }): Promise<unknown> =>
  api.request('POST', `/production/baskets/${encodeURIComponent(bundleId)}/release/undo`, { body, schema: z.unknown() })

const movedSchema = z.object({ groupId: z.string(), moved: z.number(), stay: z.number(), stayWords: z.array(z.string()) })
export type SentBack = z.infer<typeof movedSchema>
export const sendBack = (api: ApiClient, body: { readonly bundleIds: readonly string[]; readonly toOperationId: string; readonly note: string; readonly clientEventId: string }): Promise<SentBack> =>
  api.request('POST', '/production/baskets/move', { body: { ...body, kind: 'BACK', reason: 'REDO' }, schema: movedSchema, idempotencyKey: body.clientEventId })
