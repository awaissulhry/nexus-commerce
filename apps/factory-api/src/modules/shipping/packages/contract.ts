import { z } from 'zod'
import { amountMinor, businessDate, currency, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import {
  LINE_ANSWERS,
  OFFER_ANSWERS,
  PACKAGE_ADDRESS_FROM,
  PACKAGE_COURIERS,
  PACKAGE_LIMITS,
  PACKAGE_MAKERS,
  PACKAGE_PAYERS,
  PAYER_CHOICES,
  PACKAGE_PLACES,
  PACKAGE_SIDES,
  PACKAGE_STAGES,
  PACKAGE_STATES,
  REFUSAL_CODES,
  STEP_KINDS,
  WHEN_NOT_READY,
} from '@nexus/factory-domain/shipping-packages/rules'
import { PACKAGE_WARNINGS } from '@nexus/factory-domain/shipping-packages/words'
import { boxesView, officeBoxesView } from '../box-receipt/contract'

/**
 * Packages (modules/shipping/packages): what a customer asks for and the factory's answer. Three doors, three shapes: the customer's
 * holds its own numbers only (never an order, shipment or basket number of the factory's, never a person it was not given); the office's
 * holds everything of one customer; the floor's holds a customer code, pieces and sizes, never a name, an address, an order or a price.
 * A transport price is money.price in each. A refusal is a 409 whose issue path is `refusal/<CODE>` (factory-domain PACKAGE_REFUSALS).
 */

const L = PACKAGE_LIMITS
const text = (max: number) => z.string().trim().max(max)
const quantity = z.number().int().min(1).max(L.quantity)
const packageParams = input({ packageId: id() })
const versioned = { version: z.number().int().min(1).optional() }

// ---- what is asked (both doors) -----------------------------------------------------------------------------------------------------

const address = input({ from: z.enum(PACKAGE_ADDRESS_FROM), name: text(L.name), lines: text(L.street), postcode: text(L.postcode).nullable(), city: text(L.city), country: text(L.country).nullable(), phone: text(L.phone).nullable() })
const courier = input({ kind: z.enum(PACKAGE_COURIERS), name: text(L.courier).nullable() })
const askShape = {
  lines: z.array(input({ salesOrderLineId: id(), size: z.string().max(40), quantity })).max(L.lines),
  boxes: z.array(id()).max(50),
  /** Some pieces of a box in our warehouse: they go on their own, the rest stays there. */
  boxPieces: z.array(input({ shipmentId: id(), salesOrderLineId: id(), size: z.string().max(40), quantity })).max(L.lines).optional(),
  to: address,
  courier,
  whenNotReady: z.enum(WHEN_NOT_READY),
  wantedOn: businessDate().nullable(),
  word: text(L.word).nullable(),
  shownPrice: money.price(amountMinor().nullable()),
}

const addressOut = output({ from: z.enum(PACKAGE_ADDRESS_FROM), name: z.string(), lines: z.string(), postcode: z.string().nullable(), city: z.string(), country: z.string().nullable(), phone: z.string().nullable() })
const courierOut = output({ kind: z.enum(PACKAGE_COURIERS), name: z.string().nullable() })
/** `decided`: false while nobody chose who pays and we did not answer: the customer reads that we tell it. */
const transportOut = output({ payer: z.enum(PACKAGE_PAYERS), decided: z.boolean(), /** Minor units; null: no price is known yet. Left out for who sees no price. */ price: money.price(amountMinor().nullable()), currency: currency() })
const boxShare = { salesOrderLineId: id(), sizeKey: z.string(), free: z.number().int(), asked: z.array(output({ id: id(), seq: z.number().int().nullable(), quantity: z.number().int() })) }
const refusal = output({ code: z.enum(REFUSAL_CODES), words: z.string().nullable() }).nullable()

// ---- the customer ---------------------------------------------------------------------------------------------------------------------

const picture = output({ url: z.string(), expiresAt: z.string() }).nullable()
/** The office's: the picture the customer sees; `fileId` the design of its own line, so two pieces of one product with two designs stay two; null: none. */
const officePicture = output({ url: z.string(), expiresAt: z.string(), fileId: id().nullable() }).nullable()
const portalPiece = output({
  /** The order by its customer's own number and PO. */
  order: output({ id: id(), seq: z.number().int().nullable(), ref: z.string().nullable() }),
  name: z.string(),
  /** What the delivery's papers call it, where that is another name. */
  paperName: z.string().nullable(),
  colour: z.string(),
  /** null: made to measure (one garment, one rider). */
  size: z.string().nullable(),
  /** Made to measure: for whom, as the customer wrote it; null: not known, or not made to measure. */
  person: z.string().nullable(),
  picture,
})
const portalShare = output({ piece: portalPiece, quantity: z.number().int() })
const hiddenAddress = output({ hidden: z.literal(true) })

const portalPackage = output({
  id: id(),
  version: z.number().int(),
  seq: z.number().int().nullable(),
  state: z.enum(PACKAGE_STATES),
  stage: z.enum(PACKAGE_STAGES),
  /** The place on the bar Sent · Yes · Packed · On the way · Arrived; -1: a no, or taken back. */
  place: z.number().int(),
  madeBy: z.enum(PACKAGE_MAKERS),
  askedAt: instant(),
  to: z.union([addressOut, hiddenAddress]).nullable(),
  courier: courierOut,
  labelSent: z.boolean(),
  transport: transportOut,
  wantedOn: businessDate().nullable(),
  /** The day all of it leaves, as far as it is known. */
  leavesOn: businessDate().nullable(),
  whenNotReady: z.enum(WHEN_NOT_READY),
  word: z.string().nullable(),
  /** The factory's word with its answer, and who wrote it (null: a person this customer was not given: "the factory"). */
  answer: output({ words: z.string().nullable(), by: z.string().nullable(), at: instant() }).nullable(),
  refusal,
  pieces: z.number().int(),
  orders: z.array(output({ id: id(), seq: z.number().int().nullable(), ref: z.string().nullable() })),
  lines: z.array(
    output({
      id: id(),
      place: z.enum(PACKAGE_PLACES),
      boxId: id().nullable(),
      /** Only these pieces of that box. */
      boxPieces: z.boolean(),
      salesOrderLineId: id(),
      /** The size as the order keys it (what an ask sends back). */
      sizeKey: z.string(),
      piece: portalPiece,
      quantity: z.number().int(),
      ready: z.number().int(),
      readyOn: businessDate().nullable(),
      answer: z.enum(LINE_ANSWERS).nullable(),
      goes: z.number().int(),
      waits: z.number().int(),
      waitUntil: businessDate().nullable(),
      instead: portalShare.nullable(),
      /**
       * While the factory's change waits for the yes: every way it offers for the missing pieces, its own pick first. Empty: nothing to
       * pick for this line. `goesNow` and `leavesOn`: how many pieces of the package go first, and when all has left, with this way.
       */
      ways: z.array(output({ id: id(), answer: z.enum(OFFER_ANSWERS), instead: portalShare.nullable(), waitUntil: businessDate().nullable(), pieces: z.number().int(), goesNow: z.number().int(), leavesOn: businessDate().nullable() })),
    }),
  ),
  /** Only while a change waits for the customer's yes. */
  change: output({
    things: z.number().int(),
    /** What it was, for what is not a piece: the courier, the day, the price, the address. */
    before: output({ courier: courierOut.nullable(), wantedOn: businessDate().nullable(), transport: transportOut.nullable(), to: z.union([addressOut, hiddenAddress]).nullable() }),
    changed: z.array(z.enum(['COURIER', 'DAY', 'PRICE', 'ADDRESS'])),
  }).nullable(),
  shipments: z.array(
    output({
      shipmentId: id(),
      stage: z.enum(['WAITS', 'PACKING', 'ON_THE_WAY', 'ARRIVED', 'CAME_BACK']),
      place: z.enum(PACKAGE_PLACES),
      carrierName: z.string().nullable(),
      tracking: z.array(output({ number: z.string(), url: z.string().nullable() })),
      expectedOn: instant().nullable(),
      packedAt: instant().nullable(),
      leftAt: instant().nullable(),
      arrivedAt: instant().nullable(),
      pieces: z.number().int(),
      /** Its boxes, once it is packed: what is in each and whether it came. */
      boxes: boxesView.nullable(),
    }),
  ),
  stopAsked: z.boolean(),
  steps: z.array(output({ id: id(), kind: z.enum(STEP_KINDS), side: z.enum(PACKAGE_SIDES), to: z.enum(PACKAGE_STATES), at: instant(), by: z.string().nullable(), mine: z.boolean() })),
  may: output({ change: z.boolean(), takeBack: z.boolean(), answer: z.boolean(), stop: z.boolean(), sendAgain: z.boolean() }),
})
export type PortalPackageView = z.infer<typeof portalPackage>

/** A delivery of the customer that nobody asked for as a package: "the factory sent it by itself". */
const portalSent = output({
  shipmentId: id(),
  stage: z.enum(['WAITS', 'PACKING', 'ON_THE_WAY', 'ARRIVED', 'CAME_BACK']),
  orders: z.array(output({ id: id(), seq: z.number().int().nullable(), ref: z.string().nullable() })),
  to: z.union([output({ name: z.string().nullable(), city: z.string().nullable() }), hiddenAddress]).nullable(),
  /** It goes through a warehouse of the factory: where it is. */
  viaWarehouse: z.string().nullable(),
  carrierName: z.string().nullable(),
  tracking: z.array(output({ number: z.string(), url: z.string().nullable() })),
  expectedOn: instant().nullable(),
  leftAt: instant().nullable(),
  arrivedAt: instant().nullable(),
  pieces: z.number().int(),
  shares: z.array(portalShare),
})

export const portalPiecesContract = defineContract({
  querystring: input({ packageId: id().optional() }),
  response: {
    200: output({
      asOf: instant(),
      rows: z.array(
        output({
          salesOrderLineId: id(),
          sizeKey: z.string(),
          piece: portalPiece,
          /** READY and SOON can be picked; IN_PACKAGE is asked for already; PACKING: the factory has it on a delivery. */
          state: z.enum(['READY', 'SOON', 'IN_PACKAGE', 'PACKING']),
          quantity: z.number().int(),
          readyOn: businessDate().nullable(),
          inPackage: output({ id: id(), seq: z.number().int().nullable() }).nullable(),
        }),
      ),
      /** `whole`: the box may go as it is; a share's `free`: how many of it may go on their own, `asked`: what other packages take of it. */
      boxes: z.array(output({ shipmentId: id(), placeName: z.string(), placeCity: z.string().nullable(), since: instant(), pieces: z.number().int(), whole: z.boolean(), shares: z.array(portalShare.extend(boxShare)), inPackage: output({ id: id(), seq: z.number().int().nullable() }).nullable() })),
      couriers: z.array(z.string()),
      /** The address and the courier of last time; null: the first package (or the reader sees no address). */
      last: output({ to: addressOut, courier: courierOut }).nullable(),
      seesAddress: z.boolean(),
      maySend: z.boolean(),
    }),
  },
})

export const portalPriceContract = defineContract({
  body: input({ lines: z.array(id()).max(L.lines), courier: z.enum(PACKAGE_COURIERS) }),
  response: { 200: transportOut },
})

export const portalPackagesContract = defineContract({
  querystring: input({ tab: z.enum(['mine', 'arrived']).default('mine') }),
  response: { 200: output({ asOf: instant(), packages: z.array(portalPackage), sent: z.array(portalSent), counts: output({ ready: z.number().int(), mine: z.number().int(), yourYes: z.number().int() }), maySend: z.boolean() }) },
})
const onePackage = { 200: output({ package: portalPackage }) }
export const portalPackageContract = defineContract({ params: packageParams, response: onePackage })
export const portalAskContract = defineContract({ body: input(askShape), response: { 201: output({ package: portalPackage }) } })
export const portalChangeContract = defineContract({ params: packageParams, body: input({ ...versioned, ...askShape }), response: onePackage })
export const portalActContract = defineContract({ params: packageParams, body: input({ ...versioned }), response: onePackage })
export const portalAnswerContract = defineContract({ params: packageParams, body: input({ ...versioned, picks: z.array(input({ lineId: id(), offerId: id() })).max(L.lines) }), response: onePackage })
export const portalUndoContract = defineContract({ params: packageParams, body: input({ stepId: id() }), response: onePackage })
export const portalStopContract = defineContract({ params: packageParams, body: input({ words: text(L.word).nullable() }), response: onePackage })
const upload = output({ method: z.string(), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: instant() }).nullable()
const fileOut = output({ id: id(), originalName: z.string(), sizeBytes: z.number().int(), status: z.string() })
export const portalLabelContract = defineContract({
  params: packageParams,
  body: input({ originalName: z.string().trim().min(1).max(200), contentType: z.string().trim().min(3).max(100), sizeBytes: z.number().int().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  response: { 201: output({ file: fileOut, upload }) },
})
export const portalLabelDoneContract = defineContract({ params: input({ packageId: id(), fileId: id() }), body: input({}), response: onePackage })

// ---- the office -------------------------------------------------------------------------------------------------------------------------

const officePiece = output({
  salesOrderLineId: id(),
  sizeKey: z.string(),
  order: output({ id: id(), number: z.string() }),
  styleId: id(),
  colourwayId: id(),
  name: z.string(),
  code: z.string(),
  colour: z.string(),
  size: z.string().nullable(),
  madeToMeasure: z.boolean(),
  picture: officePicture,
})
const officeShare = output({ piece: officePiece, quantity: z.number().int() })
const after = output({ ready: z.number().int(), open: z.number().int(), promised: businessDate().nullable() }).nullable()
const both = output({ en: z.string(), it: z.string() })
const person = output({ id: id(), name: z.string() }).nullable()

const offerOut = output({ answer: z.enum(OFFER_ANSWERS), instead: officeShare.nullable(), waitUntil: businessDate().nullable() })
const answerOut = {
  answer: z.enum(LINE_ANSWERS),
  keeps: z.number().int(),
  instead: officeShare.nullable(),
  waitUntil: businessDate().nullable(),
}
/** Who has a box open to pack it: "Pia packs it". `hidden`: the site does not name its workers. */
const packer = output({ name: z.string().nullable(), hidden: z.boolean(), mine: z.boolean(), since: instant() })
const officePackage = output({
  id: id(),
  version: z.number().int(),
  seq: z.number().int().nullable(),
  companyId: id(),
  party: output({ id: id(), code: z.string(), name: z.string() }),
  state: z.enum(PACKAGE_STATES),
  stage: z.enum(PACKAGE_STAGES),
  place: z.number().int(),
  madeBy: z.enum(PACKAGE_MAKERS),
  askedAt: instant(),
  askedBy: person,
  to: addressOut.nullable(),
  courier: courierOut,
  label: output({ fileId: id(), name: z.string() }).nullable(),
  transport: transportOut,
  /** Nobody said who pays: the office says it with its yes. `last`: what it said the last time for this customer; null: never yet. */
  payerAsk: output({ last: z.enum(PAYER_CHOICES).nullable() }).nullable(),
  wantedOn: businessDate().nullable(),
  leavesOn: businessDate().nullable(),
  whenNotReady: z.enum(WHEN_NOT_READY),
  justTell: z.boolean(),
  word: z.string().nullable(),
  answer: output({ words: z.string().nullable(), by: person, at: instant() }).nullable(),
  refusal,
  pieces: output({ asked: z.number().int(), ready: z.number().int() }),
  /** The part of the agreed transport price that is on no shipment and that none can take any more: the office bills it by hand. 0: none. */
  unbilled: money.price(amountMinor()),
  orders: z.array(output({ id: id(), number: z.string() })),
  lines: z.array(
    output({
      id: id(),
      place: z.enum(PACKAGE_PLACES),
      boxId: id().nullable(),
      /** Only these pieces of that box. */
      boxPieces: z.boolean(),
      piece: officePiece,
      quantity: z.number().int(),
      ready: z.number().int(),
      readyOn: businessDate().nullable(),
      /** The department the missing pieces are at now. */
      where: both.nullable(),
      /** `offers`: the other ways the customer may pick, beside this one. */
      answered: output({ ...answerOut, offers: z.array(offerOut) }).nullable(),
      proposals: z.array(output({ kind: z.enum(['SAME_PIECE', 'WAIT', 'REPLACE', 'WITHOUT']), ...answerOut, needsCustomer: z.boolean(), after })),
    }),
  ),
  /** "Pieces are asked from 2 places": how many shipments the yes makes, as far as it is known now. */
  warnings: z.array(output({ code: z.enum(PACKAGE_WARNINGS), order: output({ id: id(), number: z.string() }).nullable(), value: z.string().nullable() })),
  /** What the main button does now (a change goes with every way the app proposes, unless the office takes one off): yes as asked, yes with the app's pick, or a change the customer must agree to. */
  main: z.enum(['YES', 'YES_WITH', 'SEND_CHANGE', 'PICK']).nullable(),
  /** `some`: only some pieces of that box; they leave on their own (`part`: the sending they left with). */
  shipments: z.array(output({ shipmentId: id(), number: z.string(), status: z.string(), place: z.enum(PACKAGE_PLACES), some: z.boolean(), partId: id().nullable(), stage: z.enum(['WAITS', 'PACKING', 'ON_THE_WAY', 'ARRIVED', 'CAME_BACK']), pieces: z.number().int(), boxed: z.number().int(), packer: packer.nullable(), boxes: officeBoxesView.nullable() })),
  /** The packing bench proposes something else for a line. */
  proposal: output({ stepId: id(), by: z.string().nullable(), byHidden: z.boolean(), words: z.string().nullable(), at: instant(), lines: z.array(output({ lineId: id(), ...answerOut })) }).nullable(),
  /** The customer changed its ask after the last answer: only what is new. */
  news: output({ added: z.array(id()), gone: z.array(officeShare), fields: z.array(z.enum(['ADDRESS', 'COURIER', 'DAY', 'WHEN_NOT_READY', 'WORD'])) }).nullable(),
  stopAskedAt: instant().nullable(),
  steps: z.array(output({ id: id(), kind: z.enum(STEP_KINDS), side: z.enum(PACKAGE_SIDES), to: z.enum(PACKAGE_STATES), at: instant(), by: z.string().nullable(), byHidden: z.boolean(), words: z.string().nullable() })),
  may: output({ yes: z.boolean(), change: z.boolean(), no: z.boolean(), takeBack: z.boolean(), openAgain: z.boolean() }),
})
export type OfficePackageView = z.infer<typeof officePackage>

const oneOffice = { 200: output({ package: officePackage }) }
export const officeListContract = defineContract({
  querystring: input({ companyId: id().optional(), partyId: id().optional(), salesOrderId: id().optional(), tab: z.enum(['toAnswer', 'toPack', 'onTheWay', 'arrived', 'ended', 'all']).default('toAnswer') }),
  response: { 200: output({ asOf: instant(), packages: z.array(officePackage), counts: output({ toAnswer: z.number().int(), waiting: z.number().int(), toPack: z.number().int() }) }) },
})
export const officeOneContract = defineContract({
  params: packageParams,
  response: { 200: output({ package: officePackage, /** "Another piece…": the customer's other free pieces, for each line that misses one. */ others: z.array(output({ lineId: id(), pieces: z.array(output({ piece: officePiece, ready: z.number().int(), same: z.boolean(), after })) })), couriers: z.array(z.string()) }) },
})
const lineAnswer = input({ lineId: id(), answer: z.enum(LINE_ANSWERS), keeps: z.number().int().min(0).max(L.quantity), instead: input({ salesOrderLineId: id(), size: z.string().max(40), quantity }).nullable(), waitUntil: businessDate().nullable(), offers: z.array(input({ answer: z.enum(OFFER_ANSWERS), instead: input({ salesOrderLineId: id(), size: z.string().max(40), quantity }).nullable(), waitUntil: businessDate().nullable() })).max(L.offers).optional() })
export const officeYesContract = defineContract({ params: packageParams, body: input({ ...versioned, lines: z.array(lineAnswer).max(L.lines).optional(), leavesOn: businessDate().nullable().optional(), /** Who pays the transport, when nobody said it (`payerAsk`). */ payer: z.enum(PAYER_CHOICES).optional() }), response: oneOffice })
export const officeChangeContract = defineContract({
  params: packageParams,
  body: input({ ...versioned, lines: z.array(lineAnswer).max(L.lines).optional(), courier: courier.optional(), leavesOn: businessDate().nullable().optional(), payer: z.enum(PACKAGE_PAYERS).optional(), transportPrice: money.price(amountMinor().nullable()), to: address.optional(), words: text(L.word).nullable().optional(), /** "Send them anyway": the words look like a price (409 refusal/NAMES_A_PRICE), and the writer means it. */ pricesInWordsOk: notMoney(z.boolean().optional()) }),
  response: oneOffice,
})
export const officeNoContract = defineContract({ params: packageParams, body: input({ ...versioned, code: z.enum(REFUSAL_CODES), words: text(L.word).nullable().optional(), /** "Send them anyway": the words look like a price (409 refusal/NAMES_A_PRICE), and the writer means it. */ pricesInWordsOk: notMoney(z.boolean().optional()) }), response: oneOffice })
export const officeTakeBackContract = defineContract({ params: packageParams, body: input({ ...versioned, words: text(L.word).nullable().optional() }), response: oneOffice })
export const officeActContract = defineContract({ params: packageParams, body: input({ ...versioned }), response: oneOffice })
export const officeUndoContract = defineContract({ params: packageParams, body: input({ stepId: id() }), response: oneOffice })
export const officeStopContract = defineContract({ params: packageParams, body: input({ ...versioned, answer: z.enum(['STOP', 'TOO_LATE']) }), response: oneOffice })
export const officePiecesContract = defineContract({
  querystring: input({ companyId: id(), partyId: id() }),
  response: {
    200: output({
      rows: z.array(output({ piece: officePiece, ready: z.number().int(), soon: z.number().int(), packing: z.number().int(), readyOn: businessDate().nullable(), inPackages: z.array(output({ id: id(), seq: z.number().int().nullable(), quantity: z.number().int() })) })),
      boxes: z.array(output({ shipmentId: id(), placeName: z.string(), placeCity: z.string().nullable(), since: instant(), whole: z.boolean(), shares: z.array(officeShare.extend(boxShare)), inPackage: output({ id: id(), seq: z.number().int().nullable() }).nullable() })),
      couriers: z.array(z.string()),
      last: output({ to: addressOut, courier: courierOut }).nullable(),
    }),
  },
})
export const officeAskContract = defineContract({ body: input({ companyId: id(), partyId: id(), ...askShape }), response: { 201: output({ package: officePackage }) } })

const ruleRow = output({ version: z.number().int().nullable(), portalOn: z.boolean(), couriers: z.array(z.string()).nullable(), payer: z.enum(PACKAGE_PAYERS).nullable(), transportPrice: money.price(amountMinor().nullable()), justTell: z.boolean().nullable(), floorAsksCustomer: z.boolean().nullable() })
const rules = output({
  companyId: id(),
  partyId: id().nullable(),
  currency: currency(),
  company: ruleRow,
  customer: ruleRow.nullable(),
  /**
   * Products of nobody's kind: for these only the same product, in another size or colour, is offered when a piece is not ready. null: this
   * person does not see the products.
   */
  withoutKind: z.number().int().nullable(),
  /** What both rows come to for this customer. */
  now: output({ couriers: z.array(z.string()), payer: z.enum(PACKAGE_PAYERS).nullable(), transportPrice: money.price(amountMinor().nullable()), justTell: z.boolean(), floorAsksCustomer: z.boolean(), portalOn: z.boolean() }),
})
export const rulesContract = defineContract({ querystring: input({ companyId: id(), partyId: id().optional() }), response: { 200: rules } })
export const productsWithoutKindContract = defineContract({
  querystring: input({ companyId: id() }),
  response: {
    200: output({
      products: z.array(output({ id: id(), code: z.string(), name: z.string(), version: z.number().int(), maySet: z.boolean() })),
      /** How many there are: the list holds the first ones. */
      count: z.number().int(),
      /** The factory's own product types a product without a kind may take. */
      kinds: z.array(output({ id: id(), name: z.string() })),
    }),
  },
})
export const saveRuleContract = defineContract({
  body: input({
    companyId: id(),
    partyId: id().nullable().optional(),
    version: z.number().int().min(1).nullable().optional(),
    portalOn: z.boolean().optional(),
    couriers: z.array(text(L.courier)).max(L.couriers).nullable().optional(),
    payer: z.enum(PACKAGE_PAYERS).nullable().optional(),
    transportPrice: money.price(amountMinor().nullable()),
    justTell: z.boolean().nullable().optional(),
    floorAsksCustomer: z.boolean().nullable().optional(),
  }),
  response: { 200: rules },
})

// ---- the floor -----------------------------------------------------------------------------------------------------------------------------

const floorPiece = output({ salesOrderLineId: id(), sizeKey: z.string(), styleId: id(), colourwayId: id(), name: z.string(), colour: z.string(), size: z.string().nullable() })
const floorPackage = output({
  /** On the floor: its order is only for named people, and this person is not named: what the garment is and whose is left out (quality/final/named-answer.ts). */
  onlyNamed: z.boolean().optional(),
  id: id(),
  version: z.number().int(),
  seq: z.number().int().nullable(),
  /** The customer's code: the only thing of the customer a packing person reads. */
  customer: z.string(),
  courier: z.string().nullable(),
  collects: z.boolean(),
  leavesOn: businessDate().nullable(),
  pieces: z.number().int(),
  /** Its shipments of this site: the packing page of each. */
  shipments: z.array(output({ shipmentId: id(), stage: z.enum(['WAITS', 'PACKING', 'ON_THE_WAY', 'ARRIVED', 'CAME_BACK']), pieces: z.number().int(), boxed: z.number().int(), packer: packer.nullable() })),
  lines: z.array(
    output({
      id: id(),
      /** The asked piece; `sends`: what goes in the box now for it, and how many of each lie in one already. */
      piece: floorPiece,
      sends: z.array(output({ piece: floorPiece, quantity: z.number().int(), boxed: z.number().int() })),
      /** These join later: agreed already, nothing to ask. `readyOn`: until when, `where`: the department they are at. */
      waits: z.number().int(),
      readyOn: businessDate().nullable(),
      where: both.nullable(),
      /**
       * "Other piece…" for pieces that should go now and lie in no box yet: the same one goes in at once; for another one of the same kind,
       * and to send without it, the office is asked. null: nothing to say about this line.
       */
      other: output({ quantity: z.number().int(), same: floorPiece.nullable(), pieces: z.array(floorPiece), canLeaveOut: z.boolean() }).nullable(),
    }),
  ),
  /** The office has a proposal of the bench, or the customer has a question about a box that is begun: nobody packs on before the answer. */
  asked: z.enum(['OFFICE', 'CUSTOMER']).nullable(),
  lastStep: output({ id: id(), kind: z.enum(STEP_KINDS), at: instant(), floor: z.boolean() }).nullable(),
})
export type FloorPackageView = z.infer<typeof floorPackage>
const oneFloor = { 200: output({ package: floorPackage }) }
export const floorListContract = defineContract({ response: { 200: output({ packages: z.array(floorPackage) }) } })
export const floorSwapContract = defineContract({ params: packageParams, body: input({ lineId: id(), salesOrderLineId: id(), size: z.string().max(40), /** Left out: all of the line that lie in no box yet. */ quantity: quantity.optional() }), response: oneFloor })
export const floorProposeContract = defineContract({
  params: packageParams,
  body: input({ lineId: id(), answer: z.enum(['REPLACED', 'LEFT_OUT']), quantity: quantity.optional(), instead: input({ salesOrderLineId: id(), size: z.string().max(40) }).nullable(), words: text(L.word).nullable() }),
  response: oneFloor,
})
export const floorUndoContract = defineContract({ params: packageParams, body: input({ stepId: id() }), response: oneFloor })
export const floorPieceContract = defineContract({
  params: packageParams,
  querystring: input({ code: z.string().trim().min(3).max(80) }),
  response: { 200: output({ basket: z.string(), piece: floorPiece, quantity: z.number().int(), /** Which line it is of, or could stand in for. */ lineId: id().nullable(), fits: z.enum(['ASKED', 'SAME', 'OTHER']) }) },
})

// ---- who packs a box (office and floor, every shipment) -------------------------------------------------------------------------------------

const packerParams = input({ shipmentId: id() })
const packerOut = { 200: output({ shipmentId: id(), packer: packer.nullable() }) }
export const whoPacksContract = defineContract({ params: packerParams, response: packerOut })
export const openBoxContract = defineContract({ params: packerParams, body: input({ takeOver: z.boolean().default(false) }), response: packerOut })
export const leaveBoxContract = defineContract({ params: packerParams, body: input({}), response: packerOut })
