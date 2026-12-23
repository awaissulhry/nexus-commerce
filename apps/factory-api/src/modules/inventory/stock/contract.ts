import { z } from 'zod'
import { amountMinor, currency, defineContract, id, input, instant, output, unitPrice } from '@nexus/factory-domain/core/contracts'
import { ITEM_TRACKINGS, STOCK_MOVE_REASONS } from '@nexus/factory-domain/inventory/ledger/moves'
import { LOT_QUALITY_STATUSES } from '@nexus/factory-domain/inventory/stock/overview'
import { money } from '@nexus/factory-domain/money/marked'
import { COUNT_ITEM_KINDS } from '@nexus/factory-domain/inventory/counts/rules' // N33
import { filterTerm } from '@nexus/factory-domain/views/filters/term' // N33
import { UOMS } from '@nexus/factory-domain/product/units/units'

/**
 * The stock overview's, the stock card's and the ledger check's contracts (SCM-190, SCM-191, SCM-258, SCM-280; A2
 * SCR-060, SCR-064; PLAN §4.7). Quantities are in each item's base unit, as decimal strings with four decimals. Values
 * are marked with the cost grain: a caller without it never receives them.
 */

const named = output({ id: id(), code: z.string(), name: z.string() })
const item = output({ id: id(), code: z.string(), name: z.string(), baseUom: z.enum(UOMS), tracking: z.enum(ITEM_TRACKINGS) })
const flag = () => z.enum(['true', 'false']).transform((value) => value === 'true')

export const overviewContract = defineContract({
  querystring: input({
    siteId: id().optional(),
    itemId: id().optional(),
    itemColourId: id().optional(),
    lotId: id().optional(),
    hideId: id().optional(),
    locationId: id().optional(),
    /** Only what this work order may take: our own, and its own customer's; never another customer's goods. */
    forWorkOrderId: id().optional(),
    /** Only held stock (a lot that is not RELEASED). */
    held: flag().optional(),
    /** Only stock of a material and colour that open reservations hold at its site (B-W2a-11, the Reserved tile). */
    reserved: flag().optional(),
    /** The stock as it was at this instant (SCM-197): moves that happened up to it. Held, reserved and available are then null. */
    asOf: instant().optional(),
    /**
     * N33: the filter bar of the stock list. The answer is narrowed to its sites, materials, kinds and colours (whole stock keys); its
     * place, quality, supplier and reserved are told on the rows, once the reservations are placed (stockLineTest).
     */
    f: filterTerm(),
  }),
  response: {
    200: output({
      /** The instant the figures are as of; null: now. */
      asOf: instant().nullable(),
      /** Per site, location, item, colour, lot and hide; only stock that is there (on hand not 0). */
      rows: z.array(
        output({
          siteId: id(),
          siteCode: z.string(),
          location: named,
          item,
          colour: named.nullable(),
          /** A customer gave it: it is theirs, without a cost and a value. */
          ofCustomer: z.boolean(),
          lot: output({ id: id(), code: z.string(), qualityStatus: z.enum(LOT_QUALITY_STATUSES) }).nullable(),
          hide: output({ id: id(), code: z.string() }).nullable(),
          /** N33: the material's kind, the lot's supplier, and a lot that waits for its Cr VI result (the filter bar and the tile read them). */
          materialKind: z.enum(COUNT_ITEM_KINDS),
          supplier: named.nullable(),
          waitsCrVi: z.boolean(),
          onHand: z.string(),
          /** The stock of a lot that is not RELEASED; null as of a past date. */
          held: z.string().nullable(),
          /** What a hide's own HIDE reservation holds of this row (B-W2a-11; other reservations hold a site's stock, see `items` and `reservations`); null as of a past date. */
          reserved: z.string().nullable(),
          /** On hand − held − reserved (this row's); null as of a past date. */
          available: z.string().nullable(),
          /** Per base unit: the lot's cost, else the item's standard cost; null when there is none. */
          unitCost: money.cost(unitPrice().nullable()),
          /** On hand × unit cost, in minor units of the item's currency. */
          value: money.cost(amountMinor().nullable()),
        }),
      ),
      /** Per item and colour: the hides and the area side by side (SCM-258). */
      items: z.array(
        output({
          itemId: id(),
          itemColourId: id().nullable(),
          item,
          colour: named.nullable(),
          onHand: z.string(),
          /** What of it belongs to customers: in no value, and not available to anybody else. */
          ofCustomers: z.string(),
          held: z.string().nullable(),
          /** What open reservations hold at the sites shown; null as of a past date. */
          reserved: z.string().nullable(),
          /** On hand − held − reserved, of ours alone; negative when over-reserved; null as of a past date. */
          available: z.string().nullable(),
          overReserved: z.boolean().nullable(),
          hides: z.number().int(),
          heldHides: z.number().int().nullable(),
          locations: z.number().int(),
          /** The sum of the rows' values, of ours alone; null when one has no cost. */
          value: money.cost(amountMinor().nullable()),
          currency: currency().optional(),
        }),
      ),
      /** What open reservations hold per site, material, colour and lot (null: any lot); `stale` ACTIVE ones of done demands hold nothing. Empty as of a past date. */
      reservations: z.array(
        output({ siteId: id(), itemId: id(), itemColourId: id().nullable(), lotId: id().nullable(), reserved: z.string(), reservations: z.number().int(), stale: z.number().int() }),
      ),
      /** More rows than one answer holds: narrow the filters. */
      truncated: z.boolean(),
    }),
  },
})

export const stockCardContract = defineContract({
  querystring: input({
    siteId: id(),
    itemId: id(),
    itemColourId: id().optional(),
    lotId: id().optional(),
    hideId: id().optional(),
    locationId: id().optional(),
    limit: z.coerce.number().int().min(1).max(1000).default(200),
  }),
  response: {
    200: output({
      siteId: id(),
      itemId: id(),
      locationId: id().nullable(),
      /** The balance before the first line shown. */
      opening: z.string(),
      closing: z.string(),
      /** Every move is shown (false: only the latest `limit`). */
      complete: z.boolean(),
      lines: z.array(
        output({
          moveId: id(),
          reason: z.enum(STOCK_MOVE_REASONS),
          itemColourId: id().nullable(),
          lotId: id().nullable(),
          hideId: id().nullable(),
          fromLocationId: id().nullable(),
          toLocationId: id().nullable(),
          quantity: z.string(),
          uom: z.enum(UOMS),
          baseQuantity: z.string(),
          reference: z.string().nullable(),
          note: z.string().nullable(),
          reversalOfId: id().nullable(),
          occurredAt: instant(),
          createdAt: instant(),
          /** Who posted it: an office user, or on a floor move the worker, while the site's PERFORMANCE gate is open. */
          createdById: id().nullable(),
          /** A floor worker posted it and the gate keeps back who. */
          createdByHidden: z.boolean(),
          /** + or − for the card (the location's, or the site's stock). */
          delta: z.string(),
          balance: z.string(),
        }),
      ),
    }),
  },
})

export const reconcileContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: {
    200: output({
      /** No check of severity error failed on any site. */
      ok: z.boolean(),
      sites: z.array(
        output({
          siteId: id(),
          siteCode: z.string(),
          moves: z.number().int(),
          balances: z.number().int(),
          ok: z.boolean(),
          checks: z.array(
            output({
              name: z.enum(['balances', 'not_below_zero', 'reversals', 'valuations']),
              severity: z.enum(['error', 'warning']),
              ok: z.boolean(),
              message: z.string(),
              details: z.array(z.string()),
            }),
          ),
        }),
      ),
    }),
  },
})
