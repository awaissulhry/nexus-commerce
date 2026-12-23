import { z } from 'zod'
import type { ApiClient } from '../../../../lib/api/client'
import { browserAddress } from '../../../../lib/api/browser-address'
import { presignedSchema } from '../../../../record-panels/api'
import { putToStore, sha256Hex } from '../../../../record-panels/store'
import { floorRead, floorWrite, seg, type TaskOutcome, type TaskProblem } from '../../shared/task-api'
import { benchSchema } from '../carton/api'

/**
 * Packing on the phone: the web's shapes of the server's boxes to pack (apps/factory-api modules/shipping/packing-phone), of a package a
 * customer asked for (modules/shipping/packages, the floor's side), and the calls the packing page makes. The customer is its CODE: no
 * name, no address, no price and no order number comes here. Every write carries the press's own key: sent again, it does nothing twice.
 */

const instant = z.string()
const picture = z.object({ fileId: z.string(), src: z.string().transform(browserAddress), expiresAt: z.string().nullable() })

const pieceSchema = z.object({ cellId: z.string(), name: z.string(), colour: z.string(), size: z.string().nullable(), quantity: z.number(), packed: z.number(), picture: picture.nullable() })
export type BoxPiece = z.infer<typeof pieceSchema>

const personSchema = z.object({ name: z.string(), others: z.number() })
export type Person = z.infer<typeof personSchema>

export const BOX_WAYS = ['COURIER', 'DRIVER', 'COLLECTS'] as const
export const PAPERS_MISSING = ['DECLARATION', 'LEAFLET'] as const
const paperSchema = z.object({ missing: z.array(z.enum(PAPERS_MISSING)), who: personSchema.nullable(), /** Who has the task to make it. */ asked: z.string().nullable() })
export type Paper = z.infer<typeof paperSchema>

const packerSchema = z.object({ name: z.string().nullable(), hidden: z.boolean(), mine: z.boolean(), since: instant })
export type Packer = z.infer<typeof packerSchema>

/** A box whose order is only for named people, and this person is not named: the office leaves out what it is and whose. Its own number stands for it. */
const byNumber = <T extends { readonly onlyNamed?: boolean | undefined; readonly number: string; readonly customer: string }>(box: T): T => (box.onlyNamed ? { ...box, customer: box.number } : box)

const row = {
  onlyNamed: z.boolean().optional(),
  shipmentId: z.string(),
  number: z.string(),
  status: z.enum(['DRAFT', 'PACKED', 'SHIPPED', 'DELIVERED', 'RETURNED', 'CANCELLED']),
  customer: z.string(),
  package: z.object({ id: z.string(), seq: z.number().nullable() }).nullable(),
  courier: z.string().nullable(),
  way: z.enum(BOX_WAYS),
  day: z.string().nullable(),
  pieces: z.number(),
  packed: z.number(),
  boxes: z.number(),
  waits: z.object({ quantity: z.number(), until: z.string().nullable() }).nullable(),
  hold: z.string().nullable(),
  /** Its closed boxes whose label is not printed, or not good any more. */
  labelsDue: z.array(z.number()),
  packer: packerSchema.nullable(),
  paper: paperSchema.nullable(),
  contents: z.array(pieceSchema),
}
export const boxRowSchema = z.object(row).transform(byNumber)
export type BoxRow = z.infer<typeof boxRowSchema>

export const boxesSchema = z.object({ today: z.string(), here: z.boolean(), toPack: z.array(boxRowSchema), packed: z.array(boxRowSchema), waiting: z.number(), more: z.boolean() })
export type Boxes = z.infer<typeof boxesSchema>

export const OPEN_AGAIN = ['NOT_CLOSED', 'LEFT', 'NOTE_MADE', 'COURIER_LABEL'] as const

const boxSizeSchema = z.object({ lengthCm: z.string(), widthCm: z.string(), heightCm: z.string() })
export type TypedSize = z.infer<typeof boxSizeSchema>
/** "Close and print": the weight, and the box — one of the company's types, or its own size. */
export type CloseBody = { readonly grossWeightKg: string; readonly packagingTypeId?: string; readonly size?: TypedSize }

