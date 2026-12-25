import { describe, expect, it } from 'vitest'
import type { RawCell } from '../../imports/cells'
import { mapHeaders } from '../../imports/headers'
import type { FileSheet } from '../../imports/importer'
import { STYLE_CODE } from '../styles/rules'
import { commerceStylesImporter, sizeInScale, type ScaleFact } from './importer'
import { ONE_SIZE_SCALE } from '../../sales/other-products/rules'
import { NO_COLOUR, NO_COLOUR_CODE, ONE_SIZE, sameSizeKey, styleCodeFrom } from './shop-file'

/** The files Nexus Commerce writes today (its own headers, read from its export code on 24 December 2026), with made-up products. */
const sheet = (headers: string[], ...rows: RawCell[][]): FileSheet => ({ headers, rows: rows.map((cells, index) => ({ rowNumber: index + 2, cells })) })
const shape = commerceStylesImporter.file!.shape
/** The rows as the importer reads them: by its own columns, the empty ones left out. */
const read = (of: FileSheet) => {
  const made = shape(of)
  expect(made.issues ?? []).toEqual([])
  const mapping = mapHeaders(commerceStylesImporter.columns, made.headers)
  expect(mapping.issues).toEqual([])
  // The list of sizes that a product's first row carries has its own test below.
  return made.rows.map((row) => Object.fromEntries(mapping.columns.flatMap(({ index, column }) => (row.cells[index] === null || column === 'sizeList' ? [] : [[column, row.cells[index]]]))))
}

// Products › Import & export › Export existing products: words, then keys, and an action beside each field.
const WORDS = ['SKU', 'version', 'Family code', 'Action · Family code', 'Parent SKU', 'Action · Parent SKU', 'Name', 'Action · Name', 'Product type', 'Action · Product type', 'Brand', 'Action · Brand', 'Colore', 'Action · Colore', 'EAN', 'Action · EAN', 'GTIN', 'Action · GTIN', 'Taglia', 'Action · Taglia', 'UPC', 'Action · UPC']
const KEYS = ['sku', 'version', 'family', 'action:family', 'parentSku', 'action:parentSku', 'name', 'action:name', 'productType', 'action:productType', 'brand', 'action:brand', 'color', 'action:color', 'ean', 'action:ean', 'gtin', 'action:gtin', 'size', 'action:size', 'upc', 'action:upc']
interface Product { sku: string; parent?: string; name?: string; type?: string; color?: string; ean?: string; gtin?: string; size?: string; upc?: string; family?: string }
const row = (p: Product): RawCell[] => [p.sku, 3, p.family ?? null, 'SET', p.parent ?? null, 'SET', p.name ?? null, 'SET', p.type ?? null, 'INHERIT', p.parent ? null : 'Seed Shop', 'SET', p.color ?? null, 'SET', p.ean ?? null, 'SET', p.gtin ?? null, 'INHERIT', p.size ?? null, 'SET', p.upc ?? null, 'SET']
const export3 = (...products: Product[]) => sheet(WORDS, KEYS, ...products.map(row))

