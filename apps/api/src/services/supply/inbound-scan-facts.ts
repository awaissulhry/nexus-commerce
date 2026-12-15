/**
 * IB-8 — two facts the Receive desk and the phone need next to a line (boards I24, I45):
 *
 *   barcodeProducts(code)   the products whose EAN or UPC is exactly this code (a barcode scan finds its line like a SKU)
 *   caseSizes(productIds)   units per case of each product (`ProductCaseSize`): the FBA case-pack template first, then
 *                           the size saved last. No size → no entry (the screen holds "+1 case" with the reason).
 *
 * InboundShipmentItem.productId has no Prisma relation to Product, so both are plain reads by id or code.
 */
import prisma from '../../db.js'

export type ScanMatch = 'sku' | 'ean' | 'upc'

/** Products whose EAN or UPC equals the code (exact, trimmed). */
export async function barcodeProducts(code: string): Promise<Map<string, Exclude<ScanMatch, 'sku'>>> {
  const c = code.trim()
  if (!c) return new Map()
  const rows = await prisma.product.findMany({ where: { OR: [{ ean: c }, { upc: c }] }, select: { id: true, ean: true, upc: true } })
  return new Map(rows.map((r) => [r.id, r.ean === c ? 'ean' : 'upc'] as const))
}

/** productId → units per case. One query for any number of lines. */
export async function caseSizes(productIds: ReadonlyArray<string | null | undefined>): Promise<Map<string, number>> {
  const ids = Array.from(new Set(productIds.filter((x): x is string => typeof x === 'string' && x.length > 0)))
  if (!ids.length) return new Map()
  const rows = await prisma.productCaseSize.findMany({
    where: { productId: { in: ids }, unitsPerCase: { gt: 0 } },
    select: { productId: true, unitsPerCase: true },
    orderBy: [{ fbaTemplate: 'desc' }, { updatedAt: 'desc' }],
  })
  const out = new Map<string, number>()
  for (const r of rows) if (!out.has(r.productId)) out.set(r.productId, r.unitsPerCase)
  return out
}
