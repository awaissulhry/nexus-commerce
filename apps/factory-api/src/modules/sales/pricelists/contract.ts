import { z } from 'zod'
import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
import { businessDate, currency, defineContract, id, input, instant, output, unitPrice } from '@nexus/factory-domain/core/contracts'
import { money, notMoney } from '@nexus/factory-domain/money/marked'
// B-W2b-380 (XF6:01): the kept PDF's language.
import { DOCUMENT_LANGUAGES } from '@nexus/factory-domain/documents/model'
import { ENTRY_CHANGES, FIRST_PRICE_NO, LIST_HELD, PRICE_LIST_KINDS, PRICE_LIST_LIMITS, PRICE_LIST_STATES, PRICE_VERSION_STATUSES } from '@nexus/factory-domain/sales/pricelists/pricelists'

/**
 * The price lists' contracts (B-W2a-19; SAL-165; design sales.pricelists and the record "Price list"). Prices are the
 * price grain (money.price), a price row's standard cost the cost grain, its margin the margin grain: the API drops a
 * marked field the caller's grains do not reach and refuses a body that sends one. A list's `version` guards its own
 * edits; a version's `version` guards its days, prices and activation (COL-078).
 */

const version = z.number().int().min(1)
const note = z.string().trim().max(PRICE_LIST_LIMITS.note)

const shownVersion = output({ id: id(), revision: z.number().int(), status: z.enum(PRICE_VERSION_STATUSES), validFrom: z.string().nullable(), validTo: z.string().nullable() })

export const listRowView = output({
  id: id(),
  companyId: id().nullable(),
  code: z.string(),
  name: z.string(),
  kind: z.enum(PRICE_LIST_KINDS),
  currency: z.string(),
  /** B-W2b-325 (SAL-170): the customer's documents show the list price and the discount (true), or only the net price. */
  showDiscount: z.boolean(),
  baseList: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
  /** Today: DRAFT (never activated), SCHEDULED, IN_FORCE, EXPIRED or ARCHIVED. */
  state: z.enum(PRICE_LIST_STATES),
  status: z.enum(['ACTIVE', 'ARCHIVED']),
  shownVersion: shownVersion.nullable(),
  draftVersionId: id().nullable(),
  /** Prices in the shown version (styles and colourways priced). */
  stylesPriced: notMoney(z.number().int()),
  customers: z.number().int(),
  startsSoon: z.boolean(),
  endsSoon: z.boolean(),
  version: z.number().int(),
  updatedAt: instant(),
})

export const versionView = output({
  id: id(),
  revision: z.number().int(),
  status: z.enum(PRICE_VERSION_STATUSES),
  validFrom: z.string().nullable(),
  validTo: z.string().nullable(),
  activatedAt: instant().nullable(),
  activatedById: id().nullable(),
  note: z.string().nullable(),
  entries: z.number().int(),
  version: z.number().int(),
  createdAt: instant(),
  updatedAt: instant(),
})

const listDetailView = listRowView.extend({
  /** Why this reader, who keeps price lists, does not change this one, and does not give it to a customer; null: they do (or keep none). */
  changeHeld: z.enum(LIST_HELD).nullable(),
  giveHeld: z.enum(LIST_HELD).nullable(),
  note: z.string().nullable(),
  createdAt: instant(),
  createdById: id().nullable(),
  versions: z.array(versionView),
  /** B-W2b-16: `from` = since when the customer has the list (`fromSource` ROW: its history; AUDIT: given before W2b). */
  customers: z.array(output({ id: id(), code: z.string(), legalName: z.string(), status: z.string(), companyId: id().nullable(), version: z.number().int(), from: businessDate().nullable(), fromSource: z.enum(['ROW', 'AUDIT']).nullable(), /** Not empty: it has the list with these companies alone, by its terms there. */ atCompanies: z.array(output({ id: id(), name: z.string() })), /** With these it has another list, in its terms there. */ notAt: z.array(output({ id: id(), name: z.string() })) })),
  fallbackOf: z.array(output({ id: id(), code: z.string(), name: z.string(), kind: z.enum(PRICE_LIST_KINDS), status: z.string() })),
})

const entryView = output({
  id: id(),
  styleId: id(),
  style: output({ code: z.string(), name: z.string(), status: z.string() }),
  /** Null: the style's price for every colourway. */
  colourwayId: id().nullable(),
  colourway: output({ code: z.string(), name: z.string() }).nullable(),
  /** Net, per piece, in the list's currency. */
  unitPrice: money.price(z.string()),
  /** One piece at the style's base size from today's cost sheet (for every colourway: the dearest); null: unknown. */
  standardCost: money.cost(z.string().nullable()),
  marginPct: money.margin(z.string().nullable()),
  /** The margin is under the sales settings' floor. */
  belowFloor: money.margin(z.boolean()),
  /** B-W2b-325 (SAL-167): the days the price holds inside its version; null and null: the whole version. */
  validFrom: businessDate().nullable(),
  validTo: businessDate().nullable(),
  version: z.number().int(),
})

