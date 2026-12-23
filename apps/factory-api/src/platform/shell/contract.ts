import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
// owr-b-4: a COUNT of lines whose two prices differ is no money (scripts/factory/check-money-grains.mjs: notMoney).
import { notMoney } from '@nexus/factory-domain/money/marked'

/**
 * The office shell's notices (B-W2b-F49): what is in test mode where the person works, as names only (no settings, no
 * connection, no secret). A site or company is listed while its test mode is on; an empty list = nothing in test mode.
 */

export const shellNoticesContract = defineContract({
  /** The company the screen works in (the shell's own); left out: every company the person works in. */
  querystring: input({ companyId: id().optional() }),
  response: {
    200: output({
      testModes: output({
        /** The ACTIVE sites whose carrier is in test mode (labels marked TEST, nothing sent; B-W2b-390), by name. */
        carrierSites: z.array(output({ siteId: id(), name: z.string() })),
        /** The ACTIVE companies whose e-invoicing is in test mode (nothing goes to SDI; B-W2b-401): their legal name, by code. */
        eInvoicingCompanies: z.array(output({ companyId: id(), name: z.string() })),
        /**
         * B-W2b-F58: the shell draws no top TEST MODE bar (FACTORY_HIDE_TEST_MODE_BANNER on the Owner's local test server
         * only; false everywhere else). The test modes above are still named, and every other TEST word stays.
         */
        bannerHidden: z.boolean(),
      }),
      /** B-W2b-F58: this API keeps a local mailbox (FACTORY_ENV=local only): the shell offers its page. */
      localMailbox: z.boolean(),
      /** Can mail go now, and from which address? Every window that sends says it before the press. */
      mail: output({
        ready: z.boolean(),
        from: z.string().nullable(),
        /** The factory's own mailbox: answers come to it. */
        ownMailbox: z.boolean(),
        because: z.enum(['NOT_CONNECTED', 'PAUSED', 'STOPPED', 'NO_ANSWER']).nullable(),
        canConnect: z.boolean(),
        /** May this person send mail in the name of this company? */
        mayWrite: z.boolean(),
      }),
    }),
  },
})

// ── owr-b-4 (order workflow, the rest; R2 § 3 C2, coverage O1): the office menu's numbers (./nav-counts.ts) ──
/** A number of the menu: whole, never below 0. */
const menuCount = () => z.number().int().min(0)

export const shellNavCountsContract = defineContract({
  /** The shell's site (the one the Teams board draws); left out: every site the reader reaches of the screen's company. */
  querystring: input({ siteId: id().optional() }),
  response: {
    200: output({
      // Each key only for a reader who holds that page's right, and only when known: no key = no badge (never a guessed 0).
      /** Sales › Orders: the sheet's "all" (Sent requests + orders not withdrawn) the reader sees. */
      orders: menuCount().optional(),
      /** Sales › Incoming: what waits on us (the Sales rail's number too). */
      incoming: menuCount().optional(),
      /** Production › Teams: Confirmed or In production with no team yet. */
      teams: menuCount().optional(),
      /** Production › Order structures: the rules marked "Never used". */
      orderStructures: menuCount().optional(),
      /** Shipping › Ready to ship: orders with garments released and on no shipment. */
      readyToShip: menuCount().optional(),
      /** Shipping › Our warehouses: shipments at our warehouse (arrived, not sent on). */
      ourWarehouses: menuCount().optional(),
      /** Finance › Prices by customer: the "not equal" lines (S4's notEqualCount; absent until owr-s4-2). A count, not money. */
      pricesNotEqual: notMoney(menuCount()).optional(),
    }),
  },
})
// ── end owr-b-4 ──
