import { z } from 'zod'
import { OFFER_ANSWERS, LINE_ANSWERS, PACKAGE_ADDRESS_FROM, PACKAGE_COURIERS, PACKAGE_PAYERS, PACKAGE_PLACES, PACKAGE_STAGES, PACKAGE_STATES, REFUSAL_CODES, STEP_KINDS, WHEN_NOT_READY, type PackageCourier, type WhenNotReady } from '@nexus/factory-domain/shipping-packages/rules'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { boxesSchema } from '../../../lib/box-receipt/api'
import { presignedSchema } from '../../../record-panels/api'

/**
 * The customer's packages (apps/factory-api modules/shipping/packages, the portal's door): what can be sent, what it asked for, what the
 * factory answered. A price is absent for a person who sees none ("Transport: as agreed"); an address is `hidden` for one it is hidden from.
 */

const order = z.object({ id: z.string(), seq: z.number().nullable(), ref: z.string().nullable() })
export type PackageOrder = z.infer<typeof order>
const picture = z.object({ url: z.string(), expiresAt: z.string() }).nullable()
const piece = z.object({ order, name: z.string(), /** The name on the papers, where it is another one. */ paperName: z.string().nullable().optional(), colour: z.string(), size: z.string().nullable(), /** Made to measure: for whom, as the customer wrote it. */ person: z.string().nullable(), picture })
export type Piece = z.infer<typeof piece>
const share = z.object({ piece, quantity: z.number() })
/** One line of a box in our warehouse: `free`: how many of it may go on their own. */
const boxShare = share.extend({ salesOrderLineId: z.string(), sizeKey: z.string(), free: z.number(), asked: z.array(z.object({ id: z.string(), seq: z.number().nullable(), quantity: z.number() })) })
export type Share = z.infer<typeof share>

const address = z.object({ from: z.enum(PACKAGE_ADDRESS_FROM), name: z.string(), lines: z.string(), postcode: z.string().nullable(), city: z.string(), country: z.string().nullable(), phone: z.string().nullable() })
export type Address = z.infer<typeof address>
const hidden = z.object({ hidden: z.literal(true) })
const place = z.union([address, hidden]).nullable()
export type Place = z.infer<typeof place>
const courier = z.object({ kind: z.enum(PACKAGE_COURIERS), name: z.string().nullable() })
export type Courier = z.infer<typeof courier>
/** `price` null: none is known yet; absent: this person sees no price. */
const transport = z.object({ payer: z.enum(PACKAGE_PAYERS), /** False: nobody chose who pays; the factory says it with its answer. */ decided: z.boolean(), price: z.number().nullable().optional(), currency: z.string() })
export type Transport = z.infer<typeof transport>
const inPackage = z.object({ id: z.string(), seq: z.number().nullable() }).nullable()
const tracking = z.array(z.object({ number: z.string(), url: z.string().nullable() }))
const boxStage = z.enum(['WAITS', 'PACKING', 'ON_THE_WAY', 'ARRIVED', 'CAME_BACK'])

