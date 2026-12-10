/**
 * Outbound › Pick lists — the header scan box's scope (P1 §2d, board O11: "Scan order, tracking, SKU or batch"). It reads
 * no API: it matches the rows this page already read (order number, SKU, bin, batch code), one hit per order, at most 4;
 * a hit opens the order popup over the pick list. From 3 characters the list ends in "Filter the pick list by “q”",
 * which puts the words in the page's search. A tracking number cannot match here: a shipment on the pick list has no
 * label yet. When ov2/pick-batches adds `pickScan` to `_lib/scan.ts` (with the batch page), this file moves there.
 */
import { SCAN_FILTER_MIN_CHARS, SCAN_MAX_HITS, SCAN_MIN_CHARS, type ScanHit, type ScanHrefFor, type ScanScope } from '../_lib/scan'
import type { PickLine } from './pickModel'

export const PICK_SCAN_NONE = 'No order, SKU, bin or batch on this list matches'
export const pickFilterWords = (q: string) => `Filter the pick list by “${q.trim()}”`

export interface PickScanDeps {
  /** The rows on screen now (the tab's whole list, before the search). */
  lines(): readonly PickLine[]
  /** Put the words in the page's search. */
  setQuery(q: string): void
  hrefFor: ScanHrefFor
}

/** The hits for these words: order number first, then SKU / bin, then batch code. */
export function pickScanHits(q: string, lines: readonly PickLine[], hrefFor: ScanHrefFor): ScanHit[] {
  const words = q.trim().toLowerCase()
  if (words.length < SCAN_MIN_CHARS) return []
  const byOrder: ScanHit[] = []
  const byItem: ScanHit[] = []
  const byBatch: ScanHit[] = []
  for (const line of lines) {
    const itemHit = line.sku.toLowerCase().includes(words) || (line.bin ?? '').toLowerCase().includes(words)
    for (const s of line.shipments) {
      if (!s.orderId) continue
      const hit = (desc: string): ScanHit => ({ key: s.orderId!, name: `Order ${s.orderRef}`, desc, href: hrefFor(s.orderId!) })
      if (s.orderRef.toLowerCase().includes(words)) byOrder.push(hit(`${s.sub ? `${s.sub} · ` : ''}opens the order`))
      else if (itemHit) byItem.push(hit(`Has ${line.sku} × ${s.quantity}${line.bin ? ` at ${line.bin}` : ''} · opens the order`))
      else if (s.batch && s.batch.code.toLowerCase().includes(words)) byBatch.push(hit(`In batch ${s.batch.code} · opens the order`))
    }
  }
  const seen = new Set<string>()
  const out: ScanHit[] = []
  for (const h of [...byOrder, ...byItem, ...byBatch]) {
    if (out.length >= SCAN_MAX_HITS) break
    if (seen.has(h.key)) continue
    seen.add(h.key)
    out.push(h)
  }
  return out
}

export function pickScan({ lines, setQuery, hrefFor }: PickScanDeps): ScanScope {
  return {
    minChars: SCAN_MIN_CHARS,
    none: PICK_SCAN_NONE,
    async find(q, signal) {
      if (signal.aborted) throw new DOMException('aborted', 'AbortError')
      return pickScanHits(q, lines(), hrefFor)
    },
    filter(q) {
      const words = q.trim()
      return words.length >= SCAN_FILTER_MIN_CHARS ? { label: pickFilterWords(words), run: () => setQuery(words) } : null
    },
  }
}