describe('the export to bring: Catalog import & export, "Edit and re-import"', () => {
  it('finds every column: the parent, colour, size, barcode, name and type; the shop’s template and brand are neither parent nor customer', () => {
    const rows = read(
      export3(
        { sku: 'SEED-1', family: 'MOTO_APPAREL', name: 'Giacca Prova', type: 'OUTERWEAR' },
        { sku: 'SEED-1-NER-50', parent: 'SEED-1', name: 'Giacca Prova Nero 50', color: 'Nero', size: '50', ean: '2000000000015' },
        { sku: 'SEED-1-NER-52', parent: 'SEED-1', name: 'Giacca Prova Nero 52', color: '["Nero"]', size: '52', upc: '200000000022' },
      ),
    )
    expect(rows).toEqual([
      { sku: 'SEED-1', name: 'Giacca Prova', productType: 'JACKET', style: 'SEED-1' },
      { sku: 'SEED-1-NER-50', family: 'SEED-1', name: 'Giacca Prova Nero 50', productType: 'JACKET', colour: 'Nero', size: '50', gtin: '2000000000015', style: 'SEED-1' },
      { sku: 'SEED-1-NER-52', family: 'SEED-1', name: 'Giacca Prova Nero 52', productType: 'JACKET', colour: 'Nero', size: '52', gtin: '200000000022', style: 'SEED-1' },
    ])
  })

  it('a ZIP: the keys stand again in the middle, and a part may have a column that the first one has not', () => {
    const merged = sheet(['SKU', 'Parent SKU', 'Name', 'Colore', 'Taglia'], ['sku', 'parentSku', 'name'], ['SEED-1', null, 'Guanto Prova'], ['sku', 'parentSku', 'name', 'color', 'size'], ['SEED-1-M', 'SEED-1', 'Guanto Prova M', 'Rosso', 'M'])
    expect(read(merged)).toEqual([
      { sku: 'SEED-1', name: 'Guanto Prova', productType: 'GLOVES', style: 'SEED-1' },
      { sku: 'SEED-1-M', family: 'SEED-1', name: 'Guanto Prova M', productType: 'GLOVES', colour: 'Rosso', size: 'M', style: 'SEED-1' },
    ])
  })

  it('a colour that only the family says is each SKU’s; the family’s own row is no SKU', () => {
    const [, said] = read(export3({ sku: 'A', name: 'Seed', color: 'Verde', ean: '2000000000015' }, { sku: 'A-M', parent: 'A', size: 'M' }))
    expect(said).toMatchObject({ colour: 'Verde', size: 'M' })
    const [family] = read(export3({ sku: 'B', name: 'Seed', ean: '2000000000015', size: 'M' }, { sku: 'B-M', parent: 'B', size: 'M' }))
    expect(family).toEqual({ sku: 'B', name: 'Seed', productType: 'OTHER', style: 'B' })
  })

  it('says once for each product, on its first row, which sizes belong together; "One size" in any words is one size', () => {
    const file = export3(
      { sku: 'A', name: 'Stivali Prova', type: 'boots' }, { sku: 'A-36', parent: 'A', color: 'Nero', size: '36' }, { sku: 'A-38', parent: 'A', color: 'Nero', size: '38' }, { sku: 'A-37', parent: 'A', color: 'Nero', size: '37' },
      { sku: 'B', name: 'Stivali Tour', type: 'boots' }, { sku: 'B-37', parent: 'B', color: 'Nero', size: '37' }, { sku: 'C-U', name: 'Zaino', color: 'Nero', size: 'Taglia unica' },
    )
    const { headers, rows } = shape(file)
    const column = (name: string) => rows.map((row) => row.cells[headers.indexOf(name)])
    expect(column('Sizes that belong together')).toEqual(['Boots 36 to 38: 36, 37, 38', null, null, null, 'Boots 36 to 38: 36, 37, 38', null, null])
    expect(column('Size').at(-1)).toBe(ONE_SIZE)
  })

  it('keeps the shop\'s word where only that says that the product protects; a word that the name says already is not said twice', () => {
    const kinds = (name: string, type: string) => read(export3({ sku: 'A', name, type }, { sku: 'A-42', parent: 'A', color: 'Nero', size: '42' })).map((row) => [row.productType, row.shopKind])
    expect(kinds('Race Pro 2', 'boots')).toEqual([['OTHER', 'boots'], ['OTHER', 'boots']])
    expect(kinds('Stivali Race', 'boots')).toEqual([['OTHER', undefined], ['OTHER', undefined]])
    expect(kinds('Race Team', 'mugs')).toEqual([['OTHER', 'mugs'], ['OTHER', 'mugs']])
    expect(kinds('Tazza', 'mugs')).toEqual([['OTHER', undefined], ['OTHER', undefined]])
    expect(kinds('Giacca Race', 'boots')).toEqual([['JACKET', undefined], ['JACKET', undefined]])
  })

  it('no parent, no colour, no size in the shop: never refused for it, and said once how many', () => {
    const file = export3({ sku: 'CAP', name: 'Seed Cap', ean: '2000000000015' }, { sku: 'B', name: 'Seed' }, { sku: 'B-M', parent: 'B', size: 'M' }, { sku: 'B-L', parent: 'B', size: 'L', color: 'Nero' }, { sku: 'C', name: 'Seed' }, { sku: 'C-RED', parent: 'C', color: 'Red' })
    const [cap, , plain, black, , red] = read(file)
    expect(cap).toEqual({ sku: 'CAP', name: 'Seed Cap', productType: 'OTHER', colour: NO_COLOUR, colourCode: NO_COLOUR_CODE, size: ONE_SIZE, gtin: '2000000000015', style: 'CAP' })
    expect(plain).toMatchObject({ colour: NO_COLOUR, colourCode: NO_COLOUR_CODE, size: 'M' })
    expect(black).toMatchObject({ colour: 'Nero', size: 'L' })
    expect(red).toMatchObject({ colour: 'Red', size: ONE_SIZE })
    expect(shape(file).notes).toEqual([{ code: 'PRODUCTS', count: 3 }, { code: 'BRAND', count: 3 }, { code: 'NO_PARENT', count: 1 }, { code: 'NO_COLOUR', count: 1 }, { code: 'SKU_NO_COLOUR', count: 1 }, { code: 'ONE_SIZE', count: 2 }])
    expect(shape(export3({ sku: 'A', name: 'Seed' }, { sku: 'A-M', parent: 'A', size: 'M', color: 'Red' })).notes).toEqual([{ code: 'PRODUCTS', count: 1 }, { code: 'BRAND', count: 1 }])
    expect(ONE_SIZE).toBe(ONE_SIZE_SCALE.size)
    // One SKU of a product that has sizes says none: that is a question.
    expect(read(export3({ sku: 'D', name: 'Seed' }, { sku: 'D-M', parent: 'D', size: 'M', color: 'Red' }, { sku: 'D-X', parent: 'D', color: 'Red' }))[2]).not.toHaveProperty('size')
  })

  it('a type that the factory does not know never refuses a product: the name says it, else it is "other"', () => {
    const types = read(export3({ sku: 'A', name: 'Seed Gloves', type: 'APPAREL' }, { sku: 'B', name: 'Seed Cap', type: 'HAT' }, { sku: 'C', name: 'Seed', type: 'PANTS' })).map((one) => one.productType)
    expect(types).toEqual(['GLOVES', 'OTHER', 'TROUSERS'])
  })

  it('a parent SKU that is no style code makes one: short, valid, and always the same', () => {
    for (const parent of ['SEED TOURING JACKET WITH A LONG NAME', 'SEED/TOURING JACKET WITH A LONG NAME 2', 'Seed (new)', '-a-', 'SEED-1']) {
      expect(styleCodeFrom(parent), parent).toMatch(STYLE_CODE)
      expect(styleCodeFrom(parent)).toBe(styleCodeFrom(parent.toLowerCase()))
    }
    expect(styleCodeFrom('SEED-1')).toBe('SEED-1')
    const [family, sku] = read(export3({ sku: 'SEED ZIP/1', name: 'Seed' }, { sku: 'SEED-ZIP-1-M', parent: 'SEED ZIP/1', size: 'M', color: 'Nero' }))
    expect([family!.sku, sku!.family, sku!.style]).toEqual([styleCodeFrom('SEED ZIP/1'), styleCodeFrom('SEED ZIP/1'), styleCodeFrom('SEED ZIP/1')])
    expect(sku!.sku).toBe('SEED-ZIP-1-M')
    expect(new Set(['SEED-TOURING-JACKET-2025-MAN', 'SEED-TOURING-JACKET-2025-WOMAN'].map(styleCodeFrom)).size).toBe(2)
  })
})

