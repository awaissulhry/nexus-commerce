import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import { mapEbayWorkbook, readEbayWorkbook, type EbayWorkbookTarget } from './catalog-ebay-workbook.js'
import { ebaySpecFromCache } from './channel-specs/ebay.js'
import { readCatalogWorkbook, writeCatalogWorkbook } from './catalog-workbook.js'

const parents = ['GALE-JACKET', 'IT-GALE-JACKET', 'GALE-JACKET-ALT1', 'GALE-JACKET-ALT2', 'GALE-JACKET-ALT3']
const ids = ['938554736087', '913270132587', '949285812839', '910932382515', '950640873955']
const sizes = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL']
const variants = ['BLACK', 'YELLOW'].flatMap(color => sizes.map(size => `GALE-JACKET-${color}-MEN-${size}`))
const headers = ['SKU', 'Action', 'Parent/Child', 'Parent SKU', 'Item ID', 'Listing ID', 'Title', 'Category ID', 'Shared-SKU (Trading API)', 'Weight', 'Wt Unit', 'Price (€)', 'Qty', 'Materiale (Material) ○', 'Caratteristiche (Features)', 'Stagione (Season)', 'Image 1', 'Image 2', 'Description']
const spec = ebaySpecFromCache({ marketplace: 'IT', categoryId: '177104', aspects: [
  { id: 'aspect_Material', label: 'Materiale', localizedName: 'Materiale', englishName: 'Material', cardinality: 'SINGLE' },
  { id: 'aspect_Features', label: 'Caratteristiche', localizedName: 'Caratteristiche', englishName: 'Features', cardinality: 'MULTI' },
  { id: 'aspect_Season', label: 'Stagione', localizedName: 'Stagione', englishName: 'Season', kind: 'enum', enumMode: 'strict', options: ['Tutte le stagione'] },
] })
const specs = new Map([['177104', spec]])
function fixture() {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('ebay_it'), targets: EbayWorkbookTarget[] = []
  sheet.addRow(headers)
  parents.forEach((parent, i) => {
    ;[parent, ...variants].forEach((sku, j) => {
      const isParent = j === 0, id = `listing-${i}-${j}`
      sheet.addRow([sku, '', isParent ? 'parent' : 'child', isParent ? '' : parent, ids[i], '', `Title ${i}`, '177104', '1', '0', 'KILOGRAM', '105', '0', 'Poliestere, Nylon', 'Ventilato, Impermeabile', '', '', '', ''])
      targets.push({ id, sku: isParent ? parents[0] : sku, parentSku: parents[0], sourceParentSku: parent, isParent, itemId: ids[i], accountId: 'seller-a', marketplace: 'IT', aliasKey: i ? `alias-${i}` : '', version: 4 })
    })
  })
  return { book, sheet, targets }
}
function parse(input = fixture()) { return mapEbayWorkbook(readEbayWorkbook(input.book)!, input.targets, specs) }
function set(sheet: ExcelJS.Worksheet, row: number, header: string, value: ExcelJS.CellValue) { sheet.getCell(row, headers.indexOf(header) + 1).value = value }

