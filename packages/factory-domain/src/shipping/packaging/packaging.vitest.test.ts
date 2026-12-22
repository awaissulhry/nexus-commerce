import { describe, expect, it } from 'vitest'
import {
  bestDefault,
  cleanMarkRow,
  defaultScopeProblems,
  fieldsOfRows,
  markLogoUsable,
  markRowsOf,
  markTemplateProblems,
  markValueProblems,
  markValuesOf,
  mergedMarkValues,
  netWeightKg,
  overweight,
  packagingTypeProblems,
  perShipmentRowsOf,
  rowsOfFields,
  takenOverMarkValues,
  SHIPPING_MARK_FIELDS,
  templateFor,
  type LiveDefault,
  type MarkFieldRow,
  type MarkLogoFile,
  type MarkOwnRow,
  type MarkTemplateRow,
  type PackagingTypeValues,
} from './rules'

const carton: PackagingTypeValues = { name: 'Carton 60x40x40', innerLengthCm: '60', innerWidthCm: '40', innerHeightCm: '40', tareKg: '0.8', maxWeightKg: '25', palletKind: null, costPerUnit: '1.25', costCurrency: 'EUR' }

describe('packaging types (LOG-008)', () => {
  it('keeps a carton with its inner size, tare, most weight and cost', () => {
    expect(packagingTypeProblems('CARTON', carton)).toEqual([])
    expect(packagingTypeProblems('PALLET', { ...carton, name: 'EUR pallet', palletKind: 'EUR', innerLengthCm: null, innerWidthCm: null, innerHeightCm: null })).toEqual([])
  })

  it('refuses each wrong value at its field, in words', () => {
    const paths = (values: Partial<PackagingTypeValues>, kind: 'CARTON' | 'PALLET' = 'CARTON') => packagingTypeProblems(kind, { ...carton, ...values }).map((issue) => issue.path)
    expect(paths({ name: ' ' })).toEqual(['body/name'])
    expect(paths({ name: 'two\nlines' })).toEqual(['body/name'])
    expect(paths({ innerHeightCm: null })).toEqual(['body/innerLengthCm'])
    expect(paths({ innerWidthCm: '0' })).toEqual(['body/innerWidthCm'])
    expect(paths({ tareKg: '-1' })).toEqual(['body/tareKg'])
    expect(paths({ maxWeightKg: '0.5' })).toEqual(['body/maxWeightKg'])
    expect(paths({ palletKind: 'EUR' })).toEqual(['body/palletKind'])
    expect(paths({}, 'PALLET')).toEqual(['body/palletKind'])
    expect(paths({ costCurrency: null })).toEqual(['body/costPerUnit'])
    expect(paths({ costCurrency: 'EURO' })).toEqual(['body/costCurrency'])
    expect(paths({ costPerUnit: '1.1234567' })).toEqual(['body/costPerUnit'])
  })

  it('weighs the goods: the gross less the tare; above the most it may hold is overweight', () => {
    expect(netWeightKg('12.4000', '0.8000')).toBe('11.6000')
    expect(netWeightKg('12.4000', null)).toBeNull()
    expect(netWeightKg('0.5000', '0.8000')).toBeNull()
    expect(overweight('26.0000', '25.0000')).toBe(true)
    expect(overweight('25.0000', '25.0000')).toBe(false)
    expect(overweight(null, '25.0000')).toBe(false)
  })
})

describe('the default packaging per style or size run (LOG-008)', () => {
  it('needs a style or a scale; a run is both sizes, with its scale', () => {
    expect(defaultScopeProblems({ styleId: 's', sizeScaleId: null, fromSize: null, toSize: null })).toEqual([])
    expect(defaultScopeProblems({ styleId: null, sizeScaleId: null, fromSize: null, toSize: null }).map((issue) => issue.path)).toEqual(['body/styleId'])
    expect(defaultScopeProblems({ styleId: 's', sizeScaleId: 'k', fromSize: '48', toSize: null }).map((issue) => issue.path)).toEqual(['body/fromSize'])
    expect(defaultScopeProblems({ styleId: 's', sizeScaleId: null, fromSize: '48', toSize: '52' }).map((issue) => issue.path)).toEqual(['body/sizeScaleId'])
  })

  it('takes the most precise live default of the kind: the style\'s run, the style, the scale\'s run, the scale', () => {
    const entry = (id: string, values: Partial<LiveDefault>): LiveDefault => ({ id, packagingTypeId: `type-${id}`, kind: 'CARTON', styleId: null, sizeScaleId: null, fromSeq: null, toSeq: null, ...values })
    const defaults = [entry('scale', { sizeScaleId: 'eu' }), entry('run', { sizeScaleId: 'eu', fromSeq: 1, toSeq: 2 }), entry('style', { styleId: 'jkt' }), entry('styleRun', { styleId: 'jkt', sizeScaleId: 'eu', fromSeq: 3, toSeq: 4 }), entry('bag', { kind: 'POLYBAG', styleId: 'jkt' })]
    const garment = (styleId: string, sizeSeq: number) => ({ styleId, sizeScaleId: 'eu', sizeSeq })
    expect(bestDefault(defaults, 'CARTON', garment('jkt', 3))?.id).toBe('styleRun')
    expect(bestDefault(defaults, 'CARTON', garment('jkt', 1))?.id).toBe('style')
    expect(bestDefault(defaults, 'CARTON', garment('pants', 2))?.id).toBe('run')
    expect(bestDefault(defaults, 'CARTON', garment('pants', 5))?.id).toBe('scale')
    expect(bestDefault(defaults, 'POLYBAG', garment('jkt', 1))?.id).toBe('bag')
    expect(bestDefault(defaults, 'PALLET', garment('jkt', 1))).toBeNull()
    expect(bestDefault(defaults, 'CARTON', { styleId: 'pants', sizeScaleId: 'us', sizeSeq: 1 })).toBeNull()
  })
})

