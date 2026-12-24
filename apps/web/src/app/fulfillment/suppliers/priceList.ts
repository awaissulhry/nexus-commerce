/** Suppliers — reads a pasted price list (CSV with a header row). Pure. */
export interface PriceListRow {
  supplierName?: string
  sku?: string
  supplierSku?: string
  costEur?: string
  costCents?: string
  currencyCode?: string
  moq?: string
  casePack?: string
  leadTimeDaysOverride?: string
  productionTimeDaysOverride?: string
  productionUnitsPerDayOverride?: string
  shippingTimeDaysOverride?: string
  isPrimary?: boolean
}

/** A price list as text → its rows. `supplierName` names the supplier of a row: the server gives the row to them. */
export function parsePriceList(text: string): PriceListRow[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return []
  const splitLine = (line: string): string[] => {
    const out: string[] = []
    let cur = ''
    let inQ = false
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (c === '"') {
        if (inQ && line[i + 1] === '"') {
          cur += '"'
          i++
        } else inQ = !inQ
      } else if (c === ',' && !inQ) {
        out.push(cur)
        cur = ''
      } else cur += c
    }
    out.push(cur)
    return out.map((s) => s.trim())
  }
  const headers = splitLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, ''))
  const norm: Record<string, keyof PriceListRow> = {
    sku: 'sku',
    suppliersku: 'supplierSku',
    suppliername: 'supplierName',
    supplier: 'supplierName',
    cost: 'costEur',
    costeur: 'costEur',
    costcents: 'costCents',
    currency: 'currencyCode',
    currencycode: 'currencyCode',
    moq: 'moq',
    casepack: 'casePack',
    leadtime: 'leadTimeDaysOverride',
    leadtimedaysoverride: 'leadTimeDaysOverride',
    // S2 — production + shipping time columns.
    productiontime: 'productionTimeDaysOverride',
    productiondays: 'productionTimeDaysOverride',
    productionrate: 'productionUnitsPerDayOverride',
    unitsperday: 'productionUnitsPerDayOverride',
    shippingtime: 'shippingTimeDaysOverride',
    shippingdays: 'shippingTimeDaysOverride',
    primary: 'isPrimary',
    isprimary: 'isPrimary',
  }
  const rows: PriceListRow[] = []
  for (let i = 1; i < lines.length; i++) {
    const cells = splitLine(lines[i])
    const row: PriceListRow = {}
    headers.forEach((h, idx) => {
      const key = norm[h]
      if (!key) return
      const v = cells[idx] ?? ''
      if (key === 'isPrimary') row.isPrimary = /^(1|true|yes|y)$/i.test(v)
      else (row as any)[key] = v
    })
    if (row.sku) rows.push(row)
  }
  return rows
}
