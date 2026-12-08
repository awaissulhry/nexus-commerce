/**
 * EXP-1 — `buildCatalogWorkbook`'s optional `withheld` (the money columns an export's creator may not see).
 * Without it the workbook is exactly as before: the same columns in the same order on every sheet.
 */
import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { buildCatalogWorkbook } from '../workbook.service'
import { MASTER_FIELDS } from '../registry/master-fields'

const mockPrisma = {
  product: { findMany: async () => [{ sku: 'A', parent: null, costPrice: 12.5, minMargin: 20 }] },
  channelListing: {
    findMany: async (args: { distinct?: unknown }) =>
      args?.distinct ? [{ marketplace: 'IT' }] : [{ channel: 'AMAZON', marketplace: 'IT', estimatedFbaFee: 3, product: { sku: 'A' } }],
  },
  marketplace: { findMany: async () => [] },
}

const base = { channels: ['AMAZON' as const], snapshotId: 's', exportedAt: '2026-12-08' }

async function headers(bytes: Uint8Array): Promise<Record<string, string[]>> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(Buffer.from(bytes))
  const out: Record<string, string[]> = {}
  for (const ws of wb.worksheets) {
    const row: string[] = []
    ws.getRow(1).eachCell({ includeEmpty: false }, (cell) => row.push(String(cell.value)))
    out[ws.name] = row
  }
  return out
}

describe('buildCatalogWorkbook — withheld', () => {
  it('without it (or with an empty set) every sheet has exactly the registry columns, in order', async () => {
    const plain = await headers((await buildCatalogWorkbook(mockPrisma, base)).bytes)
    const empty = await headers((await buildCatalogWorkbook(mockPrisma, { ...base, withheld: new Set() })).bytes)
    expect(empty).toEqual(plain)
    expect(plain.Products).toEqual(['Action', ...MASTER_FIELDS.map((f) => f.id)])
    expect(plain.Amazon).toEqual(expect.arrayContaining(['fba_fee@IT', 'referral_pct@IT']))
  })

  it('with it, the fields reading those columns leave every sheet and the rest keep their order', async () => {
    const withheld = new Set(['costPrice', 'minMargin', 'estimatedFbaFee', 'referralFeePercent'])
    const plain = await headers((await buildCatalogWorkbook(mockPrisma, base)).bytes)
    const lean = await headers((await buildCatalogWorkbook(mockPrisma, { ...base, withheld })).bytes)
    expect(lean.Products).toEqual(plain.Products.filter((h) => h !== 'cost_price' && h !== 'min_margin'))
    expect(lean.Amazon).toEqual(plain.Amazon.filter((h) => h !== 'fba_fee@IT' && h !== 'referral_pct@IT'))
    expect(Object.keys(lean)).toEqual(Object.keys(plain))
  })
})