export const packageSchema = z.object({
  id: z.string(),
  version: z.number(),
  seq: z.number().nullable(),
  state: z.enum(PACKAGE_STATES),
  stage: z.enum(PACKAGE_STAGES),
  place: z.number(),
  madeBy: z.enum(['CUSTOMER', 'OFFICE']),
  askedAt: z.string(),
  to: place,
  courier,
  labelSent: z.boolean(),
  transport,
  wantedOn: z.string().nullable(),
  leavesOn: z.string().nullable(),
  whenNotReady: z.enum(WHEN_NOT_READY),
  word: z.string().nullable(),
  answer: z.object({ words: z.string().nullable(), by: z.string().nullable(), at: z.string() }).nullable(),
  refusal: z.object({ code: z.enum(REFUSAL_CODES), words: z.string().nullable() }).nullable(),
  pieces: z.number(),
  orders: z.array(order),
  lines: z.array(
    z.object({
      id: z.string(),
      place: z.enum(PACKAGE_PLACES),
      boxId: z.string().nullable(),
      boxPieces: z.boolean(),
      salesOrderLineId: z.string(),
      sizeKey: z.string(),
      piece,
      quantity: z.number(),
      ready: z.number(),
      readyOn: z.string().nullable(),
      answer: z.enum(LINE_ANSWERS).nullable(),
      goes: z.number(),
      waits: z.number(),
      waitUntil: z.string().nullable(),
      instead: share.nullable(),
      ways: z.array(z.object({ id: z.string(), answer: z.enum(OFFER_ANSWERS), instead: share.nullable(), waitUntil: z.string().nullable(), pieces: z.number(), goesNow: z.number(), leavesOn: z.string().nullable() })),
    }),
  ),
  change: z
    .object({
      things: z.number(),
      before: z.object({ courier: courier.nullable(), wantedOn: z.string().nullable(), transport: transport.nullable(), to: place }),
      changed: z.array(z.enum(['COURIER', 'DAY', 'PRICE', 'ADDRESS'])),
    })
    .nullable(),
  shipments: z.array(
    z.object({ shipmentId: z.string(), stage: boxStage, place: z.enum(PACKAGE_PLACES), carrierName: z.string().nullable(), tracking, expectedOn: z.string().nullable(), packedAt: z.string().nullable(), leftAt: z.string().nullable(), arrivedAt: z.string().nullable(), pieces: z.number(), boxes: boxesSchema.nullable() }),
  ),
  stopAsked: z.boolean(),
  steps: z.array(z.object({ id: z.string(), kind: z.enum(STEP_KINDS), side: z.enum(['CUSTOMER', 'OFFICE', 'FLOOR', 'APP']), to: z.enum(PACKAGE_STATES), at: z.string(), by: z.string().nullable(), mine: z.boolean() })),
  may: z.object({ change: z.boolean(), takeBack: z.boolean(), answer: z.boolean(), stop: z.boolean(), sendAgain: z.boolean() }),
})
export type Pack = z.infer<typeof packageSchema>
export type PackLine = Pack['lines'][number]
export type Way = PackLine['ways'][number]
export type PackShipment = Pack['shipments'][number]

export const sentSchema = z.object({
  shipmentId: z.string(),
  stage: boxStage,
  orders: z.array(order),
  to: z.union([z.object({ name: z.string().nullable(), city: z.string().nullable() }), hidden]).nullable(),
  viaWarehouse: z.string().nullable(),
  carrierName: z.string().nullable(),
  tracking,
  expectedOn: z.string().nullable(),
  leftAt: z.string().nullable(),
  arrivedAt: z.string().nullable(),
  pieces: z.number(),
  shares: z.array(share),
})
/** A delivery the factory sent by itself. */
export type Sent = z.infer<typeof sentSchema>

export const piecesSchema = z.object({
  asOf: z.string(),
  rows: z.array(z.object({ salesOrderLineId: z.string(), sizeKey: z.string(), piece, state: z.enum(['READY', 'SOON', 'IN_PACKAGE', 'PACKING']), quantity: z.number(), readyOn: z.string().nullable(), inPackage })),
  boxes: z.array(z.object({ shipmentId: z.string(), placeName: z.string(), placeCity: z.string().nullable(), since: z.string(), pieces: z.number(), whole: z.boolean(), shares: z.array(boxShare), inPackage })),
  couriers: z.array(z.string()),
  last: z.object({ to: address, courier }).nullable(),
  seesAddress: z.boolean(),
  maySend: z.boolean(),
})
export type PiecesRead = z.infer<typeof piecesSchema>
export type PieceRow = PiecesRead['rows'][number]
export type WarehouseRow = PiecesRead['boxes'][number]
export type WarehouseShare = WarehouseRow['shares'][number]

