import { z } from 'zod'
import { LINE_ANSWERS, OFFER_ANSWERS, PACKAGE_COURIERS, PACKAGE_PAYERS, PAYER_CHOICES, PACKAGE_PLACES, PACKAGE_STAGES, PACKAGE_STATES, STEP_KINDS, type LineAnswer, type PayerChoice, type OfferAnswer, type PackageCourier, type RefusalCode } from '@nexus/factory-domain/shipping-packages/rules'
import { PACKAGE_WARNINGS } from '@nexus/factory-domain/shipping-packages/words'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'

/**
 * Packages customers ask for, the office's door (apps/factory-api modules/shipping/packages). The page reads only what it uses. A price is
 * absent for a person who sees none.
 */

const both = z.object({ en: z.string(), it: z.string() })
const order = z.object({ id: z.string(), number: z.string() })
const piece = z.object({ salesOrderLineId: z.string(), sizeKey: z.string(), order, name: z.string(), code: z.string(), colour: z.string(), size: z.string().nullable(), madeToMeasure: z.boolean(), picture: z.object({ url: z.string(), expiresAt: z.string(), fileId: z.string().nullable().optional() }).nullable() })
export type OfficePiece = z.infer<typeof piece>
const share = z.object({ piece, quantity: z.number() })
const after = z.object({ ready: z.number(), open: z.number(), promised: z.string().nullable() }).nullable()
const person = z.object({ id: z.string(), name: z.string() }).nullable()
const address = z.object({ from: z.enum(['OWN_ADDRESS', 'OWN_CUSTOMER', 'TYPED']), name: z.string(), lines: z.string(), postcode: z.string().nullable(), city: z.string(), country: z.string().nullable(), phone: z.string().nullable() })
export type OfficeAddress = z.infer<typeof address>
const answer = { answer: z.enum(LINE_ANSWERS), keeps: z.number(), instead: share.nullable(), waitUntil: z.string().nullable() }
const proposal = z.object({ kind: z.enum(['SAME_PIECE', 'WAIT', 'REPLACE', 'WITHOUT']), ...answer, needsCustomer: z.boolean(), after })
export type Proposal = z.infer<typeof proposal>

export const officePackageSchema = z.object({
  id: z.string(),
  version: z.number(),
  seq: z.number().nullable(),
  companyId: z.string(),
  party: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  state: z.enum(PACKAGE_STATES),
  stage: z.enum(PACKAGE_STAGES),
  askedAt: z.string(),
  askedBy: person,
  to: address.nullable(),
  courier: z.object({ kind: z.enum(PACKAGE_COURIERS), name: z.string().nullable() }),
  label: z.object({ fileId: z.string(), name: z.string() }).nullable(),
  transport: z.object({ payer: z.enum(PACKAGE_PAYERS), /** False: nobody said who pays. */ decided: z.boolean().default(true), price: z.number().nullable().optional(), currency: z.string() }),
  /** The office says with its yes who pays; `last`: what it said the last time for this customer. */
  payerAsk: z.object({ last: z.enum(PAYER_CHOICES).nullable() }).nullable().default(null),
  wantedOn: z.string().nullable(),
  leavesOn: z.string().nullable(),
  word: z.string().nullable(),
  answer: z.object({ words: z.string().nullable(), by: person, at: z.string() }).nullable(),
  pieces: z.object({ asked: z.number(), ready: z.number() }),
  /** Of the agreed transport price: what is on no shipment and that none can take any more. Not there for who sees no price. */
  unbilled: z.number().optional(),
  orders: z.array(order),
  lines: z.array(z.object({ id: z.string(), place: z.enum(PACKAGE_PLACES), piece, quantity: z.number(), ready: z.number(), readyOn: z.string().nullable(), where: both.nullable(), answered: z.object({ ...answer, offers: z.array(z.object({ answer: z.enum(OFFER_ANSWERS), instead: share.nullable(), waitUntil: z.string().nullable() })) }).nullable(), proposals: z.array(proposal) })),
  warnings: z.array(z.object({ code: z.enum(PACKAGE_WARNINGS), order: order.nullable(), value: z.string().nullable() })),
  main: z.enum(['YES', 'YES_WITH', 'SEND_CHANGE', 'PICK']).nullable(),
  /** `some`: only single pieces of that box in our warehouse; they leave on their own (`partId`: with which sending they did). */
  shipments: z.array(z.object({ shipmentId: z.string(), number: z.string(), status: z.string().optional(), some: z.boolean().optional(), partId: z.string().nullable().optional(), stage: z.enum(['WAITS', 'PACKING', 'ON_THE_WAY', 'ARRIVED', 'CAME_BACK']), pieces: z.number(), boxed: z.number().optional(), packer: z.object({ name: z.string().nullable(), hidden: z.boolean(), mine: z.boolean() }).nullable() })),
  proposal: z.object({ stepId: z.string(), by: z.string().nullable(), words: z.string().nullable(), at: z.string(), lines: z.array(z.object({ lineId: z.string(), ...answer })) }).nullable(),
  news: z.object({ added: z.array(z.string()), gone: z.array(share), fields: z.array(z.string()) }).nullable(),
  stopAskedAt: z.string().nullable(),
  steps: z.array(z.object({ id: z.string(), kind: z.enum(STEP_KINDS), side: z.enum(['CUSTOMER', 'OFFICE', 'FLOOR', 'APP']), at: z.string(), by: z.string().nullable() })),
  may: z.object({ yes: z.boolean(), change: z.boolean(), no: z.boolean(), takeBack: z.boolean(), openAgain: z.boolean() }),
})
export type OfficePackage = z.infer<typeof officePackageSchema>
export type OfficeLine = OfficePackage['lines'][number]