const boxSchema = z.object({
  ...row,
  baskets: z.array(z.object({ cellId: z.string(), code: z.string(), quantity: z.number(), box: z.number().nullable() })),
  noCard: z.array(z.object({ cellId: z.string(), code: z.string(), quantity: z.number() })),
  points: z.boolean(),
  note: z.object({ needed: z.boolean(), number: z.string().nullable(), printable: z.boolean(), who: personSchema.nullable() }),
  sends: personSchema.nullable(),
  courierNumber: z.object({ value: z.string().nullable(), scannable: z.boolean() }),
  courierLabels: z.object({ boxes: z.number(), test: z.boolean(), printable: z.boolean() }).nullable(),
  photos: z.number(),
  lastPhoto: z.object({ id: z.string() }).nullable(),
  typedSizes: z.array(boxSizeSchema),
  openAgain: z.enum(OPEN_AGAIN).nullable(),
}).transform(byNumber)
export type Box = z.infer<typeof boxSchema>

const oneBox = { today: z.string(), box: boxSchema, bench: benchSchema }
export const boxPageSchema = z.object(oneBox)
export type BoxPage = z.infer<typeof boxPageSchema>

const closedSchema = z.object({
  closed: z.object({ boxId: z.string(), box: z.number(), boxes: z.number(), pieces: z.number(), overweight: z.boolean() }),
  label: z.object({ printed: z.boolean(), jobs: z.array(z.object({ jobId: z.string(), boxId: z.string() })), problem: z.string().nullable() }),
  baskets: z.object({ finished: z.number(), open: z.array(z.object({ code: z.string(), words: z.string() })) }),
  packed: z.boolean(),
  problem: z.string().nullable(),
  ...oneBox,
})
export type ClosedBox = z.infer<typeof closedSchema>

const scannedSchema = z.object({ scan: z.object({ kind: z.enum(['SERIAL', 'SKU', 'BATCH', 'BASKET']), cellId: z.string(), parcelId: z.string(), cartonSeq: z.number(), newCarton: z.boolean(), quantity: z.number(), basket: z.string().nullable() }) })
export type Scanned = z.infer<typeof scannedSchema>['scan']

// ---- a package a customer asked for ------------------------------------------------------------------------------------------------

const floorPiece = z.object({ salesOrderLineId: z.string(), sizeKey: z.string(), name: z.string(), colour: z.string(), size: z.string().nullable() })
export type PackagePiece = z.infer<typeof floorPiece>
const words = z.object({ en: z.string(), it: z.string() })
export const packageSchema = z.object({
  id: z.string(),
  seq: z.number().nullable(),
  lines: z.array(
    z.object({
      id: z.string(),
      piece: floorPiece,
      sends: z.array(z.object({ piece: floorPiece, quantity: z.number(), boxed: z.number() })),
      waits: z.number(),
      readyOn: z.string().nullable(),
      where: words.nullable(),
      other: z.object({ quantity: z.number(), same: floorPiece.nullable(), pieces: z.array(floorPiece), canLeaveOut: z.boolean() }).nullable(),
    }),
  ),
  asked: z.enum(['OFFICE', 'CUSTOMER']).nullable(),
  lastStep: z.object({ id: z.string(), kind: z.string(), at: instant, floor: z.boolean() }).nullable(),
})
export type Package = z.infer<typeof packageSchema>
export type PackageLine = Package['lines'][number]
const onePackage = z.object({ package: packageSchema })

const inHand = z.object({ basket: z.string(), piece: floorPiece, quantity: z.number(), lineId: z.string().nullable(), fits: z.enum(['ASKED', 'SAME', 'OTHER']) })
export type PieceInHand = z.infer<typeof inHand>

export const readPackages = (api: ApiClient) => floorRead(api, '/floor/packages', { schema: z.object({ packages: z.array(packageSchema) }) })
export const readPieceInHand = (api: ApiClient, packageId: string, code: string) => floorRead(api, `/floor/packages/${seg(packageId)}/piece`, { query: { code }, schema: inHand })

/** The same piece of another order of this customer: it goes in at once. */
export const swapPiece = (api: ApiClient, packageId: string, body: { readonly lineId: string; readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }, key: string) =>
  floorWrite(api, 'POST', `/floor/packages/${seg(packageId)}/swap`, { body, schema: onePackage, idempotencyKey: key })

