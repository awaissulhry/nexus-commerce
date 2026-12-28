import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * IM.3.5 — import/export file builders for the stock wizard.
 *
 * Round-trip contract: header names are chosen so a re-upload auto-maps
 * (`sku` → identifier, `quantity` → quantity, `channel`/`marketplace` pass
 * through); informational columns (name, ean, error, matched_sku, applied,
 * reserved, available) stay unmapped on import and are ignored. XLSX
 * identifier/EAN columns are text-typed ('@') so Excel cannot strip leading
 * zeros or scientific-notate barcodes.
 */
import ExcelJS from 'exceljs'
import prisma from '../db.js'
import type { ApplyResult } from './stock-import.service.js'

export function csvEscape(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  return [headers.join(','), ...rows.map((r) => r.map(csvEscape).join(','))].join('\r\n') + '\r\n'
}

export async function buildXlsx(headers: string[], rows: unknown[][], textCols: number[] = []): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('rows')
  ws.addRow(headers)
  ws.getRow(1).font = { bold: true }
  for (const col of textCols) ws.getColumn(col + 1).numFmt = '@'
  for (const r of rows) {
    ws.addRow(r.map((v, i) => (textCols.includes(i) && v != null ? String(v) : v)))
  }
  headers.forEach((h, i) => {
    const maxLen = Math.max(h.length, ...rows.slice(0, 200).map((r) => String(r[i] ?? '').length))
    ws.getColumn(i + 1).width = Math.min(60, Math.max(10, maxLen + 2))
  })
  const buf = await wb.xlsx.writeBuffer()
  return Buffer.from(buf as ArrayBuffer)
}

/** Per-row results of a finished import as a fix-and-reupload file. */
export async function buildJobResultsExport(jobId: string, scope: 'failed' | 'all') {
  const job = await prisma.stockImportJob.findUnique({ where: { id: jobId } })
  if (!job) return null
  const results = ((job.results as ApplyResult['results'] | null) ?? []).filter((r) =>
    scope === 'all' ? true : !r.applied,
  )
  return {
    job,
    headers: ['sku', 'quantity', 'channel', 'marketplace', 'error', 'matched_sku', 'applied'],
    textCols: [0],
    rows: results.map((r) => [
      r.raw,
      r.quantity ?? '',
      r.channel ?? '',
      r.marketplace ?? '',
      r.error ?? '',
      r.sku ?? '',
      r.applied ? 'yes' : 'no',
    ]),
  }
}

/**
 * Current stock at a location as an import-ready file (export → edit in
 * Excel → re-import with mode SET). Every non-parent product appears, with
 * 0 for products that have no level row yet.
 */
/** SC.4 — pure: dominant sync-control state across a product's FBM listings.
 *  Paused wins (any), then Pinned (any), then Follow (all follow), 'Mixed'
 *  otherwise; empty when the product has no FBM listings. */
export function summarizeControlState(
  listings: Array<{ followMasterQuantity: boolean; syncPaused: boolean }>,
): { follow: string; } {
  if (listings.length === 0) return { follow: '' }
  if (listings.some((l) => l.syncPaused)) return { follow: 'Paused' }
  const pinned = listings.filter((l) => !l.followMasterQuantity).length
  if (pinned === listings.length) return { follow: 'Pinned' }
  if (pinned > 0) return { follow: 'Mixed' }
  return { follow: 'Follow' }
}