const list = z.object({ packages: z.array(officePackageSchema) })
const one = z.object({ package: officePackageSchema })
export const fullSchema = z.object({ package: officePackageSchema, others: z.array(z.object({ lineId: z.string(), pieces: z.array(z.object({ piece, ready: z.number(), same: z.boolean(), after })) })), couriers: z.array(z.string()) })
export type OfficeFull = z.infer<typeof fullSchema>

const ROOT = '/shipping/packages'
const at = (packageId: string, act = ''): string => `${ROOT}/${encodeURIComponent(packageId)}${act}`
const answered = (work: Promise<z.infer<typeof one>>): Promise<OfficePackage> => work.then((value) => value.package)

/** `orderId`: only packages with a piece of this order. */
export const fetchToDo = async (api: ApiClient, place: { readonly companyId: string; readonly orderId?: string | undefined }, signal?: AbortSignal): Promise<{ readonly answer: readonly OfficePackage[]; readonly pack: readonly OfficePackage[] }> => {
  const read = (tab: 'toAnswer' | 'toPack') => api.get(ROOT, { query: { companyId: place.companyId, salesOrderId: place.orderId, tab }, schema: list, signal }).then((value) => value.packages)
  const [toAnswer, toPack] = await Promise.all([read('toAnswer'), read('toPack')])
  const asked = new Set(toAnswer.map((pack) => pack.id))
  return { answer: toAnswer, pack: toPack.filter((pack) => !asked.has(pack.id)) }
}
export const fetchFull = (api: ApiClient, packageId: string, signal?: AbortSignal): Promise<OfficeFull> => api.get(at(packageId), { schema: fullSchema, signal })

export interface InsteadInput {
  readonly salesOrderLineId: string
  readonly size: string
  readonly quantity: number
}
export interface WayInput {
  readonly answer: OfferAnswer
  readonly instead: InsteadInput | null
  readonly waitUntil: string | null
}
export interface LineInput {
  readonly lineId: string
  readonly answer: LineAnswer
  readonly keeps: number
  readonly instead: InsteadInput | null
  readonly waitUntil: string | null
  readonly offers?: readonly WayInput[]
}
export interface ChangeInput {
  readonly lines?: readonly LineInput[]
  readonly courier?: { readonly kind: PackageCourier; readonly name: string | null }
  readonly leavesOn?: string | null
  readonly transportPrice?: number | null
  readonly payer?: PayerChoice
  readonly to?: OfficeAddress
  readonly words?: string | null
  /** "Send anyway": the words look like a price, and the writer means it. */
  readonly pricesInWordsOk?: true
}
const post = (api: ApiClient, packageId: string, act: string, body: object, key: string = newIdempotencyKey()): Promise<OfficePackage> => answered(api.post(at(packageId, act), { body, schema: one, idempotencyKey: key }))
export const sayYes = (api: ApiClient, pack: OfficePackage, lines?: readonly LineInput[], payer: PayerChoice | null = null): Promise<OfficePackage> => post(api, pack.id, '/yes', { version: pack.version, ...(lines && lines.length > 0 ? { lines } : {}), ...(payer ? { payer } : {}) })
export const sendChange = (api: ApiClient, pack: OfficePackage, change: ChangeInput): Promise<OfficePackage> => post(api, pack.id, '/change', { version: pack.version, ...change, ...(change.lines && change.lines.length > 0 ? {} : { lines: undefined }) })
export const sayNo = (api: ApiClient, pack: OfficePackage, code: RefusalCode, words: string | null, pricesInWordsOk = false): Promise<OfficePackage> => post(api, pack.id, '/no', { version: pack.version, code, words, ...(pricesInWordsOk ? { pricesInWordsOk } : {}) })
export const takeBack = (api: ApiClient, pack: OfficePackage): Promise<OfficePackage> => post(api, pack.id, '/take-back', { version: pack.version, words: null })
export const answerStop = (api: ApiClient, pack: OfficePackage, answer: 'STOP' | 'TOO_LATE'): Promise<OfficePackage> => post(api, pack.id, '/stop', { version: pack.version, answer })
export const keepAgreed = (api: ApiClient, pack: OfficePackage): Promise<OfficePackage> => post(api, pack.id, '/keep', { version: pack.version })
export const openAgain = (api: ApiClient, pack: OfficePackage): Promise<OfficePackage> => post(api, pack.id, '/open-again', { version: pack.version })
export const undoAnswer = (api: ApiClient, packageId: string, stepId: string, key: string): Promise<OfficePackage> => post(api, packageId, '/undo', { stepId }, key)