describe('what cannot make a product is refused in words that name the right file', () => {
  const refusal = (of: FileSheet) => shape(of).issues?.map((issue) => issue.message).join(' ') ?? ''
  it('Exports › Products: no parent, no colour, no size', () => {
    const words = refusal(sheet(['SKU', 'Name', 'Brand', 'Type', 'Status', 'Base price', 'Stock', 'EAN', 'UPC', 'Created'], ['SEED-1-NER-50', 'Giacca Prova Nero 50', 'Seed Shop', 'OUTERWEAR', 'ACTIVE', '199.00', '3', '2000000000015', '', '2026-05-04']))
    expect(words).toContain('does not say the colour and the size of each SKU, nor which SKUs belong together')
    expect(words).toContain('press “Import & export”, then “Export existing products”')
  })
  it('the Catalogue workbook: a parent, no colour, no size', () => {
    const words = refusal(sheet(['Action', 'sku', 'parent_sku', 'hierarchy_level', 'variation_theme', 'ean', 'name', 'product_type'], ['', 'SEED-1-NER-50', 'SEED-1', 'CHILD', '', '2000000000015', 'Giacca Prova Nero 50', 'OUTERWEAR']))
    expect(words).toContain('does not say the colour and the size of each SKU: no product')
  })
  it('a list of values', () => {
    expect(refusal(sheet(['entity', 'sku', 'field', 'action', 'value'], ['Products', 'SEED-1', 'name', 'SET', 'Giacca']))).toContain('a list of values, not of products')
  })
})