export const packagesSchema = z.object({ asOf: z.string(), packages: z.array(packageSchema), sent: z.array(sentSchema), counts: z.object({ ready: z.number(), mine: z.number(), yourYes: z.number() }), maySend: z.boolean() })
export type PackagesRead = z.infer<typeof packagesSchema>

const ROOT = '/portal/packages'
const one = z.object({ package: packageSchema })
const at = (packageId: string, act = ''): string => `${ROOT}/${encodeURIComponent(packageId)}${act}`
const pack = (work: Promise<{ package: Pack }>): Promise<Pack> => work.then((answer) => answer.package)

export const fetchPieces = (api: ApiClient, packageId: string | null, signal?: AbortSignal): Promise<PiecesRead> => api.get(`${ROOT}/pieces`, { ...(packageId ? { query: { packageId } } : {}), schema: piecesSchema, signal })
export const fetchPackages = (api: ApiClient, tab: 'mine' | 'arrived', signal?: AbortSignal): Promise<PackagesRead> => api.get(ROOT, { query: { tab }, schema: packagesSchema, signal })
export const fetchPackage = (api: ApiClient, packageId: string, signal?: AbortSignal): Promise<Pack> => pack(api.get(at(packageId), { schema: one, signal }))
export const fetchPrice = (api: ApiClient, lines: readonly string[], kind: PackageCourier): Promise<Transport> => api.post(`${ROOT}/price`, { body: { lines: [...lines], courier: kind }, schema: transport })

export interface AskBody {
  readonly lines: readonly { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
  readonly boxes: readonly string[]
  readonly boxPieces: readonly { readonly shipmentId: string; readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
  readonly to: Address
  readonly courier: Courier
  readonly whenNotReady: WhenNotReady
  readonly wantedOn: string | null
  readonly word: string | null
  readonly shownPrice?: number | null
}
/** `key`: the same Send after a lost answer is never two packages. */
export const sendPackage = (api: ApiClient, body: AskBody, key: string): Promise<Pack> => pack(api.post(ROOT, { body, schema: one, idempotencyKey: key }))
export const changePackage = (api: ApiClient, packageId: string, version: number, body: AskBody, key: string): Promise<Pack> => pack(api.request('PUT', at(packageId), { body: { ...body, version }, schema: one, idempotencyKey: key }))
export const takeBack = (api: ApiClient, packageId: string, version: number): Promise<Pack> => pack(api.post(at(packageId, '/take-back'), { body: { version }, schema: one, idempotencyKey: newIdempotencyKey() }))
export const answerPackage = (api: ApiClient, packageId: string, version: number, picks: readonly { readonly lineId: string; readonly offerId: string }[]): Promise<Pack> =>
  pack(api.post(at(packageId, '/answer'), { body: { version, picks: [...picks] }, schema: one, idempotencyKey: newIdempotencyKey() }))
export const undoPackage = (api: ApiClient, packageId: string, stepId: string, key: string): Promise<Pack> => pack(api.post(at(packageId, '/undo'), { body: { stepId }, schema: one, idempotencyKey: key }))
export const askToStop = (api: ApiClient, packageId: string, words: string | null): Promise<Pack> => pack(api.post(at(packageId, '/stop'), { body: { words }, schema: one, idempotencyKey: newIdempotencyKey() }))

const uploadSchema = z.object({ file: z.object({ id: z.string() }), upload: presignedSchema.nullable() })
export const announceLabel = (api: ApiClient, packageId: string, file: { readonly originalName: string; readonly contentType: string; readonly sizeBytes: number; readonly sha256: string }) =>
  api.post(at(packageId, '/label'), { body: file, schema: uploadSchema, idempotencyKey: newIdempotencyKey() })
export const labelDone = (api: ApiClient, packageId: string, fileId: string): Promise<Pack> => pack(api.post(at(packageId, `/label/${encodeURIComponent(fileId)}/complete`), { body: {}, schema: one, idempotencyKey: newIdempotencyKey() }))