// ---- a package for a customer who called ----

const piecesSchema = z.object({
  rows: z.array(z.object({ piece, ready: z.number(), soon: z.number(), readyOn: z.string().nullable() })),
  boxes: z.array(z.object({ shipmentId: z.string(), placeName: z.string(), placeCity: z.string().nullable(), whole: z.boolean(), shares: z.array(share.extend({ free: z.number() })), inPackage: z.object({ id: z.string(), seq: z.number().nullable() }).nullable() })),
  couriers: z.array(z.string()),
  last: z.object({ to: address, courier: z.object({ kind: z.enum(PACKAGE_COURIERS), name: z.string().nullable() }) }).nullable(),
})
export type OfficePieces = z.infer<typeof piecesSchema>
export const fetchPieces = (api: ApiClient, place: { readonly companyId: string; readonly partyId: string }, signal?: AbortSignal): Promise<OfficePieces> => api.get(`${ROOT}/pieces`, { query: { ...place }, schema: piecesSchema, signal })

export interface NewPackage {
  readonly companyId: string
  readonly partyId: string
  readonly lines: readonly { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
  readonly boxes: readonly string[]
  readonly boxPieces: readonly { readonly shipmentId: string; readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
  readonly to: OfficeAddress
  readonly courier: { readonly kind: PackageCourier; readonly name: string | null }
  readonly whenNotReady: 'ASK'
  readonly wantedOn: string | null
  readonly word: string | null
}
export const makePackage = (api: ApiClient, body: NewPackage, idempotencyKey: string): Promise<OfficePackage> => answered(api.post(ROOT, { body, schema: one, idempotencyKey }))

// ---- how packages are sent (Carriers & shipping) ----

const rulesSchema = z.object({ company: z.object({ version: z.number().nullable(), portalOn: z.boolean(), couriers: z.array(z.string()).nullable() }), withoutKind: z.number().nullable() })
export type PackageRules = z.infer<typeof rulesSchema>
export const fetchRules = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<PackageRules> => api.get('/shipping/package-rules', { query: { companyId }, schema: rulesSchema, signal })
export const saveRules = (api: ApiClient, companyId: string, rules: PackageRules, change: { readonly portalOn?: boolean; readonly couriers?: readonly string[] }): Promise<PackageRules> =>
  api.request('PUT', '/shipping/package-rules', { body: { companyId, ...(rules.company.version === null ? {} : { version: rules.company.version }), ...change }, schema: rulesSchema, idempotencyKey: newIdempotencyKey() })

const kindsSchema = z.object({ products: z.array(z.object({ id: z.string(), code: z.string(), name: z.string(), version: z.number(), maySet: z.boolean() })), count: z.number(), kinds: z.array(z.object({ id: z.string(), name: z.string() })) })
export type ProductsWithoutKind = z.infer<typeof kindsSchema>
export const fetchWithoutKind = (api: ApiClient, companyId: string, signal?: AbortSignal): Promise<ProductsWithoutKind> => api.get('/shipping/package-rules/products-without-kind', { query: { companyId }, schema: kindsSchema, signal })
/** A product's kind is its own field: the product's route, its right and its version. */
export const giveKind = (api: ApiClient, product: { readonly id: string; readonly version: number }, typeId: string | null): Promise<{ readonly version: number }> =>
  api.request('PUT', `/product/styles/${encodeURIComponent(product.id)}/type`, { body: { typeId, version: product.version }, schema: z.object({ styleType: z.object({ style: z.object({ version: z.number() }) }) }), idempotencyKey: newIdempotencyKey() }).then((value) => value.styleType.style)
