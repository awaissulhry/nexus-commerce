import { z } from 'zod'
import { ORDER_LIFE } from '@nexus/factory-domain/sales/order-life'
import { browserAddress } from '../../lib/api/browser-address' // owr-s5-23 step 6: a stored file's address as the browser opens it
import type { ApiClient } from '../../lib/api/client'
import { floorRead, floorWrite, type TaskOutcome } from '../tasks/shared/task-api'

/**
 * owb-fl9 step 3 — a chain on the floor (server B's fl4; settle 10): ONE step of the device's chain, its lots as big rows.
 *
 *   read    GET /production/chains/:lineId?operationId= → { line, order, steps, lots } (the same answer the office reads; owb-fl-lm11:
 *           `order`, each lot's `quantity` and `bundleSize`)
 *   +12     POST /production/chains/report { lineId, operationId, workOrderSizeId, clientEventId } → { scan: { id }, bundle: { id, code,
 *           quantity }, operationId }: the server reports the cell's next bundle not yet reported at that step through today's REPORT
 *           (pay, cost and guards unchanged); nothing left → refusal NOTHING_LEFT "Every bundle of this size is done here."
 *   −12     the worker's own Undo of that report (today's two-minute rule): the queue kind `production.scan.undo` { scanId }
 */

const department = z.object({ id: z.string(), number: z.number().int(), name: z.string(), shortName: z.string().nullable().optional(), nameI18n: z.record(z.string(), z.string()).nullable().optional(), tone: z.string(), icon: z.string() })

/**
 * owb-fl-lm8 (look row 31): an order's picture as the floor may see it; one with no address yet (`src` null) is no picture.
 * owr-s5-23 step 6: `src` as the browser opens it (`browserAddress`: the local store's API path through this app's `/api`).
 */
const chainPicture = z.object({ fileId: z.string(), src: z.string().transform(browserAddress).nullable() })
const pictureOrNull = z.preprocess((value) => (value && typeof value === 'object' && (value as { src?: unknown }).src == null ? null : value), z.object({ fileId: z.string(), src: z.string().transform(browserAddress) }).nullable())
export type ChainPicture = { readonly fileId: string; readonly src: string }

export const floorChainSchema = z.object({
  line: z.object({ id: z.string(), name: z.string() }).passthrough(),
  /** owb-fl-lm8: the line's customers by CODE (never a name), and its orders' pictures (the head card's models); absent: none. */
  customerCodes: z.array(z.string()).optional(),
  /**
   * owb-fl-lm11 (look row 31; P/lines.js chainHead): the ONE order every lot belongs to — its number, its customer's CODE (never a
   * name), its subject, its life word; null: none or several (the head says the line's name); absent: an older answer.
   */
  order: z.object({ salesOrderId: z.string(), number: z.string(), customerCode: z.string().nullable(), subject: z.string().nullable(), life: z.enum(ORDER_LIFE) }).nullable().optional(),
  pictures: z
    .array(chainPicture)
    .transform((list) => list.flatMap((picture): ChainPicture[] => (picture.src ? [{ fileId: picture.fileId, src: picture.src }] : [])))
    .optional(),
  // owr-s5-f2 (FLOOR finish audit row 5): + nameI18n — the step's own names by locale (absent: an older answer, none).
  steps: z.array(z.object({ operationId: z.string(), name: z.string(), nameI18n: z.record(z.string(), z.string()).optional().default({}).catch({}), department: department.nullable().optional(), waiting: z.number(), done: z.number(), slowest: z.boolean() })),
  lots: z.array(
    z.object({
      workOrderSizeId: z.string(),
      /** Its order is only for named people, and this person is not named: no model, no picture. */
      onlyNamed: z.boolean().optional(),
      model: z.string(),
      /** owr-s5-20 step 11 (look W-8 (2b)): the model's name ("Hoodie"); null or absent (a server before it): the item label `model`. */
      modelName: z.string().nullable().optional(),
      size: z.string(),
      quantity: z.number().optional(),
      /** One bundle's pieces (the "+12"); owb-fl-lm11: null when the lot has no bundle yet ("+ a bundle"). */
      bundleSize: z.number().nullable().optional(),
      perStep: z.array(z.object({ operationId: z.string(), done: z.number(), waiting: z.number() })),
      /** owb-fl-lm8: the lot's picture (its order's). */
      picture: pictureOrNull.optional(),
    }),
  ),
})
export type FloorChain = z.infer<typeof floorChainSchema>
export type FloorChainLot = FloorChain['lots'][number]

// `scan` null (owb-fl2): the basket had been moved back to this step by hand, so this Done moved it on: no scan, no −12.
const reported = z.object({ scan: z.object({ id: z.string() }).nullable(), bundle: z.object({ id: z.string(), code: z.string(), quantity: z.number() }), operationId: z.string().optional() })
export type ChainReported = z.infer<typeof reported>

export const readFloorChain = (api: ApiClient, lineId: string, operationId?: string | null): Promise<TaskOutcome<FloorChain>> =>
  floorRead(api, `/production/chains/${encodeURIComponent(lineId)}`, { query: { operationId: operationId ?? undefined }, schema: floorChainSchema })

/** `GET /production/chains`: the site's lines with live work (the floor: its own site). */
export const floorChainsSchema = z.object({ lines: z.array(z.object({ id: z.string(), code: z.string(), name: z.string() }).passthrough()) })

/**
 * owb-fl-lm7 (P/floor.js linesCard, P/lines.js chainSteps `mine`) — a PHONE has no line of its own (the floor's modes give a phone none):
 * its chain is the site's first chain (by line code, the server's order) with a step in the phone's department. null: no department
 * picked, or no chain has a step there. A line that cannot be read now is passed over; a signed-out answer ends the search.
 */
export async function readPhoneChain(api: ApiClient, departmentId: string | null): Promise<TaskOutcome<{ readonly lineId: string; readonly chain: FloorChain } | null>> {
  if (!departmentId) return { ok: true, value: null }
  const list = await floorRead(api, '/production/chains', { schema: floorChainsSchema })
  if (!list.ok) return list
  for (const line of list.value.lines) {
    const answer = await readFloorChain(api, line.id)
    if (!answer.ok) {
      if (answer.problem.kind === 'signedOut') return answer
      continue
    }
    if (answer.value.steps.some((step) => step.department?.id === departmentId)) return { ok: true, value: { lineId: line.id, chain: answer.value } }
  }
  return { ok: true, value: null }
}

export interface ReportBody {
  readonly lineId: string
  readonly operationId: string
  readonly workOrderSizeId: string
  readonly clientEventId: string
}

/** "+12": one report of the cell's next bundle (online: the server picks the bundle). */
export const reportNext = (api: ApiClient, body: ReportBody): Promise<TaskOutcome<ChainReported>> =>
  floorWrite(api, 'POST', '/production/chains/report', { body, schema: reported, idempotencyKey: body.clientEventId })