/** Another piece, or without it: the office answers. */
export const proposePiece = (api: ApiClient, packageId: string, body: { readonly lineId: string; readonly answer: 'REPLACED' | 'LEFT_OUT'; readonly quantity: number; readonly instead: { readonly salesOrderLineId: string; readonly size: string } | null; readonly words: null }, key: string) =>
  floorWrite(api, 'POST', `/floor/packages/${seg(packageId)}/propose`, { body, schema: onePackage, idempotencyKey: key })

export const undoPackageStep = (api: ApiClient, packageId: string, stepId: string, key: string) => floorWrite(api, 'POST', `/floor/packages/${seg(packageId)}/undo`, { body: { stepId }, schema: onePackage, idempotencyKey: key })

// ---- the boxes ---------------------------------------------------------------------------------------------------------------------

/** `home`: every box for who stands at packing; the first few and how many wait for a device that stands nowhere; nothing at another department. */
export const readBoxes = (api: ApiClient, at: 'home' | 'page') => floorRead(api, '/floor/packing', { ...(at === 'home' ? { query: { at } } : {}), schema: boxesSchema })
export const readBox = (api: ApiClient, shipmentId: string) => floorRead(api, `/floor/packing/${seg(shipmentId)}`, { schema: boxPageSchema })

const packerAnswer = z.object({ packer: packerSchema.nullable() })
export const openToPack = (api: ApiClient, shipmentId: string, takeOver: boolean, key: string) => floorWrite(api, 'POST', `/shipping/packer/${seg(shipmentId)}/open`, { body: { takeOver }, schema: packerAnswer, idempotencyKey: key })
export const leaveBox = (api: ApiClient, shipmentId: string, key: string) => floorWrite(api, 'POST', `/shipping/packer/${seg(shipmentId)}/leave`, { body: {}, schema: packerAnswer, idempotencyKey: key })

/** A scan waits this long for the office; then it is kept on the phone under the same key, and goes from there. */
export const SCAN_WAIT_MS = 8_000
/** A label's number asks first whose box it is; with no answer after this it is taken as a piece's own number, and kept as any scan. */
export const LABEL_WAIT_MS = 4_000
/** "Close and print" ends the packing step of every basket and prints: it may take longer. After this the press can be made again, under the same key. */
export const PRESS_WAIT_MS = 20_000

/**
 * An answer, or no answer after a while: Wi-Fi that hangs is no network, and no page may wait for the browser to give up (minutes). The request
 * may still arrive; every act has its key, so the same act sent again does nothing twice.
 */
export async function answered<T>(run: Promise<TaskOutcome<T>>, waitMs: number, kind: 'offline' | 'unavailable' = 'offline'): Promise<TaskOutcome<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<TaskOutcome<T>>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, problem: { kind } as TaskProblem }), waitMs)
  })
  try {
    return await Promise.race([run, late])
  } finally {
    clearTimeout(timer)
  }
}

export interface ScanBody {
  readonly code: string
  /** The box it goes into: the one on the screen. None: the first scan makes the box. */
  readonly parcelId?: string
  /** The kind of piece tapped when a label names no size. */
  readonly cellId?: string
}
export const scanInto = (api: ApiClient, shipmentId: string, body: ScanBody, key: string) => answered(floorWrite(api, 'POST', `/shipping/packing/${seg(shipmentId)}/scan`, { body, schema: scannedSchema, idempotencyKey: key }), SCAN_WAIT_MS)
export const takeOut = (api: ApiClient, shipmentId: string, boxId: string, code: string, key: string) => answered(floorWrite(api, 'POST', `/shipping/packing/${seg(shipmentId)}/cartons/${seg(boxId)}/take-out`, { body: { code }, schema: z.object({ takenOut: z.object({ quantity: z.number() }) }), idempotencyKey: key }), PRESS_WAIT_MS, 'unavailable')