it('a sheet that a person wrote with our columns goes through as it is, its private label too', () => {
  const own = sheet(['SKU', 'Parent SKU', 'Name', 'Colour', 'Size', 'Private-label brand'], ['SEED-1-M', 'SEED-1', 'Seed', 'Red', 'M', 'Seed Brand One'])
  expect(shape(own)).toBe(own)
  // Also when one of its headers is a word that the shop uses too: a header that only we have says who wrote it.
  for (const word of ['Version', 'ASIN', 'Base price']) {
    const mixed = sheet(['Style code', 'SKU', 'Name', 'Colour', 'Colour code', 'Size', 'Private-label brand', 'Size scale', word], ['AIR', 'AIR-BLK-M', 'Seed Air', 'Black', 'BLK', 'M', 'Seed Brand One', 'S-XXL', '2'], ['AIR', 'AIR-BLK-L', 'Seed Air', 'Black', 'BLK', 'L', 'Seed Brand One', 'S-XXL', '2'])
    expect(shape(mixed), word).toBe(mixed)
  }
  const label = sheet(['SKU', 'Parent SKU', 'Name', 'Colour', 'Size', 'Private label', 'ASIN'], ['SEED-1-M', 'SEED-1', 'Seed', 'Red', 'M', 'Seed Brand One', 'B0'])
  expect(shape(label)).toBe(label)
})

it('"2XL" and "XXL" are one size, and "Taglia 52" is 52; the size list’s own name is kept', () => {
  expect(['2XL', 'XXL', 'xxl', '3xl', 'Taglia 52', 'M', '2XS'].map(sameSizeKey)).toEqual(['XXL', 'XXL', 'XXL', 'XXXL', '52', 'M', 'XXS'])
  const scale = { id: 's', code: 'S-XXL', name: 'S to XXL', companyId: null, status: 'ACTIVE', sizes: ['S', 'M', 'L', 'XL', 'XXL'].map((code, seq) => ({ code, label: null, seq, status: 'ACTIVE' })) } satisfies ScaleFact
  expect([sizeInScale(scale, '2XL'), sizeInScale(scale, 'XXL'), sizeInScale(scale, '3XL')]).toEqual(['XXL', 'XXL', null])
})