describe('legacy eBay workbook import identities and values', () => {
  it('keeps all five listings and 100 repeated variants independent under one canonical family', () => {
    const result = parse()
    expect(result.issues).toEqual([])
    const titles = result.rows.filter(r => r.field === 'title')
    expect(titles).toHaveLength(105)
    expect(new Set(titles.map(r => `${r.aliasKey}:${r.sku}`)).size).toBe(105)
    expect(new Set(titles.map(r => r.sku)).size).toBe(21)
    expect(titles.filter(r => r.sku === parents[0]).map(r => r.value)).toEqual(parents.map((_, i) => `Title ${i}`))
    expect(result.rows.every(r => r.entity !== 'Products' && r.accountId === 'seller-a' && r.version === 4)).toBe(true)
  })
  it('preserves false, zero, scalar commas, schema lists, blank omissions and ordered images', () => {
    const input = fixture()
    set(input.sheet, 2, 'Shared-SKU (Trading API)', '0')
    set(input.sheet, 2, 'Image 1', 'https://example.com/1.jpg')
    set(input.sheet, 2, 'Image 2', 'https://example.com/2.jpg')
    const result = parse(input), rows = result.rows.filter(r => r.row === 2)
    expect(result.issues).toEqual([])
    // Wave 2 — the Shared-SKU switch is not imported (Publish does not use it); its reason is the exclusion.
    expect(rows.some(r => r.field === 'sharedSkuListing')).toBe(false)
    expect(result.exclusions.find(e => e.row === 2 && e.field === 'Shared-SKU (Trading API)')?.message).toMatch(/^Publish here does not use this\./)
    expect(rows.find(r => r.field === 'packageWeight')?.value).toEqual({ value: 0, unit: 'KILOGRAM' })
    expect(rows.find(r => r.field === 'material')?.value).toBe('Poliestere, Nylon')
    expect(rows.find(r => r.field === 'features')?.value).toEqual(['Ventilato', 'Impermeabile'])
    expect(rows.find(r => r.field === 'imageUrls')?.value).toEqual(['https://example.com/1.jpg', 'https://example.com/2.jpg'])
    expect(result.rows.some(r => ['quantity', 'description'].includes(r.field))).toBe(false)
    // CFI Q2a — a variation's price is imported (record-only door); a multi-variation parent has none; quantity never.
    expect(result.rows.filter(r => r.field === 'price')).toHaveLength(100)
    expect(result.exclusions.filter(r => r.field === 'Price (€)')).toHaveLength(5)
    expect(result.exclusions.filter(r => r.field === 'Qty')).toHaveLength(105)
  })
  it('🔴 a price of "1.200" is asked, never 1.20', () => {
    const input = fixture()
    set(input.sheet, 3, 'Price (€)', '1.200')
    const result = parse(input)
    expect(result.rows.some(r => r.row === 3 && r.field === 'price')).toBe(false)
    expect(result.issues.filter(i => i.row === 3).map(i => i.message)).toEqual(['1.200 can be 1200 or 1,2. Type 1200 or 1,2.'])
  })
  it('names a custom specific without the header\'s marks or its "(English name)"', () => {
    const input = fixture(), col = headers.length + 1
    input.sheet.getCell(1, col).value = 'Colore esterno (Outer colour) ⚠'
    input.sheet.getCell(2, col).value = 'Nero'
    const result = parse(input)
    expect(result.rows.find(r => r.row === 2 && r.field.startsWith('itemSpecifics.'))?.field).toBe('itemSpecifics.Colore esterno')
  })
  it.each(['wrong item', 'wrong parent', 'wrong listing', 'missing target', 'ambiguous account'])('refuses %s without falling back to the primary listing', kind => {
    const input = fixture()
    if (kind === 'wrong item') set(input.sheet, 24, 'Item ID', ids[0])
    if (kind === 'wrong parent') set(input.sheet, 24, 'Parent SKU', parents[0])
    if (kind === 'wrong listing') set(input.sheet, 24, 'Listing ID', input.targets[1].id)
    if (kind === 'missing target') input.targets = input.targets.filter(t => !t.aliasKey)
    if (kind === 'ambiguous account') input.targets.push({ ...input.targets[22], id: 'other-account-listing', accountId: 'seller-b' })
    const result = parse(input)
    expect(result.issues.length).toBeGreaterThan(0)
    expect(result.rows.filter(r => r.row === 24)).toEqual([])
  })
  it('blocks duplicate records, orphans and a parent row that claims a parent', () => {
    const input = fixture()
    input.sheet.addRow(input.sheet.getRow(3).values)
    set(input.sheet, 4, 'Parent SKU', 'MISSING')
    set(input.sheet, 44, 'Parent SKU', 'GALE-JACKET')
    const result = parse(input)
    expect(result.issues.some(i => i.message.includes('Duplicate'))).toBe(true)
    expect(result.issues.some(i => i.row === 4)).toBe(true)
    expect(result.issues.some(i => i.row === 44)).toBe(true)
  })
  it('rejects a child category that differs from its eBay parent', () => {
    const input = fixture(); set(input.sheet, 3, 'Category ID', '123456')
    const result = parse(input)
    expect(result.issues).toEqual([expect.objectContaining({ row: 3, field: 'Category ID' })])
    expect(result.rows.some(r => r.row === 3)).toBe(false)
  })
  it('refuses an unconfirmed delete, an unknown column and a broken value with source addresses', () => {
    const input = fixture()
    set(input.sheet, 2, 'Action', 'end')
    set(input.sheet, 3, 'Title', 'T'.repeat(81))
    input.sheet.getCell(1, headers.length + 1).value = 'Unknown column'
    input.sheet.getCell(4, headers.length + 1).value = 'x'
    const result = parse(input)
    expect(result.issues.map(i => i.field)).toEqual(['presence', 'Title'])
    expect(result.issues[1]).toMatchObject({ row: 3, message: 'Use at most 80 characters', source: { sheet: 'ebay_it', column: 'G' } })
    expect(result.rows.some(r => r.row === 2)).toBe(false)
    // A column eBay's category does not declare is the seller's own item specific, kept with a warning.
    expect(result.rows.find(r => r.row === 4 && r.field === 'itemSpecifics.Unknown column')?.value).toBe('x')
  })
  // Wave 2 (2026-10-05) — a column Publish fixes or does not use is read-only on the sheet, and a file cannot set it either:
  // each populated cell is excluded with the column's reason (the ledger still accounts for every cell).
  it('does not import Duration, Handling Days or the Shared-SKU switch: each cell is excluded with its reason', () => {
    const input = fixture(), col = headers.length + 1
    input.sheet.getCell(1, col).value = 'Duration'
    input.sheet.getCell(1, col + 1).value = 'Handling Days'
    input.sheet.getCell(2, col).value = 'Days_7'
    input.sheet.getCell(2, col + 1).value = '3'
    const result = parse(input)
    expect(result.issues).toEqual([])
    expect(result.rows.filter(r => ['listingDuration', 'handlingTime', 'sharedSkuListing'].includes(r.field))).toEqual([])
    const reason = (field: string) => result.exclusions.find(e => e.row === 2 && e.field === field)?.message
    expect(reason('Duration')).toBe('eBay fixed-price listings run until cancelled. Publish always sends GTC. Not imported. File value: Days_7')
    expect(reason('Handling Days')).toBe('eBay takes the handling time from the listing\'s shipping policy. Change it in that policy on eBay. Not imported. File value: 3')
    expect(reason('Shared-SKU (Trading API)')).toBe('Publish here does not use this. It only steered the old eBay flat-file page. To sell the same SKUs on another eBay listing, add a listing alias. Not imported. File value: 1')
    expect(result.ledger.filter(e => e.row === 2 && ['Duration', 'Handling Days', 'Shared-SKU (Trading API)'].includes(e.header)).map(e => e.outcome)).toEqual(['excluded', 'excluded', 'excluded'])
  })
  it('refuses formulas, error cells, duplicate headers and extra worksheets', () => {
    for (const value of [{ formula: '1+1', result: 2 }, { error: '#REF!' }] as ExcelJS.CellValue[]) {
      const input = fixture(); set(input.sheet, 2, 'Title', value)
      expect(() => readEbayWorkbook(input.book)).toThrow('verified values')
    }
    const duplicate = fixture(); duplicate.sheet.getCell('B1').value = 'SKU'
    expect(() => readEbayWorkbook(duplicate.book)).toThrow('unique')
    const extra = fixture(); extra.book.addWorksheet('Hidden data')
    expect(() => readEbayWorkbook(extra.book)).toThrow('one eBay marketplace')
  })
  it('retains aliases and typed fields through the canonical product workbook round trip', async () => {
    const mapped = parse(), book = new ExcelJS.Workbook()
    const data = parents.map((_, i) => ({ sheet: `eBay listing ${i + 1}`, entity: 'Overrides' as const, channel: 'EBAY', accountId: 'seller-a', marketplace: 'IT', locale: '', category: '177104',
      fields: [{ field: 'title', label: 'Title', type: 'text' }, { field: 'features', label: 'Features', type: 'list' }, { field: 'packageWeight', label: 'Weight', type: 'measure' }],
      rows: mapped.rows.filter(r => r.aliasKey === (i ? `alias-${i}` : '') && ['title', 'features', 'packageWeight'].includes(r.field)),
    }))
    await book.xlsx.load(await writeCatalogWorkbook(data) as never)
    const result = readCatalogWorkbook(book)!
    expect(result.issues).toEqual([])
    expect(result.rows.filter(r => r.entity === 'Overrides')).toHaveLength(315)
    expect(result.rows.filter(r => r.entity === 'Listings' && r.field === 'categoryId')).toHaveLength(105)
    expect(new Set(result.rows.map(r => `${r.aliasKey}:${r.sku}`)).size).toBe(105)
    expect(result.rows.find(r => r.aliasKey === 'alias-4' && r.field === 'title')?.value).toBe('Title 4')
  })
})