/** Every product that holds its own stock, with how its own listings follow it: the rows of both stock files. */
async function exportedProducts() {
  const products = await prisma.product.findMany({
    where: { deletedAt: null, isParent: false },
    select: { id: true, sku: true, name: true, ean: true },
    orderBy: { sku: 'asc' },
  })
  // SC.4 — control-state columns so an exported sheet is a faithful snapshot
  // that round-trips through the import's follow/buffer columns.
  const controlListings = await prisma.channelListing.findMany({
    where: {
      productId: { in: products.map((p) => p.id) },
      listingStatus: { notIn: ['ENDED', 'REMOVED'] },
      OR: [{ fulfillmentMethod: 'FBM' }, { fulfillmentMethod: null, product: { fulfillmentMethod: { not: 'FBA' } } }],
    },
    select: { productId: true, followMasterQuantity: true, syncPaused: true, stockBuffer: true },
  })
  const ctrlByProduct = new Map<string, Array<{ followMasterQuantity: boolean; syncPaused: boolean; stockBuffer: number }>>()
  for (const cl of controlListings) {
    const arr = ctrlByProduct.get(cl.productId) ?? []
    arr.push({ followMasterQuantity: cl.followMasterQuantity, syncPaused: cl.syncPaused, stockBuffer: cl.stockBuffer ?? 0 })
    ctrlByProduct.set(cl.productId, arr)
  }
  return products.map((p) => {
    const ctrl = ctrlByProduct.get(p.id) ?? []
    return { ...p, follow: summarizeControlState(ctrl).follow, buffer: ctrl.reduce((mx, c) => Math.max(mx, c.stockBuffer), 0) }
  })
}

export async function buildStockExport(locationCode: string) {
  const location = await prisma.stockLocation.findUnique({
    where: { workspace_code: workspaceKey({ code: locationCode }) },
    select: { id: true, type: true },
  })
  if (!location) return null
  const [products, levels] = await Promise.all([
    exportedProducts(),
    prisma.stockLevel.findMany({
      where: { locationId: location.id, variationId: null },
      select: { productId: true, quantity: true, reserved: true, available: true },
    }),
  ])
  const byProduct = new Map(levels.map((l) => [l.productId, l] as const))
  return {
    headers: ['sku', 'quantity', 'name', 'ean', 'reserved', 'available', 'follow', 'buffer'],
    textCols: [0, 3, 6],
    rows: products.map((p) => {
      const l = byProduct.get(p.id)
      return [p.sku, l?.quantity ?? 0, p.name, p.ean ?? '', l?.reserved ?? 0, l?.available ?? 0, p.follow, p.buffer]
    }),
  }
}

/**
 * One file with every own warehouse beside each other: one line per product, its sums first, then three columns per warehouse. For
 * reading, not for the import: a file is imported into ONE location, so no column here is called "quantity".
 * Amazon FBA and Shopify are not in it, as in the file of one location: their numbers are Amazon's and Shopify's.
 */
export async function buildAllStockExport() {
  const places = await prisma.stockLocation.findMany({ where: { type: 'WAREHOUSE', isActive: true }, select: { id: true, code: true }, orderBy: { code: 'asc' } })
  const [products, levels] = await Promise.all([
    exportedProducts(),
    prisma.stockLevel.findMany({
      where: { locationId: { in: places.map((l) => l.id) }, variationId: null },
      select: { productId: true, locationId: true, quantity: true, reserved: true, available: true },
    }),
  ])
  const at = new Map(levels.map((l) => [`${l.productId} ${l.locationId}`, l] as const))
  return {
    headers: ['sku', 'name', 'ean', 'on hand (all)', 'reserved (all)', 'available (all)',
      ...places.flatMap((l) => [`${l.code} on hand`, `${l.code} reserved`, `${l.code} available`]), 'follow', 'buffer'],
    textCols: [0, 2],
    rows: products.map((p) => {
      const mine = places.map((l) => at.get(`${p.id} ${l.id}`) ?? { quantity: 0, reserved: 0, available: 0 })
      const sum = (of: 'quantity' | 'reserved' | 'available') => mine.reduce((t, l) => t + l[of], 0)
      return [p.sku, p.name, p.ean ?? '', sum('quantity'), sum('reserved'), sum('available'), ...mine.flatMap((l) => [l.quantity, l.reserved, l.available]), p.follow, p.buffer]
    }),
  }
}
