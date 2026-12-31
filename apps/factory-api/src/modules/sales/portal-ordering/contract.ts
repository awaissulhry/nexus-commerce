import { OPTION_LIMITS } from '@nexus/factory-domain/product/options/rules'
import { inWords, saidAlways } from '@nexus/factory-domain/core/errors'
import { z } from 'zod'
import { bothWords, businessDate, defineContract, id, input, instant, output, overrideField } from '@nexus/factory-domain/core/contracts'
import { NUMBER_FORMATS } from '@nexus/factory-domain/imports/cells'
import { CSV_ENCODINGS } from '@nexus/factory-domain/imports/job'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
import { ADDRESS_APPROVALS, REFUSE_REASON_LIMITS } from '@nexus/factory-domain/parties/address-approval'
import { ACCEPT_AS, DRAFT_LATER_PARTS, PROBLEM_PARTS } from '@nexus/factory-domain/sales/portal-ordering/office'
import { REORDER_NOTICES } from '@nexus/factory-domain/sales/portal-ordering/reorder'
import { ORDERING_LIMITS, PROBLEM_CODES, RANGE_FILTERS, REQUEST_STATUSES, SOURCES } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { DRAFT_FILE_PARTS, MOVABLE_DRAFT_FILE_PARTS } from '@nexus/factory-domain/sales/portal-ordering/draft-files' // B-CP-072; od-ts t.6
// B-CP-075: the lines of the customer's own kinds, their people, the parts sent later.
import { MEASURE_BY, PEOPLE_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/people'
import { PRODUCTION_SHARE_LEVELS } from '@nexus/factory-domain/production-brand/levels' // owr-s1-p4
import { CUSTOM_LINE_KINDS, CUSTOM_LINE_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/rules'
// B-CP-077: the accept's line map.
import { ACCEPT_MAP_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/office'
import { MAX_TEXT } from '@nexus/factory-domain/sales/quotes/quotes'
import { pictureIds, smallPicturesView } from '../../product/images/small-pictures-answer' // B-CQ-030
// od-s s.3 (order start): the draft's subject; Make style draft takes the Inquiry's body.
import { styleDraftBody } from '@nexus/factory-domain/sales/inquiries/contracts'
// od-s s.4 (order start; addendum R1–R3): a row's sizing and open choices; Still open (information only).
import { CHOICE_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/choices'
import { DRAFT_SIZINGS, STILL_OPEN_KINDS, STILL_OPEN_STATES } from '@nexus/factory-domain/sales/portal-ordering/still-open'
import { BULK_MAX } from '@nexus/factory-domain/sales/portal-ordering/bulk' // owb- po2.1
// owb- po1.4 (order workflow): the customer's own columns on the draft (the shared answer shapes).
import { recordOwnColumns } from '../own-columns/schemas'
import { lineLayoutView, lineShipToInput, lineShipToRead } from './grid-schemas' // s2-grid
import { OTHER_PRODUCT_KINDS } from '@nexus/factory-domain/sales/other-products/rules'
import { closeProductView, newColourInput, newProductInput, newProductsInput } from '../other-products/fields' // s2-lines-tabs (D3, D7)
import { messageCard, orderWaits, pictureSet, requestFile } from '../orders/page-contract' // s3-page (N32, N9, N14)
// s2-grid (session 2 PR 1): the lines grid's batch write, its layout and a line's own delivery address.
import { GRID_LIMITS, GRID_ROW_CODES, LAYOUT_KEY_PATTERN, LAYOUT_LIMITS, ROW_KEY_PATTERN } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { MISSING_THINGS } from '@nexus/factory-domain/sales/portal-ordering/missing'
import { LINE_KINDS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { REQUEST_PRICE_SOURCES } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price' // s2-lines-tabs (PR 4)
import { OWN_COLUMN_LIMITS } from '@nexus/factory-domain/sales/own-columns/rules'

/**
 * Portal ordering (B-W2b-190; SAL-071, SAL-072, SAL-073, SAL-074, SAL-079; design portal.customer.catalogue,
 * portal.customer.neworder, portal.customer.account › Delivery addresses) and the office's decision (home.approvals).
 * Every status, problem and difference comes with its words in Italian and English (`words`). Money is marked price:
 * the API drops it for a role without the price grain (customer Quality, Designer, Viewer; an office preview; an office
 * role without prices), and `seesPrices` tells the page to say "Prices are not part of your access" once. No cost, no
 * margin.
 */

const words = output({ it: z.string(), en: z.string() })
const day = businessDate()
const at = instant()
const version = z.number().int().min(1)
const named = output({ id: id(), code: z.string(), name: z.string() })
const numbered = output({ id: id(), number: z.string() })
/** B-TH-304 (pick A, plan §0.5): the customer's own number of an order ("Your order 12"); the portal draws it, never `number`. */
const yourNumber = output({ seq: z.number().int(), words }).nullable()
const requestParams = input({ requestId: id() })
/** A delivery address the customer added that waits, as a window shows it: its words in full, and the version they are of. */
export const addressShown = output({ id: id(), version: z.number().int(), words: z.string() })
/** The addresses a press showed: its yes is the yes to these, as they were read. */
export const addressesRead = z.array(input({ id: id(), version })).max(ORDERING_LIMITS.lines + 1)
const sizeAsk = input({ size: z.string().trim().min(1).max(ORDERING_LIMITS.size), quantity: z.number().int().min(1).max(ORDERING_LIMITS.quantity) })
const sizes = z.array(sizeAsk).min(1).max(ORDERING_LIMITS.sizesPerLine)
// B-CP-075: + the part of the checklist it holds and the person of a roster it is on ("send problems per part").
const problem = output({ code: z.enum(PROBLEM_CODES), part: z.enum(PROBLEM_PARTS) /* od-fx3: the part a problem is on (NEED, PEOPLE, DATE) */, lineId: id().nullable(), size: z.string().nullable(), personId: id().nullable(), words })
const notice = output({ code: z.enum(REORDER_NOTICES), words })
const sizeRow = output({ size: z.string(), quantity: z.number().int() })
// ---- B-CP-076 (customer page plan 11 §1.3 D3): "Your price" — the customer's own net unit price of a draft line, the price grain (a
// Designer, a Viewer, an office person without prices: dropped from the answer, refused in a body); null clears it; frozen at Send.
// cp-fx6: the mark is written at each field (money.price(…)), never inside a helper: check-money-grains reads it at the field.
const OWN_PRICE_WORDS = saidAlways('A price of at least 0, with at most 6 decimals.', 'Un prezzo da 0 in su, con al massimo 6 decimali.')
const ownPriceText = () => z.string().regex(/^\d{1,12}(\.\d{1,6})?$/, OWN_PRICE_WORDS).nullable()
// ---- end B-CP-076

// ---- B-CP-072 (customer page plan C5): a draft's files, as the customer reads them -------------------------------------------
// od-s s.2: on the office's draft page a measurement sheet the reader may not open (no sales.measurements.view) is `locked`, nameless.
// s3-files (N11, N31; contract § 4, the request twin): + who sent it (`from`: the customer's own file, by its person's name, or the factory's)
// and what the reader may change on it (`canChange`; the portal: its own files only) — on the request read (absent elsewhere).
// N32: the shape lives with the order pages' shared ones (the message card's files are these too).
const draftFile = requestFile
// s3-files (N11; contract § 9): one REMOVED file of the Draft / Sent order, as the order's own ?removed=true read says it (name, sizeBytes,
// when and by whom — the portal: its own person by name or "The factory"), and whether the reader may put it back.
const removedFileSide = output({ side: z.enum(['CUSTOMER', 'FACTORY']), name: z.string() })
const removedDraftFile = output({
  id: id(),
  lineId: id().nullable(),
  name: z.string(),
  kind: z.string(),
  category: z.string().nullable(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  status: z.enum(['REMOVED']),
  removedAt: at,
  removedBy: removedFileSide,
  canPutBack: z.boolean(),
  from: removedFileSide,
})
const draftFiles = output({ logos: z.array(draftFile), references: z.array(draftFile), sheets: z.array(draftFile) })
// ---- end B-CP-072

// ---- od-s s.4 (addendum R3, the products table): a row's sizing (null: not decided yet) and its open choices (names only; the pick
// null: "Not decided yet"; none: null, never []). Still open: what is not decided yet — information, it never holds Send.
const sizing = z.enum(DRAFT_SIZINGS)
const choiceView = output({ topic: z.string(), options: z.array(z.string()), picked: z.string().nullable() })
const choiceInput = input({
  topic: z.string().trim().min(1).max(CHOICE_LIMITS.topic),
  options: z.array(z.string().trim().min(1).max(CHOICE_LIMITS.option)).min(CHOICE_LIMITS.optionsMin).max(CHOICE_LIMITS.optionsMax),
  picked: z.string().trim().min(1).max(CHOICE_LIMITS.option).nullable(),
})
const choicesInput = z.array(choiceInput).max(CHOICE_LIMITS.perLine).nullish()
const stillOpen = output({
  // od-fx7 (walk W-04): `state` is the customer's view (words, a total, people decide it); `confirmReady` says whether what the
  // ORDER needs (`confirmNeeds`: a style, a colour of ours, pieces by size; an address) is there — the Confirm card asks the rest.
  items: z.array(output({ kind: z.enum(STILL_OPEN_KINDS), lineId: id().nullable(), seq: z.number().int().nullable(), topic: z.string().nullable(), state: z.enum(STILL_OPEN_STATES), confirmNeeds: z.boolean(), confirmReady: z.boolean() })),
  /** Items not DECIDED. */
  openCount: z.number().int(),
  /** An item the order needs is open: the office's Confirm window asks it (never a hold on Send). */
  confirmHeld: z.boolean(),
})
// ---- end od-s s.4

// ---- od-s s.2 (order start, W2): who saved (or started) a draft, from the reader's side — YOU, COLLEAGUE (a person of the customer),
// FACTORY (an office person: the portal never gets a name for it, the office always does).
const savedBy = output({ who: z.enum(['YOU', 'COLLEAGUE', 'FACTORY']), name: z.string().nullable() })
// ---- end od-s s.2

// ---- B-CP-075 (customer page plan C5; 12 §2 parts 1 and 4): the described and made-to-measure lines and their people ------------
/**
 * s2-lines-tabs (PR 4): the line's LEATHER in the draft's read — its name, and the option value's id the customer's agreed prices name it by
 * (`ref.materialValueId`: "Ask for a price", pricing/contract.ts), one of the draft's `materials`. The office's request page says the name alone.
 */
const requestLeather = output({ name: z.string(), valueId: id().optional() })
/** A person of a by-person line: a measurement sheet the customer reads by name; the office without sales.measurements.view: locked, nameless. */
const person = output({
  id: id(),
  seq: z.number().int(),
  version,
  /** Empty: nobody named the person yet (a number typed on a made-to-measure row); its words are its place (personPlaceWords). */
  name: z.string(),
  number: z.string().nullable(),
  measureBy: z.enum(MEASURE_BY),
  size: z.string().nullable(),
  sheet: output({ id: id(), originalName: z.string().nullable(), locked: z.boolean() }).nullable(),
  note: z.string().nullable(),
})
// ---- s2-grid (session 2 PR 1): a line's own delivery address and the grid's layout, as read (./grid-schemas.ts) ----------------
/** The grid's own fields of a line: its row key (null: a line not made by the grid), its own delivery address and address-book entry. */
const gridLineFields = {
  key: z.string().nullable().optional(),
  shipTo: lineShipToRead.nullable().optional(), // N22: or the marker that it is hidden from this reader
  shipToAddressId: id().nullable().optional(),
}
// ---- end s2-grid

const customLine = output({
  ...gridLineFields, // s2-grid
  id: id(),
  seq: z.number().int(),
  version,
  kind: z.enum(CUSTOM_LINE_KINDS),
  description: z.string().nullable(),
  colourText: z.string().nullable(),
  /** A described line's own private-label style, or the style a made-to-measure line is made from (null: none named). */
  style: named.nullable(),
  colourway: named.nullable(),
  /** The garment type (a measurement template's code) and its name: MADE_TO_MEASURE, or (owb- po1.3) a DESCRIBED "A new design: <kind>". */
  garmentType: output({ code: z.string(), words }).nullable(),
  /** DESCRIBED: the pieces in all (the split by size may follow after Send). */
  quantity: z.number().int().nullable(),
  sizes: z.array(sizeRow),
  byPerson: z.boolean(),
  pieces: z.number().int(),
  people: z.array(person),
  /** By person, no one typed, a measurement sheet on the line: "People: in the attached sheet". */
  peopleInSheet: z.boolean(),
  /** This reader may not read who they are: `people` counts them only (no name, number, size or note). */
  peopleHidden: z.boolean(),
  note: z.string().nullable(),
  problems: z.array(problem),
  /** B-CP-076: "Your price" (the customer's own net unit price; price grain). */
  brandUnitPrice: money.price(z.string().nullable()),
  /** od-s s.4: standard sizes or custom size (made to measure); null: not decided yet. */
  sizing: sizing.nullable(),
  /** od-s s.4: the row's open choices (null: none). */
  choices: z.array(choiceView).nullable(),
  /** owb- po1.3 (settle 4): the line's material in words — its "Material" choice's pick, else the colourway it names; null: none. */
  material: z.string().nullable(),
  /**
   * owr-b-83 (F16): the line's LEATHER, read as Confirm reads it — its written leather, else its material choice resolved for its own style
   * (a value of that style's MATERIAL group); by name only; null: not decided yet. Optional for an older reader.
   */
  leather: requestLeather.nullable().optional(),
  /**
   * owr-s2-9b (S4's yes to walk 106 a): a line that names a product and its colour — today's price from the ONE price function (the
   * agreed price of its product + leather before the list), as a catalogue line's `priceNow`; null: a garment type with no product
   * ("no agreed price yet"), or no price known. The price grain only.
   */
  priceNow: money.price(z.string().nullable()).optional(),
  /** s2-lines-tabs: where `priceNow` comes from — HAND (our price typed on the line), AGREED, OFFER (not agreed yet), LIST; null: no price. The price grain only. */
  priceSource: money.price(z.enum(REQUEST_PRICE_SOURCES).nullable()).optional(),
  /** The office only: the name of the price list a LIST price stands in; null: another source. */
  priceList: money.price(z.string().nullable()).optional(),
  /** owb-po-lms2: the line's small picture (the portal order record's shape and rule, lms1): only the small preview's address (60 seconds; null until it exists); null: none. */
  picture: output({ small: output({ url: z.string(), expiresAt: at }).nullable() }).nullable().optional(),
  /** owr-s2-1 P11 c (D3 a): the line's FRONT and BACK pictures in its colour (the portal order record's `pictures`, by the same walls as `picture`: both doors read the same); null: none marked. */
  pictures: output({ front: output({ small: output({ url: z.string(), expiresAt: at }).nullable() }).nullable(), back: output({ small: output({ url: z.string(), expiresAt: at }).nullable() }).nullable() }).nullable().optional(),
})
// ---- end B-CP-075

// ---- the catalogue -----------------------------------------------------------------------------------------------------

const card = output({
  id: id(),
  code: z.string(),
  name: z.string(),
  nameI18n: output({ it: z.string().optional(), en: z.string().optional() }).nullable(),
  productType: z.string(),
  season: z.string().nullable(),
  /** The customer's own label (else the open range). */
  ownLabel: z.boolean(),
  /** owb-pd-lm18s: + `hex`, the colour library's hex of the colour (null: none; the card's edge is the first colour's). */
  colours: z.array(output({ id: id(), code: z.string(), name: z.string(), hex: z.string().nullable() })),
  sizes: z.array(z.string()),
  /** The leathers it is offered in, by name, in the factory's order: one or none asks nothing of who orders it. */
  leathers: z.array(z.string()),
  /** "48–56". */
  range: z.string(),
  /** Null: nobody of ours said yet if it protects its rider. */
  ppe: output({ category: z.string(), standard: z.string().nullable(), class: z.string().nullable(), words }).nullable(),
  /** owr-s4-1: the customer's own agreed prices of the product, lowest and highest (agreed prices are per leather); null: none. */
  agreed: money.price(output({ low: z.string(), high: z.string() }).nullable()),
  /**
   * owb-pd-lm18s: the style's main picture, else its first offered colourway's (./catalogue-pictures: the customer's own designs and
   * the range's pictures only, past the content wall); `small`: its ~320 px preview exists (GET /portal/catalogue/pictures serves
   * it). null: none.
   */
  picture: output({ fileId: id(), small: z.boolean() }).nullable(),
  /**
   * Its last order of the customer and that order's lines of it (./last-order.ts): "Order again" copies them. null: never ordered, or the
   * reader does not read orders.
   */
  last: output({ orderId: id(), lineIds: z.array(id()), yourNumber, day, pieces: z.number().int() }).nullable(),
  /** What an own design that is not offered yet waits for; absent: nothing. */
  waitsFor: z.enum(['DESIGN', 'PRICE']).optional(),
  /** owb-pd-lm18s: the customer's OWN orders with this style ("Order it again…"); a cancelled one left out. */
  orders: z.number().int(),
  /**
   * owr-s4-f8 (PRODUCTS row 3 / PORTAL L32; prototype prod.js:43, :64, :147-151): the customer's OWN design the factory has not made
   * orderable yet (a draft, or not yet priced) — "The factory works on it", no Order button. Absent / false: an offered product.
   */
  worksOnIt: z.boolean().optional(),
})
const facet = z.array(output({ value: z.string(), count: z.number().int() }))

export const catalogueContract = defineContract({
  querystring: input({
    /** A style's code or name. */
    q: z.string().trim().max(80).optional(),
    category: z.string().trim().max(40).optional(),
    season: z.string().trim().max(40).optional(),
    ppe: z.string().trim().max(20).optional(),
    range: z.enum(RANGE_FILTERS).default('ALL'),
  }),
  response: {
    200: output({
      styles: z.array(card),
      count: z.number().int(),
      total: notMoney(z.number().int()),
      facets: output({ categories: facet, seasons: facet, ppe: facet, ownLabel: z.number().int(), openRange: z.number().int() }),
      currency: z.string(),
      asOf: at,
      seesPrices: notMoney(z.boolean()),
    }),
  },
})

export const catalogueStyleContract = defineContract({
  params: input({ styleId: id() }),
  response: {
    200: output({
      style: card.extend({
        description: z.string().nullable(),
        baseSize: z.string().nullable(),
        /** The released revision it is made to now. */
        revision: z.number().int().nullable(),
        colourways: z.array(output({ id: id(), code: z.string(), name: z.string(), sizes: z.array(output({ size: z.string(), offered: z.boolean() })), price: money.price(z.string().nullable()) })),
        /**
         * owb-pd-lm18s: the Design sheet's pictures that can be shown, main first (at most 12): the side its caption says (front /
         * back; null: none), the stripped copy's and the small preview's addresses (60 seconds).
         */
        pictures: z.array(output({ fileId: id(), side: z.enum(['FRONT', 'BACK']).nullable(), url: z.string(), smallUrl: z.string(), expiresAt: at })),
      }),
      currency: z.string(),
      asOf: at,
      seesPrices: notMoney(z.boolean()),
    }),
  },
})

/** owb-pd-lm18s: GET /portal/catalogue/pictures?styleIds=a,b — 1 to 60 style ids, comma-separated, each once. */
const catalogueStyleIds = z
  .string()
  .max(60 * 37)
  .transform((value, context) => {
    const ids = value.split(',').map((entry) => entry.trim()).filter((entry) => entry !== '')
    if (ids.length === 0 || ids.length > 60) context.addIssue({ code: 'custom', ...inWords('Ask for 1 to 60 styles at once.', 'Si chiedono da 1 a 60 modelli alla volta.') })
    if (new Set(ids).size !== ids.length) context.addIssue({ code: 'custom', ...inWords('Each style once.', 'Ogni modello una volta sola.') })
    if (ids.some((entry) => !id().safeParse(entry).success)) context.addIssue({ code: 'custom', ...inWords('Expected style ids, comma-separated.', 'Servono i modelli, separati da una virgola.') })
    return ids
  })

export const cataloguePicturesContract = defineContract({
  querystring: input({ styleIds: catalogueStyleIds }),
  response: {
    200: output({
      /** Each asked style in the customer's catalogue with a picture that can be shown, in the asked order (another: absent). */
      pictures: z.array(output({ styleId: id(), fileId: id(), url: z.string(), smallUrl: z.string(), expiresAt: at })),
      asOf: at,
    }),
  },
})

// ---- order requests (the customer's) -----------------------------------------------------------------------------------

const line = output({
  ...gridLineFields, // s2-grid
  id: id(),
  seq: z.number().int(),
  version,
  kind: z.literal('CATALOGUE'), // B-CP-075: the other kinds are the request's customLines
  style: named,
  colourway: named,
  sizes: z.array(output({ size: z.string(), quantity: z.number().int(), offered: z.boolean() })),
  /** The sizes the colourway offers today, in range order (the grid's columns). */
  offered: z.array(z.string()),
  /** The style's colours the customer may choose (for a discontinued one). */
  colours: z.array(output({ id: id(), code: z.string(), name: z.string() })),
  pieces: z.number().int(),
  /** The price the customer was shown when the line was added (or last accepted). */
  unitPriceShown: money.price(z.string().nullable()),
  /** The customer's price today. */
  priceNow: money.price(z.string().nullable()),
  /** s2-lines-tabs: where `priceNow` comes from, as a custom line's (HAND · AGREED · OFFER · LIST; null: no price). The price grain only. */
  priceSource: money.price(z.enum(REQUEST_PRICE_SOURCES).nullable()).optional(),
  /** The office only: the name of the price list a LIST price stands in; null: another source. */
  priceList: money.price(z.string().nullable()).optional(),
  amount: money.price(z.string().nullable()),
  note: z.string().nullable(),
  /** A reorder line: the order line it came from. */
  source: output({ orderLineId: id(), orderId: id(), orderNumber: z.string(), yourNumber, customerRef: z.string().nullable(), orderDate: day }).nullable(),
  notices: z.array(notice),
  problems: z.array(problem),
  /** B-CP-076: "Your price" (the customer's own net unit price; price grain). */
  brandUnitPrice: money.price(z.string().nullable()),
  /** od-s s.4: STANDARD for a size run of the catalogue (null: not decided yet). */
  sizing: sizing.nullable(),
  /** od-s s.4: the row's open choices (null: none). */
  choices: z.array(choiceView).nullable(),
  /** owb- po1.3 (settle 4): the line's material in words — its "Material" choice's pick, else the colourway's name; null: none. */
  material: z.string().nullable(),
  /** owr-b-83 (F16): the line's LEATHER (as Confirm reads it), by name only; null: not decided yet. Optional for an older reader. */
  leather: requestLeather.nullable().optional(),
  /** owb-po-lms2: the line's small picture (the portal order record's shape and rule, lms1): only the small preview's address (60 seconds; null until it exists); null: none. */
  picture: output({ small: output({ url: z.string(), expiresAt: at }).nullable() }).nullable().optional(),
  /** owr-s2-1 P11 c (D3 a): the line's FRONT and BACK pictures in its colour (the portal order record's `pictures`, by the same walls as `picture`: both doors read the same); null: none marked. */
  pictures: output({ front: output({ small: output({ url: z.string(), expiresAt: at }).nullable() }).nullable(), back: output({ small: output({ url: z.string(), expiresAt: at }).nullable() }).nullable() }).nullable().optional(),
})

/** owb- po1.3: a line taken out of a draft ("Put it back"): its place, what it was (style, words or garment type), when it went. */
const removedLine = output({ id: id(), seq: z.number().int(), words: z.string(), removedAt: at })

const requestBody = output({
  id: id(),
  /**
   * owr-s2-9c (the portal series wall): the office's RQ- number — the OFFICE door only. The portal reads null always (D7: a draft has no
   * number, "Your order" until Confirm; the order it became names the customer's own number words in `salesOrder.number`). It was the
   * RQ- series until owr-s2-9c. owr-s2-22: a sent request's own number is `yourNumber` ("Your order 7"), never this.
   */
  number: z.string().nullable(),
  /**
   * owr-s2-22 (design core.js:352 `portalNo`): the customer's own number of a SENT (or decided) request — "Your order 7", the next of the
   * customer's ONE series with its orders, given by the database at its first Send and never changed; the order made from it says the
   * SAME number (once it is an order: the order's own). Null on a DRAFT (D7, even one taken back that keeps its number) and on a request
   * sent before the number existed and never numbered. Both doors read it (the office keeps its RQ- in `number`); never another
   * customer's.
   */
  yourNumber: yourNumber.optional(),
  status: z.enum(REQUEST_STATUSES),
  words,
  source: z.enum(SOURCES),
  /** od-s s.3 (addendum R2): the draft's subject, as a mail's — its title (null: none; the page says line 1's words or "Draft order"). */
  subject: z.string().nullable(),
  /** s2-grid: the lines grid's layout of this draft (null: the grid's own); the next draft starts with the last one. */
  lineLayout: lineLayoutView.nullable().optional(),
  customerRef: z.string().nullable(),
  shipToAddressId: id().nullable(),
  requestedDate: day.nullable(),
  note: z.string().nullable(),
  currency: z.string(),
  createdAt: at,
  updatedAt: at,
  sentAt: at.nullable(),
  decidedAt: at.nullable(),
  refuseReason: z.string().nullable(),
  withdrawnAt: at.nullable(),
  salesOrder: numbered.nullable(),
  quote: numbered.nullable(),
  /** The portal's: the factory answered the sent order with an offer. How it stands and until when; an unsent one says only that it is made. */
  offer: output({ id: id(), state: z.enum(['PREPARED', 'SENT', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'TAKEN_BACK']), number: z.string().nullable(), validUntil: day.nullable(), /** While it waits: who of theirs has the link to answer it. */ sentTo: z.string().nullable() }).nullable().optional(),
  version,
  lines: z.array(line),
  summary: output({ lines: z.number().int(), pieces: z.number().int(), net: money.price(z.string().nullable()) }),
  /** What holds the send (a draft's; none once sent). */
  problems: z.array(problem),
  /** "2 problems to fix" (null: nothing holds it). */
  held: words.nullable(),
  /** Lines whose price changed since it was shown ("Prices changed since you started — Review"). */
  pricesChanged: notMoney(z.number().int()),
  /** "This is a request. We confirm price, quantities and date with you …" (B-TH-041: never by when). */
  notice: words,
  /**
   * B-CP-070 (D11): what the reader may do now beside filling the draft — send it and withdraw it once sent (who may order: the
   * Buyer, the Admin), discard the draft (who may order, or the colleague who started it). False: held, with the page's words.
   */
  // owb- po1.2: + take it back (a SENT request the factory has not answered or started work on; who may order; the portal only).
  may: output({ send: z.boolean(), withdraw: z.boolean(), discard: z.boolean(), takeBack: z.boolean() }),
  /** B-CP-072: its logos, references and measurement sheets (the draft's own and its lines'). */
  files: draftFiles,
  /** s3-files (N11): its removed files, the last removed first (never a measurement sheet); [] when none. */
  removedFiles: z.array(removedDraftFile),
  /** B-CP-072 (D14): files go up here now; else why not, in words (live, until the virus scanner runs: send them by e-mail). */
  uploads: output({ open: z.boolean(), words: z.string().nullable() }),
  /**
   * owb- po1.3: a DRAFT's lines taken out, the last first (they count nowhere until put back). s2-sent-lines: the office's read of a SENT
   * request lists those taken out since it was sent (it may put them back); the customer's read of a sent one: [].
   */
  removedLines: z.array(removedLine),
  /**
   * owr-s2-9 (web C's ask, walk 106: a "New: <kind>" line's Material select): the leathers the customer may pick — the ACTIVE values of
   * the ACTIVE MATERIAL option groups of the products it may order (its own label and our collection), by name in the reader's language,
   * each once, A → Z. Names only: never a price or a material cost.
   */
  materials: z.array(output({ id: id(), name: z.string() })).optional(),
  /**
   * owr-s2-2 P4 ("Remake of order 13"): the customer's own past order this draft remakes — the order its copied lines come from
   * (sourceOrderLineId; the sheet's and the order page's ONE rule, portal-orders/remakes.ts), by the customer's own number; null: none.
   * The office door reads it too (the office names the order by its id; the number words are the customer's). owr-buildc-f5f6s (row 13):
   * + `number`, the past order's OFFICE number — the office's read only, for a reader with orders.view over that order; never the portal's.
   */
  remakeOf: output({ id: id(), yourNumber: output({ seq: z.number().int(), words }), number: z.string().optional() }).nullable().optional(),
  /** owr-s1-p2 (FINISH PORTAL H9): the customer's Factory designer helps with the graphics (follows it); a yes / no, never a name. */
  designerHelps: z.boolean().optional(),
  /** The customer asked for help with the graphics and the office has not given it to a designer yet. */
  designerAsked: z.boolean().optional(),
  /**
   * owr-s1-r5-4 (no-stops row 5): the design that waits for the customer on this Draft / Sent order — its oldest open artwork, for the design
   * window (as the order read's `designApproval`); the portal's read, for a person who reads approvals; null: none (or not theirs to read).
   */
  designApproval: output({ requestId: id() }).nullable().optional(),
  /** owr-s1-p4 (S2's handover; owr-portal-fb): the customer's production share level, as its order read says it (default STATUS). */
  productionLevel: z.enum(PRODUCTION_SHARE_LEVELS).optional(),
  /** owb- po1.4: the customer's own columns ON this draft (in order) and their values on its live lines (lineId → columnId → value). */
  ownColumns: recordOwnColumns,
  /** owb- po1.5: the order's chosen picture (fileId null: none — the first line's design), when, and the file's type when the reader opens it. */
  picture: output({ fileId: id().nullable(), setAt: at.nullable(), contentType: z.string().nullable() }),
  // ---- s3-page (owner round 2026-12-17, Session 3 PR 2): who chose it (N9) · what the customer wrote (N32) · what waits, for whom (N14).
  ...pictureSet,
  message: messageCard,
  waits: orderWaits,
  // ---- end s3-page
  // ---- B-CP-075: the lines in the customer's own words (described, made to measure; with `lines`, one draft by seq), the parts it
  // sends later, who of the customer saved it last (a display name, never an id or an e-mail), and made to measure for it.
  customLines: z.array(customLine),
  laterParts: z.array(z.enum(DRAFT_LATER_PARTS)),
  lastEditedBy: z.string().nullable(),
  lastEditedAt: at.nullable(),
  /** A draft's: whether it may hold made-to-measure lines, and the garment types it may choose (null once it is sent). */
  madeToMeasure: output({ open: z.boolean(), words: words.nullable(), garmentTypes: z.array(output({ code: z.string(), words })) }).nullable(),
  // ---- end B-CP-075
  /** od-s s.2 (W2): who saved it last, from the reader's side ("Saved 10:52 by the factory" in the portal). */
  savedBy,
  /** The office alone: why this customer does not find a product of our range that stands on a line, and who can put it right. */
  missing: z.array(output({ style: output({ id: id(), code: z.string(), name: z.string() }), lineIds: z.array(id()), what: z.enum(MISSING_THINGS), may: z.boolean(), who: z.string().nullable() })).optional(),
  /** od-s s.3 (L5): the portal's read only — the factory made a style draft for it ("The factory is working on the design."); never an id. */
  designStarted: z.boolean().optional(),
  /** od-s s.4: what is not decided yet, per row and for the draft (information only; no price item, ever). */
  stillOpen,
})

const address = output({
  id: id(),
  name: z.string().nullable(),
  line1: z.string(),
  line2: z.string().nullable(),
  postalCode: z.string(),
  city: z.string(),
  province: z.string().nullable(),
  country: z.string(),
  contactName: z.string().nullable(),
  phone: z.string().nullable(),
  deliveryNotes: z.string().nullable(),
  isDefault: z.boolean(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  /** B-W2b-F13b: our check of an address the customer added (null: one of the factory's own); refused with its reason. */
  approval: output({ status: z.enum(ADDRESS_APPROVALS), words, refuseReason: z.string().nullable() }).nullable(),
  version,
})

/** N22 (session 6): true — the reader is a designer who does not see the delivery addresses: none is listed (absent: they see them). */
const addressesHidden = z.boolean().optional()
const record = output({ request: requestBody, addresses: z.array(address), addressesHidden, seesPrices: notMoney(z.boolean()) })

const header = {
  /** od-s s.3 (addendum R2): the subject, as a mail's (1 to 200; null or '' clears it). Nothing is required to start. */
  subject: z.string().trim().max(200).nullish(),
  customerRef: z.string().trim().max(ORDERING_LIMITS.customerRef).nullish(),
  shipToAddressId: id().nullish(),
  requestedDate: day.nullish(),
  note: z.string().trim().max(ORDERING_LIMITS.note).nullish(),
  /** B-CP-075: the parts the customer sends later (each once; [] clears them) — a DRAFT's. */
  laterParts: z.array(z.enum(DRAFT_LATER_PARTS)).max(DRAFT_LATER_PARTS.length).optional(),
}

const newLine = input({ styleId: id(), colourwayId: id(), sizes, note: z.string().trim().max(ORDERING_LIMITS.lineNote).nullish(), brandUnitPrice: money.price(ownPriceText()) /* B-CP-076 */ })

export const listRequestsContract = defineContract({
  querystring: input({ status: z.enum([...REQUEST_STATUSES, 'ALL']).default('ALL') }),
  response: {
    200: output({
      requests: z.array(
        output({
          id: id(),
          /** owr-s2-9c (the portal series wall): the office's RQ- number in the office door; the portal reads null (D7; see `requestBody`). */
          number: z.string().nullable(),
          /** owr-s2-22: the customer's own "Your order 7" of a sent or decided request; null on a draft (see `requestBody`). */
          yourNumber: yourNumber.optional(),
          status: z.enum(REQUEST_STATUSES),
          words,
          source: z.enum(SOURCES),
          subject: z.string().nullable(), // od-s s.3
          customerRef: z.string().nullable(),
          requestedDate: day.nullable(),
          lines: z.number().int(),
          pieces: z.number().int(),
          net: money.price(z.string().nullable()),
          currency: z.string(),
          createdAt: at,
          updatedAt: at,
          sentAt: at.nullable(),
          decidedAt: at.nullable(),
          salesOrder: numbered.nullable(),
          quote: numbered.nullable(),
          version,
          /**
           * od-s s.2: a draft's "Continue a draft" facts (null once sent) — its title (line 1's own words, else its style), who started
           * it and who saved it last (the reader's side: an office person is "the factory", never named), when.
           */
          draft: output({ title: z.string().nullable(), startedBy: savedBy, savedBy, savedAt: at, /* od-s s.4 */ openCount: z.number().int(), confirmHeld: z.boolean() }).nullable(),
        }),
      ),
      seesPrices: notMoney(z.boolean()),
    }),
  },
})

export const createRequestContract = defineContract({ body: input({ source: z.enum(SOURCES).optional(), ...header }), response: { 201: record } })
export const getRequestContract = defineContract({ params: requestParams, response: { 200: record } })
export const changeRequestContract = defineContract({ params: requestParams, body: input({ version, ...header }), response: { 200: record } })
export const addLinesContract = defineContract({ params: requestParams, body: input({ version, lines: z.array(newLine).min(1).max(ORDERING_LIMITS.lines) }), response: { 200: record } })
export const changeLineContract = defineContract({
  params: input({ requestId: id(), lineId: id() }),
  // od-s s.4: + sizing (custom size makes the row made to measure: its size run goes) and the row's open choices.
  // owr-s2-2 P13 (the sheet types a draft's cells): + styleId — another product of the customer's catalogue on the SAME line; it needs
  // its colour in the same call (colourwayId of the new product); the sizes are checked against the new product; its price is taken
  // again (the ONE price function) and the line is no longer a copy of a past order line. The version check is the draft's.
  body: input({ version, styleId: id().optional(), colourwayId: id().optional(), sizes: sizes.optional(), note: z.string().trim().max(ORDERING_LIMITS.lineNote).nullish(), brandUnitPrice: money.price(ownPriceText()) /* B-CP-076 */, sizing: sizing.nullish(), choices: choicesInput }),
  response: { 200: record },
})
export const removeLineContract = defineContract({ params: input({ requestId: id(), lineId: id() }), querystring: input({ version: z.coerce.number().int().min(1) }), response: { 200: record } })
// owb- po1.3 (order workflow, the ONE lines table): a line copied whole; a line taken out put back (DELETE …/lines/:lineId is the soft take out).
export const copyLineContract = defineContract({ params: input({ requestId: id(), lineId: id() }), body: input({ version }), response: { 200: record } })
export const putBackLineContract = defineContract({ params: input({ requestId: id(), lineId: id() }), body: input({ version }), response: { 200: record } })
export const pricesContract = defineContract({ params: requestParams, body: input({ version }), response: { 200: record } })
// owb- po2.1: `withdrawn` true — the draft was taken back once (it keeps its number): withdrawn, not discarded.
export const discardContract = defineContract({ params: requestParams, querystring: input({ version: z.coerce.number().int().min(1) }), response: { 200: output({ discarded: z.literal(true), withdrawn: z.boolean() }) } })
/**
 * owr-s2-ov1a (BLOCKS A4): the office's "Delete the draft" with its override — a draft the customer started is a warning
 * (`override/CUSTOMER_DRAFT`, 409) the office passes with a reason (the DELETE above takes no body).
 */
export const officeDiscardContract = defineContract({ params: requestParams, body: input({ version, override: overrideField().optional() }), response: { 200: output({ discarded: z.literal(true), withdrawn: z.boolean() }) } })
export const sendContract = defineContract({
  params: requestParams,
  body: input({ version }),
  // B-TH-041 (Owner decision 3): confirmBy is always null (no answer-time promise); kept until the portal's words drop it (B-TH-220).
  // owr-s2-9c (the portal series wall): `number` is '' (the portal reads no RQ- series: "Your order" until Confirm, D7) and `words`
  // name the customer's own PO only ("Order request sent — your PO PO-1. We confirm price, quantities and date with you."). A string
  // still, so an older reader parses it.
  response: { 200: record.extend({ sent: output({ number: z.string(), confirmBy: z.null(), words }) }) },
})
export const withdrawContract = defineContract({ params: requestParams, body: input({ version }), response: { 200: record } })
// owb- po2.1 (order workflow): many drafts at once — each item the single DELETE (discarded, or withdrawn when taken back) or Send; an
// answer per item in the order asked (refused: its words in English and Italian).
const bulkBody = input({ items: z.array(input({ id: id(), version })).min(1).max(BULK_MAX) })
const bulkAnswer = output({ results: z.array(output({ id: id(), ok: z.boolean(), words: words.nullable() })) })
export const bulkDeleteContract = defineContract({ body: bulkBody, response: { 200: bulkAnswer } })
export const bulkSendContract = defineContract({ body: bulkBody, response: { 200: bulkAnswer } })
// A draft deleted in the portal, with some seconds to bring it back (./discard-held.ts).
export const holdDiscardContract = defineContract({ body: bulkBody, response: { 200: bulkAnswer } })
export const bringBackContract = defineContract({ body: input({ ids: z.array(id()).min(1).max(BULK_MAX) }), response: { 200: bulkAnswer } })
// "Change it and send again" (./again.ts): the new draft, and how many files stay with the first order.
export const againContract = defineContract({ params: requestParams, response: { 201: record.extend({ filesLeft: z.number().int().min(0) }) } })
// Who fills a draft and may not send it asks the colleagues who may (./ask-to-send.ts): who reads it now; `again`: they were asked a moment ago.
export const askToSendContract = defineContract({ params: requestParams, response: { 200: output({ names: z.array(z.string()), again: z.boolean() }) } })
// owb- po1.2 (order workflow, "Take it back"): a SENT request back to its DRAFT, its number kept (409 in words when answered or started).
export const takeBackContract = defineContract({ params: requestParams, body: input({ version }), response: { 200: record } })

// ---- B-CP-075: described and made-to-measure lines (a line out: DELETE …/lines/:lineId), and the people of a by-person line -----
const customLineFields = {
  description: z.string().trim().max(CUSTOM_LINE_LIMITS.description).nullish(),
  colourText: z.string().trim().max(CUSTOM_LINE_LIMITS.colourText).nullish(),
  styleId: id().nullish(),
  colourwayId: id().nullish(),
  garmentType: z.string().trim().max(CUSTOM_LINE_LIMITS.garmentType).nullish(),
  quantity: z.number().int().min(1).max(CUSTOM_LINE_LIMITS.total).nullish(),
  byPerson: z.boolean().optional(),
  /** A described line's split by size ([] clears it). */
  sizes: z.array(sizeAsk).max(ORDERING_LIMITS.sizesPerLine).optional(),
  note: z.string().trim().max(ORDERING_LIMITS.lineNote).nullish(),
  /** B-CP-076: "Your price" (price grain; null clears it). */
  brandUnitPrice: money.price(ownPriceText()),
  /** od-s s.4: the Sizing cell — STANDARD, MADE_TO_MEASURE (the row becomes made to measure), null: not decided yet. */
  sizing: sizing.nullish(),
  /** od-s s.4: the row's open choices (null or [] clears them). */
  choices: choicesInput,
}
const personFields = {
  name: z.string().trim().min(1).max(PEOPLE_LIMITS.name),
  number: z.string().trim().max(PEOPLE_LIMITS.number).nullish(),
  measureBy: z.enum(MEASURE_BY),
  size: z.string().trim().max(PEOPLE_LIMITS.size).nullish(),
  /** SHEET: a measurement sheet of this draft (its own or one of its lines'). */
  measurementFileId: id().nullish(),
  note: z.string().trim().max(PEOPLE_LIMITS.note).nullish(),
}
const lineParams = input({ requestId: id(), lineId: id() })
const personParams = input({ requestId: id(), lineId: id(), personId: id() })
// od-s s.4 (addendum R3): every cell optional — the kind too (it follows the Sizing cell; a body may still name it).
export const addCustomLineContract = defineContract({ params: requestParams, body: input({ version, line: input({ kind: z.enum(CUSTOM_LINE_KINDS).optional(), ...customLineFields }) }), response: { 200: record } })
export const changeCustomLineContract = defineContract({ params: lineParams, body: input({ version, ...customLineFields }), response: { 200: record } })
export const addPeopleContract = defineContract({ params: lineParams, body: input({ version, people: z.array(input(personFields)).min(1).max(PEOPLE_LIMITS.perLine) }), response: { 200: record } })
export const changePersonContract = defineContract({
  params: personParams,
  body: input({ version, name: personFields.name.optional(), number: personFields.number, measureBy: personFields.measureBy.optional(), size: personFields.size, measurementFileId: personFields.measurementFileId, note: personFields.note }),
  response: { 200: record },
})
export const removePersonContract = defineContract({ params: personParams, querystring: input({ version: z.coerce.number().int().min(1) }), response: { 200: record } })
// ---- end B-CP-075

// ---- s2-grid (session 2 PR 1, the Owner's plan 2026-12-17 N3/N4/N8): many rows in one write ---------------------------------------
const layoutKey = z.string().regex(LAYOUT_KEY_PATTERN, 'A column key: a built-in column, or own:<column id>.')
/** The lines grid's layout (null clears it): hidden columns, their order, labels of built-in and own columns — one label map. */
export const lineLayoutInput = input({
  hidden: z.array(layoutKey).max(LAYOUT_LIMITS.keys).optional(),
  order: z.array(layoutKey).max(LAYOUT_LIMITS.keys).optional(),
  labels: z.record(layoutKey, z.string().trim().min(1).max(LAYOUT_LIMITS.label)).optional(),
})
/**
 * One grid row: one product in ONE size (the Owner, O3). Every cell optional: absent keeps the line's, null clears it. A row with no
 * `lineId` is new — or, when a line of this draft already has its `key`, that line (the same key twice is ONE line).
 */
export const gridRowInput = input({
  /** The grid's own key of the row (letters, digits, - and _; 1 to 64). */
  key: z.string().regex(ROW_KEY_PATTERN, 'A row key is 1 to 64 letters, digits, - or _.'),
  /** The line this row changes (absent: a new row, or the line of its key). */
  lineId: id().optional(),
  /** An old line with several sizes: the size this row stands for (its other sizes stay). */
  lineSize: z.string().trim().min(1).max(ORDERING_LIMITS.size).optional(),
  /** The kind (absent: it follows what the row holds — catalogue, described, made to measure). */
  kind: z.enum(LINE_KINDS).optional(),
  styleId: id().nullish(),
  colourwayId: id().nullish(),
  /** The product in the customer's words ("Other": "cardboard tags 5 × 9 cm"). */
  description: z.string().trim().max(CUSTOM_LINE_LIMITS.description).nullish(),
  colourText: z.string().trim().max(CUSTOM_LINE_LIMITS.colourText).nullish(),
  garmentType: z.string().trim().max(CUSTOM_LINE_LIMITS.garmentType).nullish(),
  /** The row's ONE size: of the product's scale, or the customer's own words (null clears it). */
  size: z.string().trim().min(1).max(ORDERING_LIMITS.size).nullish(),
  /** The Size cell says "Made to measure". */
  madeToMeasure: z.boolean().optional(),
  /**
   * The row's pieces. On a made-to-measure row: how many people it is for (session 2 PR 4; at most PEOPLE_LIMITS.perLine) — more adds people
   * with no name yet, fewer takes away only those nobody filled in (else PEOPLE_NAMED); null or absent keeps its people.
   */
  pieces: z.number().int().min(1).max(CUSTOM_LINE_LIMITS.total).nullish(),
  note: z.string().trim().max(ORDERING_LIMITS.lineNote).nullish(),
  /** The material (and any open choice): the row's choices (null or [] clears them). */
  choices: choicesInput,
  /** B-CP-076: "Your price" (price grain; the portal only — the office's write refuses it). */
  brandUnitPrice: money.price(ownPriceText()),
  /** The line's own delivery address typed for it (null: as the order). */
  shipTo: lineShipToInput.nullish(),
  /** One of the customer's active delivery addresses (copied onto the line); null: none. */
  shipToAddressId: id().nullish(),
  /** The customer's own columns ON this draft: a value each (null clears it). */
  ownValues: z.array(input({ columnId: id(), value: z.union([z.string().max(OWN_COLUMN_LIMITS.text + 100), z.number(), z.boolean()]).nullable() })).max(GRID_LIMITS.ownValuesPerRow).optional(),
})
export const rowsBody = input({
  version,
  rows: z.array(gridRowInput).max(GRID_LIMITS.rowsPerWrite),
  /** The grid's layout of the draft, saved in the same step (absent: kept; null: cleared). */
  lineLayout: lineLayoutInput.nullish(),
})
/** A row's verdict: saved (`ok: true` and its line), or refused (`ok: false`, why: code, words, issues; the other rows were saved). */
export const rowVerdict = z.discriminatedUnion('ok', [
  output({ key: z.string(), ok: z.literal(true), lineId: id() }),
  output({ key: z.string(), ok: z.literal(false), lineId: id().nullable(), code: z.enum(GRID_ROW_CODES), words, issues: z.array(output({ path: z.string(), message: z.string(), words: bothWords().optional() })) }),
])
export const rowsAnswer = output({ request: requestBody, addresses: z.array(address), addressesHidden, seesPrices: notMoney(z.boolean()), rows: z.array(rowVerdict) })
export const rowsContract = defineContract({ params: requestParams, body: rowsBody, response: { 200: rowsAnswer } })
/** The lines grid's layout of a CONFIRMED order (office PUT /sales/orders/:orderId/line-layout; portal PUT /portal/sales-orders/:orderId/line-layout). */
export const orderLineLayoutContract = defineContract({ params: input({ orderId: id() }), body: input({ lineLayout: lineLayoutInput.nullable() }), response: { 200: output({ lineLayout: lineLayoutView.nullable() }) } })
// ---- end s2-grid

// ---- B-CP-072: a draft's files (announce, complete, remove) ------------------------------------------------------------------

const fileParams = input({ requestId: id(), fileId: id() })
export const announceDraftFileContract = defineContract({
  params: requestParams,
  body: input({
    /** LOGO (filed as ARTWORK), REFERENCE, SHEET (a measurement sheet, MEASUREMENTS). */
    part: z.enum(DRAFT_FILE_PARTS),
    /** On one line of the draft (null: the draft's own). */
    lineId: id().nullish(),
    originalName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().min(1).max(100),
    sizeBytes: z.number().int().min(1),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }),
  response: { 201: output({ file: draftFile, upload: output({ method: z.string(), url: z.string(), headers: z.record(z.string(), z.string()), expiresAt: instant() }) }) },
})
export const completeDraftFileContract = defineContract({ params: fileParams, response: { 200: output({ file: draftFile }) } })
export const removeDraftFileContract = defineContract({ params: fileParams, querystring: input({ version: z.coerce.number().int().min(1) }), response: { 200: record } })
/** od-ts t.6 (the "Logo" toggle): a file of the draft moves between its logos and its references (a measurement sheet stays one). */
export const moveDraftFileContract = defineContract({ params: fileParams, body: input({ version, part: z.enum(MOVABLE_DRAFT_FILE_PARTS) }), response: { 200: record } })
// ---- end B-CP-072

// ---- reorder -----------------------------------------------------------------------------------------------------------

// owr-s2-9 (the portal series wall): `number` = the customer's OWN number words ("Your order 12"), else its PO — never the office's SO-
// series (it was until owr-s2-9); `q` finds the customer's own number exactly ("12", "#12") or a PO.
export const pastOrdersContract = defineContract({
  querystring: input({ q: z.string().trim().max(80).optional() }),
  response: { 200: output({ orders: z.array(output({ id: id(), number: z.string(), yourNumber, customerRef: z.string().nullable(), orderDate: day.nullable(), lines: z.number().int(), pieces: z.number().int() })) }) },
})

export const pastOrderContract = defineContract({
  params: input({ orderId: id() }),
  response: {
    200: output({
      order: output({ id: id(), number: z.string(), yourNumber, customerRef: z.string().nullable(), orderDate: day.nullable() }),
      lines: z.array(
        output({
          orderLineId: id(),
          seq: z.number().int(),
          style: named,
          colourway: named,
          sizesOrdered: z.array(sizeRow),
          /** What would go into the draft today. */
          sizes: z.array(sizeRow),
          pieces: z.number().int(),
          unitPriceThen: money.price(z.string().nullable()),
          priceNow: money.price(z.string().nullable()),
          addable: z.boolean(),
          needsColour: z.boolean(),
          colours: z.array(output({ id: id(), code: z.string(), name: z.string() })),
          notices: z.array(notice),
        }),
      ),
      seesPrices: notMoney(z.boolean()),
    }),
  },
})

/**
 * owr-s2-2 P4 ("Remake of order N" in the draft's subject; prototype core.js:499 remakeOfDraft): POST
 * /portal/order-requests/:requestId/remake { version, yourNumber } — the customer's OWN order with that number (its own count, never
 * the office's series; a cancelled one is not) is copied into the DRAFT with today's past-order copy (the reorder command: today's
 * catalogue, sizes and prices; a line that cannot be copied today is skipped with its notices), which links it (`request.remakeOf`).
 * Another customer's order, or a number the customer has no order for: 404 "Order not found.". The answer: the reorder's.
 */
export const remakeContract = defineContract({
  params: requestParams,
  body: input({ version, yourNumber: z.number().int().min(1).max(999_999_999) }),
  response: {
    200: record.extend({
      added: z.number().int(),
      merged: z.array(output({ lineId: id(), size: z.string() })),
      kept: z.array(output({ lineId: id(), size: z.string() })),
      skipped: z.array(output({ orderLineId: id(), seq: z.number().int(), notices: z.array(notice) })),
    }),
  },
})

export const reorderContract = defineContract({
  params: requestParams,
  body: input({ version, orderId: id(), lines: z.array(input({ orderLineId: id(), colourwayId: id().optional() })).min(1).max(ORDERING_LIMITS.lines).optional() }),
  response: {
    200: record.extend({
      /** New lines. */
      added: z.number().int(),
      /** Sizes added to a line the draft already had for the style and colour. */
      merged: z.array(output({ lineId: id(), size: z.string() })),
      /** Sizes the draft's line already had: its quantity was kept. */
      kept: z.array(output({ lineId: id(), size: z.string() })),
      skipped: z.array(output({ orderLineId: id(), seq: z.number().int(), notices: z.array(notice) })),
    }),
  },
})

// ---- upload ------------------------------------------------------------------------------------------------------------

export const templateContract = defineContract({ querystring: input({ format: z.enum(['csv', 'xlsx']).default('xlsx'), numberFormat: z.enum(NUMBER_FORMATS).optional() }), response: {} })

export const uploadContract = defineContract({
  params: requestParams,
  body: input({
    fileName: z.string().trim().min(1).max(255),
    contentType: z.string().trim().max(200),
    /** The file's bytes, base64 (at most about 700 KB of sheet). */
    content: z.string().min(1).max(1_000_000),
    numberFormat: z.enum(NUMBER_FORMATS).optional(),
    sheetName: z.string().trim().max(100).nullish(),
    encoding: z.enum(CSV_ENCODINGS).nullish(),
    /** false: the dry run (nothing written); true: add the ready rows to the draft (with its version). */
    apply: z.boolean().optional(),
    version: version.optional(),
    /** The refused rows' CSV in this language. */
    locale: z.enum(['it', 'en']).optional(),
  }),
  response: {
    200: output({
      dryRun: output({
        rows: z.number().int(),
        ready: z.number().int(),
        refused: z.number().int(),
        verdicts: z.array(
          output({
            rowNumber: z.number().int(),
            status: z.enum(['READY', 'REFUSED']),
            style: z.string().nullable(),
            colour: z.string().nullable(),
            size: z.string().nullable(),
            quantity: z.number().int().nullable(),
            yourCode: z.string().nullable(),
            styleId: id().nullable(),
            colourwayId: id().nullable(),
            reasons: z.array(words),
          }),
        ),
        lines: z.array(output({ styleId: id(), styleCode: z.string(), colourwayId: id(), colourwayCode: z.string(), sizes: z.array(sizeRow), note: z.string().nullable() })),
        /** The refused rows to fix (Row; Style; Colour; Size; Quantity; Your code; Reason), null when none. */
        refusedCsv: z.string().nullable(),
        columns: z.array(output({ header: z.string(), column: z.string() })),
        ignored: z.array(z.string()),
      }),
      applied: z.boolean(),
      added: z.number().int().optional(),
      merged: z.array(output({ lineId: id(), size: z.string() })).optional(),
      kept: z.array(output({ lineId: id(), size: z.string() })).optional(),
      record: record.nullable(),
    }),
  },
})

// ---- delivery addresses ------------------------------------------------------------------------------------------------

const portalAddress = address.extend({
  createdAt: at,
  addedBy: output({ kind: z.enum(['COLLEAGUE', 'FACTORY']), name: z.string().nullable(), you: z.boolean() }),
  /** B-W2b-F13b: when it was asked for and when we decided (null: never checked, or not yet). */
  requestedAt: at.nullable(),
  decidedAt: at.nullable(),
})
/** `hidden` (N22, session 6): true — a designer who does not see the delivery addresses: none is listed. */
const addressList = output({ addresses: z.array(portalAddress), canManage: z.boolean(), hidden: z.boolean().optional() })

export const addressesContract = defineContract({ response: { 200: addressList } })
export const addAddressContract = defineContract({
  body: input({
    name: z.string().trim().max(200).nullish(),
    line1: z.string().trim().min(1).max(200),
    line2: z.string().trim().max(200).nullish(),
    postalCode: z.string().trim().min(1).max(20),
    city: z.string().trim().min(1).max(100),
    province: z.string().trim().max(50).nullish(),
    country: z.string().trim().length(2),
    contactName: z.string().trim().max(200).nullish(),
    phone: z.string().trim().max(50).nullish(),
    deliveryNotes: z.string().trim().max(1000).nullish(),
    isDefault: z.boolean().optional(),
  }),
  response: { 201: output({ address: portalAddress }) },
})
export const addressMoveContract = defineContract({ params: input({ addressId: id() }), body: input({ version }), response: { 200: addressList } })

// ---- the office --------------------------------------------------------------------------------------------------------

const officeLine = output({
  id: id(),
  seq: z.number().int(),
  style: named,
  colourway: named,
  sizes: z.array(sizeRow),
  pieces: z.number().int(),
  unitPriceShown: money.price(z.string().nullable()),
  listPriceNow: money.price(z.string().nullable()),
  amountShown: money.price(z.string().nullable()),
  note: z.string().nullable(),
  sourceOrderLineId: id().nullable(),
  problems: z.array(output({ code: z.enum(PROBLEM_CODES), size: z.string().nullable(), words })),
  /** B-CP-076: the customer's own net unit price typed in its draft (price grain). */
  brandUnitPrice: money.price(z.string().nullable()),
  /** owr-b-83 (F16): the line's LEATHER (as Confirm reads it), by name only; null: not decided yet. Optional for an older reader. */
  leather: output({ name: z.string() }).nullable().optional(),
  ...gridLineFields, // s2-grid
})

// ---- B-CP-071 (customer page plan D10, K9 reversed): a draft as the office reads it (read-only; null once it is sent) ----------
const officeDraftFile = output({ id: id(), lineId: id().nullable(), originalName: z.string().nullable(), kind: z.string(), sizeBytes: z.number().int(), status: z.string(), locked: z.boolean() }) // B-CP-072
const officeDraft = output({
  startedBy: z.string().nullable(),
  startedAt: at,
  /** The customer's colleague who changed it last, and when. */
  lastEditedBy: z.string().nullable(),
  lastEditedAt: at,
  /** The first line's style; null: "Untitled draft" (the page's words). */
  title: z.string().nullable(),
  /** The people of its roster (B-CP-075). */
  people: z.number().int(),
  /** The parts the customer marked "we send it later" (B-CP-075). */
  later: z.array(z.enum(DRAFT_LATER_PARTS)),
  /** Its conversation, for a reader of its thread (null: not one): messages, the newest, whether the factory designer was asked. */
  thread: output({ messages: z.number().int(), lastAt: at.nullable(), designerAsked: z.boolean() }).nullable(),
  problems: z.array(problem),
  /** B-CP-072: its files by part; a measurement sheet without sales.measurements.view is `locked` and nameless. */
  files: output({ logos: z.array(officeDraftFile), references: z.array(officeDraftFile), sheets: z.array(officeDraftFile) }),
  /**
   * B-CP-076 (review B4): "Value at the prices shown" — each line at the price shown to the customer, else its own price, × its
   * pieces, minor units of the draft's currency; null: a line has neither. Price grain.
   */
  draftValueAmount: money.price(z.number().int().nullable()),
  // ---- od-s s.4 (lead addition B): the "Continue a draft" facts — Still open items not decided yet, whether the order still needs
  // one, who saved it last from the office's side (named), when.
  openCount: z.number().int(),
  confirmHeld: z.boolean(),
  savedBy,
  savedAt: at,
})
// ---- end B-CP-071

const officeRecord = output({
  request: output({
    id: id(),
    number: z.string().nullable(),
    status: z.enum(REQUEST_STATUSES),
    words,
    source: z.enum(SOURCES),
    party: named,
    customerRef: z.string().nullable(),
    requestedDate: day.nullable(),
    note: z.string().nullable(),
    currency: z.string(),
    /** B-W2b-F13b: `approvalStatus` WAITING — the customer added it in the portal; accepting the request approves it. */
    shipTo: output({ id: id(), name: z.string().nullable(), line1: z.string(), line2: z.string().nullable(), postalCode: z.string(), city: z.string(), province: z.string().nullable(), country: z.string(), status: z.string(), approvalStatus: z.enum(ADDRESS_APPROVALS).nullable() }).nullable(),
    /** N22 (session 6): true — the customer keeps its addresses from this reader (the factory's designer); absent: they see them. */
    shipToHidden: z.boolean().optional(),
    /** The delivery addresses the customer added that a yes to it is the yes to: Accept shows each, and names it with its version. */
    newAddresses: z.array(addressShown).optional(),
    sentAt: at.nullable(),
    sentBy: z.string().nullable(),
    decidedAt: at.nullable(),
    decidedBy: z.string().nullable(),
    refuseReason: z.string().nullable(),
    withdrawnAt: at.nullable(),
    salesOrder: numbered.nullable(),
    quote: numbered.nullable(),
    version,
    lines: z.array(officeLine),
    /** s2-grid: the lines grid's layout of the request (null: the grid's own). */
    lineLayout: lineLayoutView.nullable().optional(),
    summary: output({ lines: z.number().int(), pieces: z.number().int(), netShown: money.price(z.string().nullable()) }),
    /** B-CP-071: a draft's facts (accept and refuse are held while it is one: `may` all false). */
    draft: officeDraft.nullable(),
    /** B-CP-075: the described and made-to-measure lines with their people (a measurement sheet locked without sales.measurements.view); the accept maps them (B-CP-077). */
    customLines: z.array(customLine),
    /**
     * B-CP-077: what the accept needs — the described and made-to-measure lines to map to style lines (ids, in the request's
     * order; none: nothing to map), and why it is not accepted as an order (a made-to-measure line: a quote first; null: it may be).
     */
    acceptMap: output({ lineIds: z.array(id()), orderHeld: z.string().nullable() }),
    /** od-s s.3 (addendum R2): the draft's subject. */
    subject: z.string().nullable(),
    /** od-s s.3 (L5): the style drafts the office made for it, in the order made (office only; the portal reads a yes/no). */
    styles: z.array(output({ id: id(), code: z.string(), name: z.string(), status: z.string() })),
    /** owr-s2-fl4 (full list row 10): restricted on the floor — by whom and when (the order read's shape); null: open. Office only. */
    restricted: output({ by: z.string(), at: instant() }).nullable(),
  }),
  /**
   * od-s s.3: + confirm (a draft or a sent request, orders.manage: POST …/confirm sends it if still a draft and accepts it) and
   * styleDraft (a draft or a sent request, product.styles.manage over its company, fewer than 50 style drafts).
   */
  may: output({ order: z.boolean(), quote: z.boolean(), refuse: z.boolean(), confirm: z.boolean(), styleDraft: z.boolean() }),
  /** A private customer pays this VAT (percent) on top of each price of this order, which is typed without it; null: a business, or no price is read. */
  vatOnTop: notMoney(z.string().nullable()),
})

export const officeListContract = defineContract({
  // B-CP-071: DRAFT lists one customer's drafts (partyId required; never in OPEN or ALL).
  querystring: input({ status: z.enum(['OPEN', 'SENT', 'ACCEPTED', 'REFUSED', 'WITHDRAWN', 'ALL', 'DRAFT']).default('OPEN'), partyId: id().optional(), q: z.string().trim().max(80).optional() }),
  response: {
    200: output({
      requests: z.array(
        output({
          id: id(),
          /** owr-s2-9c (the portal series wall): the office's RQ- number in the office door; the portal reads null (D7; see `requestBody`). */
          number: z.string().nullable(),
          status: z.enum(REQUEST_STATUSES),
          source: z.enum(SOURCES),
          party: named,
          customerRef: z.string().nullable(),
          requestedDate: day.nullable(),
          sentAt: at.nullable(),
          sentBy: z.string().nullable(),
          decidedAt: at.nullable(),
          lines: z.number().int(),
          pieces: z.number().int(),
          netShown: money.price(z.string().nullable()),
          currency: z.string(),
          salesOrderId: id().nullable(),
          quoteId: id().nullable(),
          version,
          /** B-CP-071: a draft's facts (null for a sent request). */
          draft: officeDraft.nullable(),
        }),
      ),
    }),
  },
})

export const officeGetContract = defineContract({ params: requestParams, response: { 200: officeRecord } })

// ---- od-s s.3 (order start, 13-backend § 4; Owner yes 1a): the office's door to a customer's draft — the portal's bodies and its
// record for the SAME commands (the office's twins reuse the portal's line, people and file contracts). The office never sends the
// customer's own price (`brandUnitPrice`: 403 without the price grain, else 400 in words).
export const officeStartContract = defineContract({ body: input({ companyId: id(), partyId: id(), source: z.enum(SOURCES).optional(), ...header }), response: { 201: record } })
export const officeDraftContract = defineContract({ params: requestParams, response: { 200: record } })
export const styleDraftContract = defineContract({
  params: requestParams,
  body: styleDraftBody,
  response: {
    200: output({
      styleId: id(),
      code: z.string(),
      name: z.string(),
      status: z.string(),
      /** The request's version after it (the style is appended to its style drafts). */
      version,
      /** The draft's logos and references carried to the style (Use on…), and those not, with why. */
      files: output({ carried: z.array(output({ sourceFileId: id(), fileId: id(), name: z.string() })), notCarried: z.array(output({ sourceFileId: id(), name: z.string(), reason: z.string() })) }),
    }),
  },
})
// ---- end od-s s.3

// ---- B-CQ-030 (customer page › Quotes & incoming, L12): the small pictures of a page of portal orders (drafts too) in ONE read, the
// one picture helper and answer shape (modules/product/images/small-pictures.ts): orders.view over each one's company and customer.
export const orderRequestPicturesContract = defineContract({ body: input({ requestIds: pictureIds() }), response: { 200: smallPicturesView } })
// ---- end B-CQ-030
export const acceptContract = defineContract({
  params: requestParams,
  body: input({
    version,
    as: z.enum(ACCEPT_AS),
    promiseDate: day.nullish(),
    /** A unit price typed per line of the request, without VAT (else the customer's list price today). */
    lines: z.array(input({ lineId: id(), unitPrice: money.price(z.string().regex(/^\d{1,12}(\.\d{1,6})?$/)) })).max(ORDERING_LIMITS.lines).optional(),
    /**
     * B-CP-077: each described or made-to-measure line of the request and the style line(s) it is made into — a style and colourway
     * the company sells (never another customer's own label), its sizes (else the request line's own: its size rows, or its people's
     * sizes when each has one), for an ORDER maybe a typed unit price (else the list price), a description and a note (else where it
     * came from: the request, the line, the customer's words, how many people). A made-to-measure line is accepted as a QUOTE, or as an
     * ORDER with its MTM_AS_ORDER passed (owr-s2-ov2a, BLOCKS A12: `override`).
     */
    map: z
      .array(
        input({
          lineId: id(),
          into: z
            .array(
              input({
                /** s2-lines-tabs (D3): the product it is made as, or `newProductKey`: one of `newProducts` below. */
                styleId: id().optional(),
                newProductKey: newProductInput.shape.key.optional(),
                /**
                 * s2-lines-tabs (D7): its colour, or `newColour`: a colour in words (the product's own of that name, else added to it).
                 * Neither: 400 at this line's `colourwayId`, unless it is a draft design of the customer's own that has no colour yet (the
                 * Confirm adds it: 409 `override/OWN_DESIGN_COMPLETED`, other-products/own-design.ts).
                 */
                colourwayId: id().optional(),
                newColour: newColourInput.optional(),
                /** Its sizes; a size the product's scale does not have ("54 long") is made as one size, its words kept on the line; words that name none ("as the sample"): 409 `check/SIZE_NOT_NAMED`, answered with `sizePicks`. */
                sizes: sizes.optional(),
                unitPrice: money.price(z.string().regex(/^\d{1,12}(\.\d{1,6})?$/)),
                description: z.string().trim().max(MAX_TEXT.description).nullish(),
                note: z.string().trim().max(ACCEPT_MAP_LIMITS.note).nullish(),
              }),
            )
            .min(1)
            .max(ACCEPT_MAP_LIMITS.into),
        }),
      )
      .max(ORDERING_LIMITS.lines)
      .optional(),
    /**
     * s2-lines-tabs (session 2 PR 3, D3): the new products of this customer the map's lines name; equal words of one kind are ONE product.
     * Making one (or a colour) needs product.styles.manage: without it 403 in words, and an existing product is picked.
     */
    newProducts: newProductsInput.optional(),
    /**
     * owr-s2-ov2a (BLOCKS A8, A12; the override kit): "Confirm anyway" — the checks passed with a reason: the Confirm's (a draft's
     * Send checks, a made-to-measure row as an order: MTM_AS_ORDER) and the order's own (S4's A20 / A21), which it hands on.
     */
    override: overrideField().optional(),
    /** What the office picked for each size in words that names none ("M" on sizes 44 to 56): the Confirm never guesses one (409 `check/SIZE_NOT_NAMED`). */
    sizePicks: z.array(input({ lineId: id(), words: z.string().trim().min(1).max(200), pick: z.union([input({ size: z.string().trim().min(1).max(40) }), z.enum(['LATER', 'MADE_TO_MEASURE'])]) })).max(ORDERING_LIMITS.lines).optional(),
    /** What the office picked where a product wants a choice first (its lining): asked at the line, never guessed (409 `check/OPTION_NOT_PICKED`). */
    optionPicks: z.array(input({ lineId: id(), groupId: id(), valueIds: z.array(id()).min(1).max(OPTION_LIMITS.picks) })).max(ORDERING_LIMITS.lines).optional(),
    /** The window said "the price comes later": no reason is asked for it. */
    priceLater: notMoney(z.boolean()).optional(),
    /** The customer's own order number, typed in the window when their terms ask for one and the order has none: the order takes it. */
    customerRef: z.string().trim().min(1).max(MAX_TEXT.customerRef).optional(),
    /** The new delivery addresses the window showed, each at the version it showed. One that waits and is not named, or changed since: 409 `address/<id>/<version>` with its words. */
    addressesRead: addressesRead.optional(),
  }),
  response: {
    200: officeRecord.extend({
      made: output({
        as: z.enum(ACCEPT_AS),
        salesOrderId: id().nullable(),
        quoteId: id().nullable(),
        number: z.string(),
        /** An order that waits for somebody (a second person, the credit, the measures) is made, and not confirmed yet. */
        confirmed: z.boolean(),
        waitsFor: z.enum(['CREDIT', 'YES', 'MEASUREMENTS']).nullable(),
        dropped: z.array(output({ seq: z.number().int(), size: z.string().nullable(), reason: z.string() })),
        /** s2-lines-tabs: what the order made says beside it ("54 long" is made as 54, a day cleared, a price not carried), in both languages. */
        warnings: z.array(words),
        /** B-CP-077: the accept's ONE map — each request line (by id, and its place) and the order or quote lines made from it. */
        lines: z.array(output({ requestLineId: id(), requestSeq: z.number().int(), into: z.array(output({ lineId: id(), seq: z.number().int() })) })),
        /** B-CP-077: the customer's logos carried onto the lines made (on a line) or the order or quote itself (on the draft); and those not. */
        artwork: output({
          carried: z.array(output({ sourceFileId: id(), fileId: id(), name: z.string(), recordType: z.string(), recordId: id() })),
          notCarried: z.array(output({ sourceFileId: id(), name: z.string(), reason: z.string() })),
        }),
        /** B-CP-076: the customer's prices the order took from its request (rows of OrderBrandPrice; 0 for a quote). Price grain. */
        /** The customer reads this news in the portal (a few seconds later: the Undo's time); false: nobody of it does, tell them yourself. */
        told: z.boolean(),
        brandPrices: money.price(z.number().int()),
      }),
    }),
  },
})
/**
 * od-s s.4 (13-backend § 5; Owner yes 2a): POST /sales/order-requests/:requestId/confirm — the accept's body and answer: it sends a
 * draft for the customer (if still one) and accepts it in ONE command; 409 in words while the order still lacks a row's style,
 * colour or pieces by size after the body, or a delivery address. owr-s2-ov2a: ONE 409 of the override kit naming every check it may
 * pass with a reason (`override`); a wanted day that has passed is cleared and said in `made.warnings`.
 */
export const confirmContract = acceptContract
/** s2-lines-tabs (session 2 PR 3, D3, N13): the rows with no product yet, for the Confirm window ("Make it a new product", "Did you mean …?"). */
export const otherRowsContract = defineContract({
  params: requestParams,
  response: {
    200: output({
      /** May make a product or add a colour (product.styles.manage); false: pick an existing product. */
      mayMake: z.boolean(),
      rows: z.array(
        output({
          lineId: id(),
          seq: z.number().int(),
          words: z.string().nullable(),
          /** Rows of the same group are ONE new product (equal words). */
          group: z.string().nullable(),
          garmentType: z.string().nullable(),
          /** The kind its garment type names; null: the office picks. */
          kind: z.enum(OTHER_PRODUCT_KINDS).nullable(),
          colourText: z.string().nullable(),
          close: z.array(closeProductView),
        }),
      ),
    }),
  },
})
export const refuseContract = defineContract({ params: requestParams, body: input({ version, reason: z.string().trim().min(1).max(ORDERING_LIMITS.reason) }), response: { 200: officeRecord } })

// ---- the office's check of the delivery addresses customers add (B-W2b-F13b, wave 23) ----------------------------------

const addressCheck = output({
  id: id(),
  party: named,
  kinds: z.array(z.string()),
  name: z.string().nullable(),
  line1: z.string(),
  line2: z.string().nullable(),
  postalCode: z.string(),
  city: z.string(),
  province: z.string().nullable(),
  country: z.string(),
  contactName: z.string().nullable(),
  phone: z.string().nullable(),
  deliveryNotes: z.string().nullable(),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  approval: output({
    status: z.enum(ADDRESS_APPROVALS),
    requestedAt: at.nullable(),
    /** The customer's person who added it. */
    requestedBy: z.string().nullable(),
    decidedAt: at.nullable(),
    decidedBy: z.string().nullable(),
    refuseReason: z.string().nullable(),
  }),
  version,
  may: output({ decide: z.boolean() }),
})
const addressCheckParams = input({ addressId: id() })

export const addressChecksContract = defineContract({
  querystring: input({ state: z.enum(['WAITING', 'APPROVED', 'REFUSED', 'ALL']).default('WAITING'), partyId: id().optional() }),
  response: { 200: output({ addresses: z.array(addressCheck) }) },
})
export const approveAddressContract = defineContract({ params: addressCheckParams, body: input({ version }), response: { 200: output({ address: addressCheck }) } })
export const refuseAddressContract = defineContract({
  params: addressCheckParams,
  body: input({ version, reason: z.string().trim().min(1).max(REFUSE_REASON_LIMITS.max) }),
  response: { 200: output({ address: addressCheck }) },
})
