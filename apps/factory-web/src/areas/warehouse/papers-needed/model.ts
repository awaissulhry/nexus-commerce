import { askable } from '@nexus/factory-domain/shipping/papers-needed/rules'
import type { PaperRow, Papers } from './api'

/** The papers a shipment needs, as a page says them. Pure. */

export const PAPERS_NS = 'papers-needed'

export type PaperAct = 'make' | 'ask' | 'asked' | null

/** The one act of a paper: make it (who may), ask who does, or it was asked already. */
export const actOf = (row: PaperRow): PaperAct => (row.state !== 'MISSING' ? null : row.asked ? 'asked' : row.mine && row.paper !== 'NOTE' ? 'make' : askable(row) ? 'ask' : null)

/** Where it is made: the product's papers of the law, or the shipment's own part for customs (null: there is no shipment yet). */
export function madeAt(row: PaperRow, prefix: string, shipmentId: string | null): string | null {
  if (row.product) return `${prefix}/products/styles/${encodeURIComponent(row.product.styleId)}?tab=compliance`
  return shipmentId ? `${prefix}/warehouse/shipments/${encodeURIComponent(shipmentId)}?tab=${row.paper === 'NOTE' ? 'documents' : 'export'}` : null
}

/** What the window "Pack…" says of them: only what is still missing and is not made by the press itself. */
export const openPapers = (papers: Papers): PaperRow[] => papers.papers.filter((row) => row.state === 'MISSING' && row.paper !== 'NOTE')

/** Only what the border asks. */
/** The papers of the law that are missing: what a refused leaving names. */
export const lawRows = (papers: Papers): PaperRow[] => papers.papers.filter((row) => row.state === 'MISSING' && (row.paper === 'DECLARATION' || row.paper === 'LEAFLET'))
export const customsRows = (papers: Papers): PaperRow[] => papers.papers.filter((row) => row.paper === 'CUSTOMS_INVOICE' || row.paper === 'POSTAL_FORM' || row.paper === 'EXPORT_ENTRY')

/** A country in the reader's language; the code when it is none. */
export function countryName(code: string | null, locale: string): string {
  if (!code) return '—'
  try {
    return new Intl.DisplayNames([locale === 'it' ? 'it-IT' : 'en-GB'], { type: 'region' }).of(code) ?? code
  } catch {
    return code
  }
}
