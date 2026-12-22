import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { checkWay } from './check-state-contract'
import { basketPictureView } from './pictures-contract'

/** GET /production/baskets/checks: the office's Quality check, its three lists (./check-list.ts). */

const row = output({
  bundleId: id(),
  code: z.string(),
  size: z.string(),
  toMeasure: z.boolean(),
  /** Garments of the basket. */
  garments: z.number().int(),
  label: z.string().nullable(),
  picture: basketPictureView.nullable(),
  /** The serial numbers of its garments, when they have them already. */
  serials: z.array(z.string()),
  customer: output({ code: z.string().nullable(), name: z.string().nullable() }),
  salesOrderId: id().nullable(),
  orderNumber: z.string().nullable(),
  /** The date the order was promised for. */
  promised: z.string().nullable(),
  workOrderId: id(),
  workOrderNumber: z.string(),
  /** Its size and colour of the work order: baskets of the same one wait for the same papers. */
  workOrderSizeId: id(),
  late: z.boolean(),
  onHold: z.boolean(),
  /** Who worked on it, where the site lets the office see names; else no name, and the team's. */
  madeBy: z.array(z.string()),
  team: z.string().nullable(),
  /** The department it stands in; null: past its last step. */
  department: z.string().nullable(),
})

export const checksContract = defineContract({
  query: input({}),
  response: {
    200: output({
      /** At the quality step and not checked yet, or checked and waiting for the release (wherever it stands). Longest there first. */
      waiting: z.array(
        row.extend({
          state: z.enum(['TO_CHECK', 'SECOND_PERSON', 'RELEASE']),
          /** The rule asks a second person for its release, also when nothing is wrong with it. */
          secondName: z.boolean(),
          way: checkWay,
          since: instant().nullable(),
        }),
      ),
      /** Sent back from the quality step to be mended, and not back there yet. */
      notGood: z.array(row.extend({ /** What was wrong, in the word of who sent it back. */ note: z.string().nullable(), sentAt: instant() })),
      /** The releases of the last days that stand, newest first; a release of a whole lot names no basket. */
      released: z.array(
        output({
          releaseId: id(),
          number: z.string().nullable(),
          bundleId: id().nullable(),
          code: z.string().nullable(),
          size: z.string(),
          garments: z.number().int(),
          workOrderId: id(),
          workOrderNumber: z.string(),
          customer: output({ code: z.string().nullable(), name: z.string().nullable() }),
          releasedAt: instant(),
          by: z.string().nullable(),
          /** This reader's own release of a basket nothing was done with since: the quick undo is open. */
          undo: z.boolean(),
        }),
      ),
      /** More baskets are open than one read takes: the oldest are here. */
      more: z.boolean(),
      asOf: instant(),
    }),
  },
})