/** One press: the box is closed and its label printed, its baskets are through packing; the last one marks the shipment packed. */
export const closeBox = (api: ApiClient, shipmentId: string, boxId: string, body: CloseBody, key: string) =>
  answered(floorWrite(api, 'POST', `/floor/packing/${seg(shipmentId)}/boxes/${seg(boxId)}/close`, { body, schema: closedSchema, idempotencyKey: key }), PRESS_WAIT_MS, 'unavailable')
export const openBoxAgain = (api: ApiClient, shipmentId: string, boxId: string, key: string) => answered(floorWrite(api, 'POST', `/floor/packing/${seg(shipmentId)}/boxes/${seg(boxId)}/open-again`, { body: {}, schema: boxPageSchema, idempotencyKey: key }), PRESS_WAIT_MS, 'unavailable')
export const sendCourierNumber = (api: ApiClient, shipmentId: string, code: string, key: string) => floorWrite(api, 'PUT', `/floor/packing/${seg(shipmentId)}/courier-number`, { body: { code }, schema: boxPageSchema, idempotencyKey: key })

/** The box's label again on the station's label printer. */
export const printLabelAgain = (api: ApiClient, shipmentId: string, boxId: string, key: string) =>
  floorWrite(api, 'POST', `/shipping/packing/${seg(shipmentId)}/cartons/marks/print`, { body: { parcelIds: [boxId] }, schema: z.object({ jobs: z.array(z.object({ jobId: z.string(), parcelId: z.string() })) }), idempotencyKey: key })
/** The courier's own labels the office bought, on the station's label printer. */
export const printCourierLabels = (api: ApiClient, shipmentId: string, key: string) => floorWrite(api, 'POST', `/shipping/shipments/${seg(shipmentId)}/labels/print`, { body: {}, schema: z.object({ jobs: z.array(z.object({ jobId: z.string() })) }), idempotencyKey: key })
/** Every box is closed and the office does not see it as packed yet (the press that closed the last one was refused that part). */
export const markPacked = (api: ApiClient, shipmentId: string, key: string) => floorWrite(api, 'POST', `/shipping/packing/${seg(shipmentId)}/pack`, { body: {}, schema: z.object({ shipment: z.object({ id: z.string() }) }), idempotencyKey: key })
/** The delivery note the office made, on the station's document printer. */
export const printNote = (api: ApiClient, shipmentId: string, key: string) => floorWrite(api, 'POST', `/shipping/packing/${seg(shipmentId)}/documents/print`, { body: {}, schema: z.object({ jobs: z.array(z.object({ jobId: z.string() })) }), idempotencyKey: key })

export const JOB_STATUSES = ['QUEUED', 'SENT', 'PRINTED', 'FAILED'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]
export const readJob = (api: ApiClient, jobId: string) => floorRead(api, `/print/jobs/${seg(jobId)}`, { schema: z.object({ job: z.object({ id: z.string(), status: z.enum(JOB_STATUSES) }) }) })

const announced = z.object({ file: z.object({ id: z.string() }), upload: presignedSchema })
/** Who took the last photo takes it back within the hour (it shows the label with the receiver on it). */
export const takeBackPhoto = (api: ApiClient, shipmentId: string, fileId: string, key: string) => floorWrite(api, 'DELETE', `/floor/packing/${seg(shipmentId)}/photos/${seg(fileId)}`, { schema: z.object({ photos: z.number() }), idempotencyKey: key })
/** A photo of the packed box for the office: announced, sent to the store, confirmed. */
export async function sendBoxPhoto(api: ApiClient, shipmentId: string, file: Blob, name: string): Promise<TaskOutcome<{ readonly photos: number }>> {
  const base = `/floor/packing/${seg(shipmentId)}/photos`
  const bytes = await file.arrayBuffer()
  const contentType = (file.type || 'image/jpeg').split(';')[0]!.trim()
  const first = await floorWrite(api, 'POST', base, { body: { originalName: name, contentType, sizeBytes: bytes.byteLength, sha256: await sha256Hex(bytes) }, schema: announced })
  if (!first.ok) return first
  try {
    await putToStore(first.value.upload, bytes)
  } catch {
    return { ok: false, problem: { kind: 'unavailable' } }
  }
  return floorWrite(api, 'POST', `${base}/${seg(first.value.file.id)}/complete`, { schema: z.object({ photos: z.number() }) })
}
