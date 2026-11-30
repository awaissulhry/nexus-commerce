import type { z } from 'zod'
import { defineContract, id, input } from '@nexus/factory-domain/core/contracts'

/**
 * owr-s4-5 step 3: the product sheet's routes answer a PDF (application/pdf, an attachment "<Name>-product-sheet.pdf"); no JSON
 * answer, so no money in a contract (never a price on the page: factory-domain product/sheet/paper).
 */

export const sheetQuery = input({
  /** The revision to read the material and pictures of (of this style, else 404); left out: the newest released, else the newest. */
  revisionId: id().optional(),
})
export type SheetQuery = z.output<typeof sheetQuery>

const style = input({ styleId: id() })

export const officeSheetContract = defineContract({ params: style, querystring: sheetQuery, response: {} })

export const portalSheetContract = defineContract({ params: style, response: {} })