const versionAnswer = output({ version: versionView, entries: z.array(entryView) })
const listParams = input({ listId: id() })
const versionParams = input({ listId: id(), versionId: id() })
const one = { 200: output({ list: listDetailView }) }

export const listListsContract = defineContract({
  querystring: input({
    /** What this company may use: its own lists and every company's. */
    companyId: id().optional(),
    kind: z.enum(PRICE_LIST_KINDS).optional(),
    /** The saved rows: IN_FORCE (Active), DRAFT (Drafts), EXPIRED, SCHEDULED; ARCHIVED lists only when asked. */
    state: z.enum(PRICE_LIST_STATES).optional(),
    q: z.string().trim().min(1).max(100).optional(),
    /** N33: the filter bar (views/filters/lists/sales PRICE_LIST_FILTERS); the tiles count under it, its state aside. */
    f: filterTerm(),
  }),
  response: { 200: output({ asOf: z.string(), lists: z.array(listRowView), tiles: output({ inForce: z.number().int(), startingIn30Days: z.number().int(), endingIn30Days: z.number().int() }) }) },
})
export const getListContract = defineContract({ params: listParams, response: one })
export const createListContract = defineContract({
  body: input({
    companyId: id().nullish(),
    code: z.string().trim().min(1).max(PRICE_LIST_LIMITS.code),
    name: z.string().trim().min(1).max(PRICE_LIST_LIMITS.name),
    kind: z.enum(PRICE_LIST_KINDS),
    currency: currency().optional(),
    /** @not-money the list a style missing here is priced from */
    baseListId: id().nullish(),
    note: note.nullish(),
    validFrom: businessDate().nullish(),
    validTo: businessDate().nullish(),
  }),
  response: { 201: output({ list: listDetailView }) },
})
export const updateListContract = defineContract({
  params: listParams,
  body: input({ version, code: z.string().trim().min(1).max(PRICE_LIST_LIMITS.code).optional(), name: z.string().trim().min(1).max(PRICE_LIST_LIMITS.name).optional(), baseListId: id().nullish(), note: note.nullish() }),
  response: one,
})
export const moveListContract = defineContract({ params: listParams, body: input({ version }), response: one })
/** B-W2b-16: `validFrom` (adding only; default today, never a later day) is the customers' "From". */
export const customersContract = defineContract({ params: listParams, body: input({ partyIds: z.array(id()).min(1).max(200), validFrom: businessDate().optional() }), response: one })

export const getVersionContract = defineContract({ params: versionParams, response: { 200: versionAnswer } })
export const nextVersionContract = defineContract({
  params: listParams,
  body: input({ fromVersionId: id().nullish(), validFrom: businessDate().nullish(), validTo: businessDate().nullish(), note: note.nullish() }),
  response: { 201: versionAnswer },
})
export const editVersionContract = defineContract({ params: versionParams, body: input({ version, validFrom: businessDate().nullish(), validTo: businessDate().nullish(), note: note.nullish() }), response: { 200: versionAnswer } })
export const deleteVersionContract = defineContract({ params: versionParams, querystring: input({ version: z.coerce.number().int().min(1) }), response: { 200: output({ deleted: output({ id: id(), revision: z.number().int() }) }) } })
export const setPricesContract = defineContract({
  params: versionParams,
  body: input({
    version,
    entries: z.array(input({ styleId: id(), colourwayId: id().nullable(), unitPrice: money.price(unitPrice().nullable()) })).min(1).max(PRICE_LIST_LIMITS.entries),
  }),
  response: { 200: versionAnswer },
})
export const activateContract = defineContract({
  params: versionParams,
  body: input({ version, validFrom: businessDate().optional(), validTo: businessDate().nullish() }),
  response: { 200: versionAnswer.extend({ ended: output({ id: id(), revision: z.number().int(), validTo: z.string() }).nullable() }) },
})
export const compareContract = defineContract({
  params: versionParams,
  querystring: input({ with: id() }),
  response: {
    200: output({
      before: output({ id: id(), revision: z.number().int() }),
      after: output({ id: id(), revision: z.number().int() }),
      changed: z.number().int(),
      rows: z.array(
        output({
          styleId: id(),
          style: output({ id: id(), code: z.string(), name: z.string() }),
          colourwayId: id().nullable(),
          colourway: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
          before: money.price(z.string().nullable()),
          after: money.price(z.string().nullable()),
          change: z.enum(ENTRY_CHANGES),
          changePct: money.price(z.string().nullable()),
        }),
      ),
    }),
  },
})

