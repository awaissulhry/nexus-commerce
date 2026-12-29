/**
 * PES.7 — event readings. Fixtures are the three shapes measured across all 157 events on
 * GALE-JACKET, including the fact that only one of them carries a per-field delta.
 */
import { describe, expect, it } from 'vitest'

import {
  byDay, changedField, groupEvents, readEvent, readValue, shortValues, type ProductEvent,
} from './readEvents'

const event = (over: Partial<ProductEvent> = {}): ProductEvent => ({
  id: 'e1', aggregateId: 'p1', aggregateType: 'Product',
  eventType: 'IMAGES_UPDATED',
  data: { source: 'upload-cloudinary', imageId: 'i1', wasType: 'ALT' },
  metadata: null,
  createdAt: '2026-09-01T15:46:05.494Z',
  ...over,
})

const flatFile = (over: Partial<ProductEvent> = {}) => event({
  eventType: 'FLAT_FILE_IMPORTED',
  data: { region: 'IT', channel: 'EBAY', marketplace: 'IT', channelListingId: 'c1' },
  metadata: { source: 'FLAT_FILE_IMPORT', flatFileType: 'EBAY_FLAT_FILE' },
  ...over,
})

const bulk = (fields: Array<{ field: string; value: unknown }>, over: Partial<ProductEvent> = {}) => event({
  eventType: 'BULK_OP_APPLIED',
  data: { fields, bulkOperationId: 'b1' },
  metadata: { ip: '::1', source: 'OPERATOR', bulkOperationId: 'b1' },
  ...over,
})

describe('readEvent — no raw enum reaches the screen', () => {
  it('never renders the eventType verbatim', () => {
    for (const e of [event(), flatFile(), bulk([{ field: 'x', value: 1 }]), event({ eventType: 'SOMETHING_NEW' })]) {
      expect(readEvent(e).title).not.toBe(e.eventType)
      expect(readEvent(e).title).not.toMatch(/_/)
    }
  })

  it('humanises an unknown type rather than hiding it', () => {
    expect(readEvent(event({ eventType: 'PRICE_CHANGED' })).title).toBe('Price changed')
  })
})

describe('readEvent — images', () => {
  it.each([
    ['upload-cloudinary', 'Photo added'],
    ['upload-video', 'Video added'],
    ['delete', 'Photo removed'],
    ['reorder', 'Photos put in another order'],
    ['import-from-dam', 'Photo added from the photo library'],
    ['derive', 'Photo made from another photo'],
    ['patch-metadata', 'Photo details changed'],
  ])('%s reads as "%s"', (source, title) => {
    expect(readEvent(event({ data: { source } })).title).toBe(title)
  })

  it('a source it does not know is never read as a new photo, and its code is not shown', () => {
    const r = readEvent(event({ data: { source: 'teleported' } }))
    expect(r.title).toBe('Photos changed')
  })

  it('carries the slot when the event names one', () => {
    expect(readEvent(event()).detail).toBe('more photos')
    expect(readEvent(event({ data: { source: 'delete' } })).detail).toBeNull()
  })
})

describe('readEvent — flat file', () => {
  it('offers no delta, because the event carries none', () => {
    // 🔴 The point: an expander here would open empty and imply the detail was lost.
    expect(readEvent(flatFile()).fields).toBeNull()
  })

  it('shows everything it does know', () => {
    expect(readEvent(flatFile()).detail).toBe('eBay · IT')
  })

  it('falls back to region when there is no marketplace', () => {
    const r = readEvent(flatFile({ data: { region: 'DE', channel: 'AMAZON' } }))
    expect(r.detail).toBe('Amazon · DE')
  })

  it('has no detail rather than an empty string when it knows nothing', () => {
    expect(readEvent(flatFile({ data: {}, metadata: {} })).detail).toBeNull()
  })
})

describe('readEvent — an edit', () => {
  it('says which field changed, in the words of the sheet — a typed cell is not a "bulk edit"', () => {
    const r = readEvent(bulk([{ field: 'dimHeight', value: 15 }]))
    expect(r.title).toBe('Height changed')
    expect(r.fields).toEqual([{ field: 'dimHeight', label: 'Height', value: 15 }])
    expect(shortValues(r.fields)).toBe('15')
    expect(changedField('attr_model_name')).toBe('Model name')
    expect(changedField('basePrice')).not.toMatch(/basePrice/)
  })

  it('names the first fields and counts the rest', () => {
    const r = readEvent(bulk([{ field: 'brand', value: 'A' }, { field: 'attr_season', value: 'B' }]))
    expect(r.title).toBe('Brand and Season changed')
    expect(shortValues(r.fields)).toBe('Brand: A · Season: B')
    expect(readEvent(bulk(['a1', 'b1', 'c1', 'd1'].map((field) => ({ field: `attr_${field}`, value: 1 })))).title).toMatch(/ and 2 more changed$/)
  })

  it('a long value stands behind the row, not on it', () => {
    expect(shortValues(readEvent(bulk([{ field: 'description', value: 'x'.repeat(300) }])).fields)).toBeNull()
  })

  it('names the person when the log knows them, and nobody when it does not', () => {
    expect(readEvent(bulk([{ field: 'a', value: 1 }], { who: 'Test Person' })).actor).toBe('Test Person')
    expect(readEvent(bulk([{ field: 'a', value: 1 }])).actor).toBeNull()
    expect(readEvent(event({ eventType: 'PRODUCT_UPDATED', data: {}, metadata: { source: 'SYSTEM' } })).actor).toBe('Nexus')
  })

  it('a text in another language says its language', () => {
    expect(readEvent(bulk([{ field: 'name', value: 'x' }], { metadata: { layer: 'language', language: 'de' } })).detail).toBe('German')
  })

  it('drops malformed field entries rather than rendering them', () => {
    const r = readEvent(bulk([{ field: 'brand', value: 1 }, 'nope' as never, { value: 2 } as never]))
    expect(r.fields?.map((f) => f.field)).toEqual(['brand'])
    expect(readEvent(bulk([])).fields).toBeNull()
  })
})

