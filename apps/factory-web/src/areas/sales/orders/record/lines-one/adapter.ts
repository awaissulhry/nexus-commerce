import { NO_OWN_COLUMNS, type LineRow, type LinesMode } from '../../../../../lib/order-lines'
import type { Order } from '../../api'
import { isFinal, isShippedInFull } from '../../model'

/**
 * owb-of6 step 0 (of5 step 3's text; the seam S1 po3 → S2: "an order host writes its own adapter to LineRow") — a confirmed order's
 * lines as rows of S1's ONE lines table (`lib/order-lines`): one row per line, the style as its model (fixed: a catalogue line keeps its
 * style), its leather as its material (owr-b-83, F16: was the colourway), the sizes in words, the pieces. NEVER a price (the table's money is the host's `prices`, and
 * this host passes none: the Lines tab's read face shows no price to anybody). owr-s2-f2a (finish row 5): each line's values of the
 * customer's own columns (the order read's `ownColumns`), as `lineRowsOfDraft` fills a draft's. Pure.
 */
export function orderLineRowsOf(order: Pick<Order, 'lines' | 'ownColumns'>): LineRow[] {
  const own = order.ownColumns ?? NO_OWN_COLUMNS
  return [...order.lines]
    .sort((a, b) => a.seq - b.seq)
    .map((line): LineRow => {
      const sized = line.sizes.filter((entry) => entry.size !== null && entry.quantity > 0)
      const run = sized.length > 0 ? sized.map((entry) => `${entry.size} × ${entry.quantity}`).join(' · ') : null
      return {
        id: line.id,
        seq: line.seq,
        model: { kind: 'RANGE', value: `style:${line.styleId}`, words: line.style ? `${line.style.code} ${line.style.name}`.trim() : (line.description ?? null), styleId: line.styleId, garmentType: null, fixed: true },
        // owr-b-83 (F16, W1; prototype rec.js:372): Material is the line's LEATHER (the order read's `material`, the ONE reader), read only —
        // never its colourway; none: "Not decided yet".
        material: { how: 'NONE', words: line.material?.name ?? null, value: '', options: [], topic: null, leather: line.material?.name ?? null },
        sizes: { mode: line.kind === 'MADE_TO_MEASURE' ? 'MTM' : run ? 'SIZES' : 'TOTAL', run, people: 0 },
        pieces: { count: line.quantity, typed: false },
        own: Object.fromEntries(Object.entries(own.values[line.id] ?? {}).map(([columnId, value]) => [columnId, value.value])),
        ownVersions: Object.fromEntries(Object.entries(own.values[line.id] ?? {}).map(([columnId, value]) => [columnId, value.version])),
      }
    })
}

/**
 * When the Lines tab draws the ONE table (its read face) instead of today's editor: the order left the factory (shipped, delivered,
 * closed) or was cancelled — "It left the factory. A change now is a return." — or the reader may not change lines (the designer
 * reads and attaches a mockup; a reader). Everyone who may change a confirmed order keeps today's editor (the save bar, Review and
 * save with its ONE tick "Ask the customer to accept the new order").
 */
export function oneTableModeOf(order: Pick<Order, 'status'>, writes: boolean): LinesMode | null {
  if (isShippedInFull(order) || isFinal(order)) return 'shipped'
  return writes ? null : 'confirmed'
}
