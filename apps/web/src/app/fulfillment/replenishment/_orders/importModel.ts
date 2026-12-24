/** Purchase orders — a file with several orders: plain heads ("Order, Supplier, SKU, Quantity") to the ones the server reads. Pure. */
export interface ImportLine { sku: string; quantityOrdered: number; unitCostCents: number; error?: string }
export interface ImportGroup { groupKey: string; supplierName: string | null; supplierId: string | null; expectedDeliveryDate: string | null; currencyCode: string; lines: ImportLine[]; groupErrors: string[] }
export interface ImportPreview { groups: ImportGroup[]; totalRows: number; rejectedRows: number }

const HEADS: Array<[string, RegExp]> = [
  ['groupKey', /^(group ?key|order|order ?(no|number)|purchase ?order|po|po ?number|ordine)$/i], ['supplierName', /^(supplier|supplier ?name|fornitore)$/i], ['supplierId', /^supplier ?id$/i], ['warehouseCode', /^(warehouse|warehouse ?code|magazzino)$/i],
  ['expectedDeliveryDate', /^(expected ?delivery ?date|date|day|due|we want it by|consegna)$/i], ['currencyCode', /^(currency|currency ?code|valuta)$/i], ['sku', /^(sku|item|article|codice|articolo)$/i], ['supplierSku', /^(supplier ?sku|their ?number)$/i],
  ['quantityOrdered', /^(quantity ?ordered|quantity|qty|pieces|pezzi|quantit[aà])$/i], ['unitCostCents', /^unit ?cost ?cents$/i], ['cost', /^(cost|cost ?each|unit ?cost|price|prezzo|costo)$/i], ['lineNote', /^(line ?note|note|nota)$/i],
]
const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

/** The file as the server's CSV. A price in euro becomes cents; an order without a number of its own is one for each supplier. */
export function toServerCsv(sheet: ReadonlyArray<ReadonlyArray<string>>, cents: (text: string) => number | null | undefined): { csv: string; problem: string | null } {
  const at = sheet.slice(0, 20).findIndex((r) => { const names = r.map((c) => HEADS.find(([, re]) => re.test(c.trim()))?.[0]); return names.includes('sku') && names.includes('quantityOrdered') })
  if (at < 0) return { csv: '', problem: 'The file needs a head with "SKU" and "Quantity". Add "Supplier" and "Order" to make several orders.' }
  const names = sheet[at].map((c) => HEADS.find(([, re]) => re.test(c.trim()))?.[0] ?? null)
  const keep = names.flatMap((n, i) => (n && n !== 'cost' && names.indexOf(n) === i ? [{ n, i }] : []))
  const cost = names.includes('unitCostCents') ? -1 : names.indexOf('cost')
  const group = names.indexOf('groupKey'); const supplier = names.indexOf('supplierName')
  const head = [...(group < 0 ? ['groupKey'] : []), ...keep.map((k) => k.n), ...(cost >= 0 ? ['unitCostCents'] : [])]
  const rows = sheet.slice(at + 1).filter((r) => r.some((c) => c.trim())).map((r) => [
    ...(group < 0 ? [supplier >= 0 ? (r[supplier] ?? '').trim() || 'Order 1' : 'Order 1'] : []), ...keep.map((k) => (r[k.i] ?? '').trim()), ...(cost >= 0 ? [String(cents((r[cost] ?? '').replace(/[^\d.,-]/g, '')) ?? 0)] : []),
  ])
  return rows.length ? { csv: [head, ...rows].map((r) => r.map(cell).join(',')).join('\n'), problem: null } : { csv: '', problem: 'The file has a head, but no lines.' }
}
export const goodLines = (g: ImportGroup) => g.lines.filter((l) => !l.error)
export const canMake = (p: ImportPreview) => p.groups.filter((g) => goodLines(g).length > 0)
/** The server's words, in plain ones. */
export const problemWords = (text: string) => text.replace(/PO will be created without a supplier\./, 'the order is made without a supplier.').replace('sku required', 'no SKU').replace('quantityOrdered must be ≥ 1', 'no number of pieces').replace(/Invalid expectedDeliveryDate/, 'This is not a day:').replace(/Unknown warehouse code/, 'Warehouse not known:').replace(/Unknown supplier/, 'Supplier not known:')
export const SAMPLE = 'Order,Supplier,SKU,Quantity,Cost,Currency,Date,Note\n1,Supplier A,SKU-001,50,12.00,EUR,2027-03-15,One size per carton\n1,Supplier A,SKU-002,30,15.00,EUR,2027-03-15,\n2,Supplier B,SKU-010,100,22.00,USD,2027-04-01,'