describe('readEvent — a change of the product itself', () => {
  const change = (data: Record<string, unknown>) => { const r = readEvent(event({ eventType: 'PRODUCT_UPDATED', data })); return [r.title, r.detail] }
  it.each([
    [{ variationAxes: ['Color', 'Size'] }, ['What the variants differ by was changed', 'Now Color and Size']],
    [{ variationValueOrder: { size: [] } }, ['Order of the variant values changed', null]],
    [{ generatedVariants: ['T-1', 'T-2'] }, ['2 variants added', 'T-1 and T-2']],
    [{ categories: ['c1'], primaryCategoryId: 'c1' }, ['Categories changed', null]],
    [{ restored: true, fields: ['brand'] }, ['An older version was put back', 'Brand']],
    [{ anything: 1 }, ['Product changed', null]],
  ])('%j', (data, said) => { expect(change(data)).toEqual(said) })
})

describe('readValue — a cleared field is not the string "null"', () => {
  it.each([
    [null, 'emptied'],
    [undefined, 'emptied'],
    ['', 'emptied'],
    [[], 'emptied'],
    [['Cotone', 'Lana'], 'Cotone, Lana'],
    ['PES2 GUARD PROBE', 'PES2 GUARD PROBE'],
    [0, '0'],
    [false, 'No'],
  ])('%s → %s', (input, expected) => {
    expect(readValue(input)).toBe(expected)
  })
})

describe('groupEvents', () => {
  const at = (iso: string) => ({ createdAt: iso })

  it('collapses a burst of the same type and says it is a group', () => {
    const g = groupEvents([
      flatFile({ id: '1', ...at('2026-07-19T23:34:10Z') }),
      flatFile({ id: '2', ...at('2026-07-19T23:34:40Z') }),
    ])
    expect(g).toHaveLength(1)
    expect(g[0].grouped).toBe(true)
    expect(g[0].events).toHaveLength(2)
  })

  it('does not merge across the window', () => {
    const g = groupEvents([
      flatFile({ id: '1', ...at('2026-07-19T23:34:10Z') }),
      flatFile({ id: '2', ...at('2026-07-19T23:40:10Z') }),
    ])
    expect(g).toHaveLength(2)
  })

  it('does not merge different types', () => {
    const g = groupEvents([
      flatFile({ id: '1', ...at('2026-07-19T23:34:10Z') }),
      event({ id: '2', ...at('2026-07-19T23:34:20Z') }),
    ])
    expect(g).toHaveLength(2)
  })

  it('🔴 never merges away a bulk edit — its fields are the point of the row', () => {
    const g = groupEvents([
      bulk([{ field: 'a', value: 1 }], { id: '1', ...at('2026-07-19T23:34:10Z') }),
      bulk([{ field: 'b', value: 2 }], { id: '2', ...at('2026-07-19T23:34:20Z') }),
    ])
    expect(g).toHaveLength(2)
    expect(g.every((x) => !x.grouped)).toBe(true)
  })

  it('one save on ten variants is one row that says how many products', () => {
    const save = (id: string, sku: string, value = 15) => bulk([{ field: 'dimHeight', value }], { id, sku, ...at('2026-07-19T23:34:10Z') })
    const g = groupEvents([save('1', 'T-1'), save('2', 'T-2'), save('3', 'T-3', 16)])
    expect(g.map((x) => x.skus)).toEqual([['T-1', 'T-2'], ['T-3']])
  })

  it('two changes that read differently stay two rows, however close they are', () => {
    const change = (id: string, data: Record<string, unknown>) => event({ id, eventType: 'PRODUCT_UPDATED', data, ...at('2026-07-19T23:34:10Z') })
    expect(groupEvents([change('1', { categories: ['c'] }), change('2', { generatedVariants: ['T-9'] })])).toHaveLength(2)
  })

  it('an empty log groups to nothing rather than throwing', () => {
    expect(groupEvents([])).toEqual([])
  })
})

describe('byDay', () => {
  it('puts the rows under their day, in the order of the log', () => {
    const groups = groupEvents([
      event({ id: '1', createdAt: '2026-09-02T10:00:00Z' }), event({ id: '2', createdAt: '2026-09-01T18:00:00Z' }), event({ id: '3', createdAt: '2026-09-01T09:00:00Z' }),
    ])
    expect(byDay(groups, (iso) => iso.slice(0, 10)).map((d) => [d.day, d.groups.map((g) => g.id)])).toEqual([['2026-09-02', ['1']], ['2026-09-01', ['2', '3']]])
    expect(byDay([], String)).toEqual([])
  })
})