describe('carton mark templates (LOG-013)', () => {
  const field = (values: Partial<MarkFieldRow> = {}): MarkFieldRow => ({ id: 'f', kind: 'FIELD', field: 'STYLE', on: true, name: null, big: false, ...values })
  const own = (values: Partial<MarkOwnRow> = {}): MarkOwnRow => ({ id: 'o', kind: 'OWN', on: true, name: 'Season', text: null, perShipment: true, big: false, ...values })
  const paths = (rows: readonly MarkTemplateRow[], values: { logos?: { fileId: string }[]; language?: string } = {}) => markTemplateProblems({ rows, logos: values.logos ?? [], language: values.language ?? 'it' }).map((issue) => issue.path)

  it('takes no row at all, every field once, and refuses a field twice or unknown, two rows of one id, a wrong language', () => {
    expect(paths([])).toEqual([])
    expect(paths(rowsOfFields(SHIPPING_MARK_FIELDS))).toEqual([])
    expect(paths([field(), field({ id: 'g' })])).toEqual(['body/rows/1/field'])
    // Switched off it is on the template still.
    expect(paths([field({ on: false }), field({ id: 'g' })])).toEqual(['body/rows/1/field'])
    expect(paths([field({ field: 'LOGO' as never })])).toEqual(['body/rows/0/field'])
    expect(paths([field(), own({ id: 'f' })])).toEqual(['body/rows/1/id'])
    expect(paths([own({ id: 'a b' })])).toEqual(['body/rows/0/id'])
    expect(paths([own({ id: 'STYLE' })])).toEqual(['body/rows/0/id'])
    expect(paths([], { language: 'ITA' })).toEqual(['body/language'])
  })

  it('names of 1 to 40 characters, a fixed text of 1 to 120; a fixed text may have no name, a typed row always has one', () => {
    expect(paths([field({ name: 'x'.repeat(40) }), own({ name: 'x'.repeat(40) })])).toEqual([])
    expect(paths([field({ name: 'x'.repeat(41) }), own({ name: 'x'.repeat(41) })])).toEqual(['body/rows/0/name', 'body/rows/1/name'])
    expect(paths([own({ name: '', text: 'x'.repeat(120), perShipment: false })])).toEqual([])
    expect(paths([own({ text: 'x'.repeat(121), perShipment: false })])).toEqual(['body/rows/0/text'])
    expect(paths([own({ name: '', text: null, perShipment: false })])).toEqual(['body/rows/0/text'])
    expect(paths([own({ name: '' })])).toEqual(['body/rows/0/name'])
    expect(paths([own({ text: 'two\nlines', perShipment: false })])).toEqual(['body/rows/0/text'])
  })

  it('takes at most 20 own rows and 2 logos', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => own({ id: `o${index}` }))
    expect(paths(many(20), { logos: [{ fileId: 'a' }, { fileId: 'b' }] })).toEqual([])
    expect(paths(many(21), { logos: [{ fileId: 'a' }, { fileId: 'b' }, { fileId: 'c' }] })).toEqual(['body/rows', 'body/logos'])
  })

  it('keeps a row clean: trimmed, an empty field name the default words, a typed row without a fixed text', () => {
    expect(cleanMarkRow(field({ name: '  ' }))).toEqual(field())
    expect(cleanMarkRow(own({ name: ' Season ', text: 'old text' }))).toEqual(own())
    expect(cleanMarkRow(own({ name: ' ', text: ' Keep dry ', perShipment: false }))).toEqual(own({ name: '', text: 'Keep dry', perShipment: false }))
  })

  it('an old template (no rows) reads as its fields, all on, in order, not big; a stored empty list stays empty', () => {
    expect(markRowsOf({ rows: null, fields: ['SHIP_TO', 'SIZES'] })).toEqual([field({ id: 'SHIP_TO', field: 'SHIP_TO' }), field({ id: 'SIZES', field: 'SIZES' })])
    expect(markRowsOf({ rows: [], fields: ['SHIP_TO'] })).toEqual([])
    expect(fieldsOfRows([field({ on: false }), own(), field({ id: 'g', field: 'BATCH' })])).toEqual(['BATCH'])
  })

  it("a logo is a stored PNG or JPEG of the company, or of this customer on its own label: never another customer's (the brand wall)", () => {
    const file = (values: Partial<MarkLogoFile> = {}): MarkLogoFile => ({ status: 'AVAILABLE', contentType: 'image/png', sizeBytes: 2000, companyId: 'C1', recordType: 'Company', recordId: 'C1', partyId: null, ...values })
    const ofBrandA = file({ recordType: 'Party', recordId: 'A' })
    expect(markLogoUsable(file(), 'C1', null)).toBe(true)
    expect(markLogoUsable(file({ recordType: 'CompanyBranding' }), 'C1', 'A')).toBe(true)
    expect(markLogoUsable(ofBrandA, 'C1', 'A')).toBe(true)
    expect(markLogoUsable(ofBrandA, 'C1', 'B')).toBe(false)
    expect(markLogoUsable(ofBrandA, 'C1', null)).toBe(false)
    expect(markLogoUsable(file({ partyId: 'A' }), 'C1', 'B')).toBe(false)
    expect(markLogoUsable(file({ companyId: 'C2', recordId: 'C2' }), 'C1', null)).toBe(false)
    expect(markLogoUsable(file({ recordType: 'SalesOrder', recordId: 'S1' }), 'C1', 'A')).toBe(false)
    for (const values of [{ status: 'PENDING_UPLOAD' }, { contentType: 'application/pdf' }, { sizeBytes: 1024 * 1024 + 1 }]) expect(markLogoUsable(file(values), 'C1', null)).toBe(false)
  })

  it('the values typed on a shipment: only for rows that ask one, once, up to 120 characters; an empty one goes', () => {
    const rows = [field(), own({ id: 'season' }), own({ id: 'off', on: false }), own({ id: 'care', text: 'Keep dry', perShipment: false })]
    expect(perShipmentRowsOf(rows).map((row) => row.id)).toEqual(['season'])
    expect(markValueProblems(rows, [{ rowId: 'season', value: 'x'.repeat(120) }])).toEqual([])
    expect(markValueProblems(rows, [{ rowId: 'season', value: 'x'.repeat(121) }]).map((issue) => issue.path)).toEqual(['body/values/0/value'])
    expect(markValueProblems(rows, [{ rowId: 'season', value: null }, { rowId: 'season', value: 'a' }, { rowId: 'care', value: 'a' }, { rowId: 'off', value: 'a' }]).map((issue) => issue.path)).toEqual(['body/values/1/rowId', 'body/values/2/rowId', 'body/values/3/rowId'])
    expect(mergedMarkValues({ season: 'SS27', gone: 'x' }, [{ rowId: 'season', value: ' SS27 ' }])).toEqual({ values: { season: 'SS27', gone: 'x' }, changed: [] })
    expect(mergedMarkValues({ season: 'SS27' }, [{ rowId: 'season', value: ' ' }])).toEqual({ values: {}, changed: ['season'] })
    // Garments put onto another shipment: its own values stay, one it does not have comes along.
    expect(takenOverMarkValues({}, { season: 'SS27' })).toEqual({ values: { season: 'SS27' }, taken: ['season'] })
    expect(takenOverMarkValues({ season: 'AW27' }, { season: 'SS27', drop: 'D1' })).toEqual({ values: { season: 'AW27', drop: 'D1' }, taken: ['drop'] })
    expect(takenOverMarkValues({ season: 'AW27' }, {})).toEqual({ values: { season: 'AW27' }, taken: [] })
    expect(markValuesOf(null)).toEqual({})
    expect(markValuesOf({ season: 'SS27', bad: 3 })).toEqual({ season: 'SS27' })
  })

  it("prints a customer's own live template, else the company's live default, else none", () => {
    const templates = [
      { id: 'old', partyId: 'P1', active: false },
      { id: 'default', partyId: null, active: true },
      { id: 'brand', partyId: 'P1', active: true },
    ]
    expect(templateFor(templates, 'P1')?.id).toBe('brand')
    expect(templateFor(templates, 'P2')?.id).toBe('default')
    expect(templateFor([{ id: 'off', partyId: null, active: false }], 'P2')).toBeNull()
  })
})
