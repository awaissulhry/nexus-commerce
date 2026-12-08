/**
 * The bulk sheet's read as the API sends it (`GET /api/products/studio/sheet`, API-2 #3048): the studio's
 * `CatalogueSheet` (a page of families) plus what only this page reads — the counts for the subtitle and the tiles,
 * the columns this person may not see, the plain notes, and the families a read-back could not find.
 */
import type { CatalogueSheet } from '@/app/products/[id]/edit/_studio/sheet/master/types'

/** The subtitle's and tiles' counts, in families, over every page of the current filters. */
export type CatalogueTotals = { families: number; variants: number } & (
  | { scope: 'master'; missingRequired: number; noBasePrice: number; inactive: number }
  | { scope: 'channel'; listedHere: number; notListedHere: number; waitingForPublish: number; blocked: number })

export interface WithheldColumn { key: string; label: string; permission: string }

export type CatalogueRead = Omit<CatalogueSheet, 'meta'> & {
  meta: CatalogueSheet['meta'] & {
    withheldColumns?: WithheldColumn[]
    notes?: string[]
    shopifyLive?: false
  }
  /** `null` on a read-back (`rootIds`): nothing was counted. */
  totals: CatalogueTotals | null
  missingRootIds?: string[]
}