// ---- B-W2b-380 (XF6:01): the price list PDF kept for mail ---------------------------------------------------------------

const keptPdfState = output({
  listId: id(),
  versionId: id(),
  revision: z.number().int(),
  /** The newest still shows the version as it is (null: none kept). */
  upToDate: z.boolean().nullable(),
  /** A list of every company names the company whose letterhead it carries. */
  needsCompany: z.boolean(),
  pdfs: z.array(output({ id: id(), version: z.number().int(), number: z.string().nullable(), language: z.string(), companyId: id(), fileId: id(), createdAt: instant(), createdBy: z.string().nullable() })),
})
const mailAddress = z.string().trim().email().max(254)

export const priceListPdfsContract = defineContract({ params: versionParams, response: { 200: output({ pdf: keptPdfState }) } })
export const keepPriceListPdfContract = defineContract({
  params: versionParams,
  body: input({ language: z.enum(DOCUMENT_LANGUAGES).optional(), companyId: id().nullish() }),
  response: { 200: output({ made: z.boolean(), version: z.number().int(), fileId: id(), pdf: keptPdfState }) },
})
export const sendPriceListPdfContract = defineContract({
  params: versionParams,
  body: input({ partyId: id(), to: z.array(mailAddress).max(10).optional(), cc: z.array(mailAddress).max(10).optional(), subject: z.string().max(200).nullable().optional(), message: z.string().max(10_000).nullable().optional(), language: z.enum(DOCUMENT_LANGUAGES).optional(), /* B-TH-004 */ sendOutside: z.boolean().optional() }),
  /** `fileId`: the kept PDF; `copyId`: its copy on the customer, the mail's attachment (sourceFileId = fileId). */
  response: { 201: output({ version: z.number().int(), made: z.boolean(), fileId: id(), copyId: id(), outboundId: id(), threadId: id(), pdf: keptPdfState }) },
})

/** "What does it cost?" (./first-price.ts): where the price of a product stands today; `no`: why it is not written from the small window. */
const firstPlace = {
  no: z.enum(FIRST_PRICE_NO).nullable(),
  price: money.price(z.string().nullable()),
  /** Beside that price, some colours or some days have one of their own there. */
  others: z.boolean(),
  list: output({ id: id(), name: z.string() }).nullable(),
  /** The last day the price holds, when no version of the list comes after it; null: it goes on. */
  until: businessDate().nullable(),
}
export const firstPriceContract = defineContract({
  querystring: input({ companyId: id(), styleId: id().optional(), partyId: id().optional() }),
  response: {
    200: output({
      company: output({ id: id(), name: z.string() }),
      currency: z.string(),
      product: output({ id: id(), code: z.string(), name: z.string(), open: z.boolean(), /** Made for one brand: only that brand finds it. */ oneBrand: z.boolean(), /** Whether a customer who has its price finds it today: a draft, or one without a colour with sizes, not yet. */ found: z.enum(['YES', 'DRAFT', 'NO_SIZES']) }).nullable(),
      /** Without a product: the ones that have no price for every customer (with `partyId`: none of this customer's own), the newest first. */
      products: z.array(output({ id: id(), code: z.string(), name: z.string() })),
      /** The first price of the company: how many other products customers find today only because there is no list; null: there was one. */
      closes: z.number().int().nullable(),
      everyone: output(firstPlace).nullable(),
      /** Customers whose own price list never reaches the one for every customer: they do not get its price. */
      notReached: z.number().int(),
      /** The customers with a price of their own for the product, in their own list; null: for some colours or some days. The first ones, and how many more. */
      own: z.array(output({ id: id(), name: z.string(), price: money.price(z.string().nullable()), others: z.boolean() })),
      ownMore: z.number().int(),
      customer: output({ id: id(), name: z.string(), ...firstPlace, may: z.boolean() }).nullable(),
      may: output({ everyone: z.boolean(), customer: z.boolean() }),
    }),
  },
})
export const setFirstPriceContract = defineContract({
  body: input({ companyId: id(), styleId: id(), unitPrice: money.price(unitPrice()), partyId: id().nullish(), listName: z.string().trim().min(1).max(PRICE_LIST_LIMITS.name).optional() }),
  response: { 201: output({ entryId: id(), list: output({ id: id(), name: z.string() }), until: businessDate().nullable() }) },
})
export const firstPriceBackContract = defineContract({ params: input({ entryId: id() }), response: { 200: output({ undone: z.literal(true), /** Orders and quotations that took the price meanwhile: they keep it. */ took: notMoney(z.number().int()) }) } })
