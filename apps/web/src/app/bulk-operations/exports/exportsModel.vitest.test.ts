import { describe, expect, it } from 'vitest'
import {
  COSTS_VIEW, LISTING_COLUMNS, PRODUCT_COLUMNS, STOCK_COLUMNS, defaultColumns, nextWord, statusChoices, stepNote, stepsFor, defaultName, deleteLabel, deleteQuestion, deleteResultWords, downloadHeld, downloadName, exportBody,
  formatHeld, freshnessOf, listWords, madeByOf, newDraft, offeredColumns, pickedColumns, rowSub, rowsOf, searchRows, sizeOf,
  startResultWords, stepHeld, tabOf, whatOf, whenOf, whichRowsWords, withWhat, withheldLine, type ExportJobRow,
} from './exportsModel'

const TODAY = new Date('2026-12-08T14:30:00')
const all = () => true
const none = () => false

const job = (over: Partial<ExportJobRow> = {}): ExportJobRow => ({
  id: 'x1', jobName: 'Products 2026-12-08', format: 'csv', targetEntity: 'product',
  columns: PRODUCT_COLUMNS.slice(0, 8).map(({ id, label }) => ({ id, label })), filters: null, withheldColumns: [],
  status: 'COMPLETED', rowCount: 1204, bytes: 319_488, errorMessage: null, scheduleId: null,
  createdAt: '2026-12-08T14:10:00', completedAt: '2026-12-08T14:10:02', madeBy: { kind: 'person', name: 'Pat Doe' },
  downloadMissing: [], ...over,
})

describe('New export', () => {
  it('offers Cost price only to a person who may see costs', () => {
    expect(offeredColumns('products', all).map((c) => c.id)).toContain('costPrice')
    expect(offeredColumns('products', (p) => p !== COSTS_VIEW).map((c) => c.id)).not.toContain('costPrice')
    expect(offeredColumns('products', none)).toHaveLength(PRODUCT_COLUMNS.length - 1)
  })

  it('each What has its own columns; Listings and Stock have no money column', () => {
    expect(offeredColumns('listings', none)).toHaveLength(LISTING_COLUMNS.length)
    expect(offeredColumns('stock', none).map((c) => c.id)).toEqual(expect.arrayContaining(['location', 'locationType', 'available']))
    expect(offeredColumns('workbook', all)).toEqual([])
    expect(defaultColumns('products')).toHaveLength(8)
    expect(defaultColumns('listings')).toEqual(['sku', 'channel', 'market', 'itemId', 'price', 'quantity', 'listingStatus'])
    expect(defaultColumns('stock')).toEqual(STOCK_COLUMNS.slice(0, 7).map((c) => c.id))
  })

  it('a Listings file filters on the listing status, and its own status list', () => {
    expect(statusChoices('listings').map((c) => c.value)).toEqual(['', 'ACTIVE', 'DRAFT', 'INACTIVE', 'ENDED', 'ERROR'])
    const listings = withWhat(newDraft(TODAY), 'listings', TODAY)
    expect(listings.columns).toEqual(defaultColumns('listings'))
    expect(exportBody({ ...listings, columns: ['sku', 'market'] }, offeredColumns('listings', all))).toEqual({
      jobName: 'Listings 2026-12-08', format: 'csv', targetEntity: 'channelListing',
      columns: [{ id: 'sku', label: 'SKU' }, { id: 'market', label: 'Market' }], filters: { listingStatus: 'ACTIVE' },
    })
    const stock = withWhat({ ...listings, status: 'ENDED' }, 'stock', TODAY)
    expect(stock.status).toBe('ACTIVE')
    expect(exportBody(stock, offeredColumns('stock', all))).toMatchObject({ targetEntity: 'inventory', filters: { status: 'ACTIVE' } })
    expect(whichRowsWords('ENDED', '', 'listings')).toBe('Status Ended · any brand')
  })

  it('opens on Products, eight columns ticked, status Active, CSV, a dated name', () => {
    const d = newDraft(TODAY)
    expect(d).toMatchObject({ what: 'products', status: 'ACTIVE', format: 'csv', name: 'Products 2026-12-08' })
    expect(d.columns).toHaveLength(8)
  })

  it('every What can be picked; holds a step with nothing picked, and an empty name', () => {
    const d = newDraft(TODAY)
    for (const what of ['products', 'listings', 'stock', 'workbook'] as const) expect(stepHeld('what', { ...d, what }, [])).toBeUndefined()
    expect(stepHeld('columns', { ...d, columns: [] }, offeredColumns('products', all))).toBe('Pick at least one column')
    expect(stepHeld('columns', { ...d, columns: ['costPrice'] }, offeredColumns('products', none))).toBe('Pick at least one column')
    expect(stepHeld('columns', { ...d, what: 'workbook', channels: [] }, [])).toBe('Pick at least one channel sheet')
    expect(stepHeld('name', { ...d, name: '  ' }, offeredColumns('products', all))).toBe('Give it a name')
  })

  it('a New scheduled export adds When and Delivery; the button and the notes follow the kind', () => {
    expect(stepsFor('export').map((st) => st.label)).toEqual(['What', 'Columns', 'Which rows', 'Format', 'Name'])
    expect(stepsFor('schedule').map((st) => st.label)).toEqual(['What', 'Columns', 'Which rows', 'Format', 'When', 'Delivery', 'Name'])
    expect(nextWord('export', 0)).toBe('Next: columns')
    expect(nextWord('export', 4)).toBe('Start export')
    expect(nextWord('schedule', 3)).toBe('Next: when')
    expect(nextWord('schedule', 6)).toBe('Save schedule')
    expect(stepNote('schedule', 0)).toBe('Nothing runs until you save it.')
    expect(stepNote('export', 2)).toBe('')
    expect(newDraft(TODAY, 'schedule').name).toBe('Products schedule')
    expect(withWhat(newDraft(TODAY, 'schedule'), 'stock', TODAY, 'schedule').name).toBe('Stock schedule')
  })

  it('a workbook is always XLSX; the name follows the What until someone types one', () => {
    const d = withWhat(newDraft(TODAY), 'workbook', TODAY)
    expect(d.format).toBe('xlsx')
    expect(d.name).toBe('Catalogue workbook 2026-12-08')
    expect(formatHeld('workbook', 'csv')).toMatch(/always one XLSX/)
    expect(formatHeld('products', 'pdf')).toBeUndefined()
    expect(withWhat({ ...newDraft(TODAY), name: 'Dealer list' }, 'workbook', TODAY).name).toBe('Dealer list')
    expect(defaultName('stock', TODAY)).toBe('Stock 2026-12-08')
  })

  it('sends only offered, picked columns, in the list order, and the filters', () => {
    const d = { ...newDraft(TODAY), columns: ['costPrice', 'sku'], brand: ' Acme ' }
    expect(exportBody(d, offeredColumns('products', none))).toEqual({
      jobName: 'Products 2026-12-08', format: 'csv', targetEntity: 'product',
      columns: [{ id: 'sku', label: 'SKU' }], filters: { status: 'ACTIVE', brand: 'Acme' },
    })
    expect(pickedColumns(d, offeredColumns('products', all)).map((c) => c.id)).toEqual(['sku', 'costPrice'])
    const w = withWhat({ ...newDraft(TODAY), status: '' }, 'workbook', TODAY)
    expect(exportBody(w, offeredColumns('products', all))).toEqual({
      jobName: 'Catalogue workbook 2026-12-08', format: 'workbook', targetEntity: 'catalog', columns: [],
      filters: { channels: ['AMAZON', 'EBAY', 'SHOPIFY'] },
    })
  })

  it('says which rows in words', () => {
    expect(whichRowsWords('ACTIVE', '')).toBe('Status Active · any brand')
    expect(whichRowsWords('', 'Acme')).toBe('Any status · brand Acme')
  })
})

describe('Recent', () => {
  it('says what went in the file', () => {
    expect(rowSub(job())).toBe('8 columns · all products')
    expect(rowSub(job({ filters: { status: 'ACTIVE', brand: 'Acme' } }))).toBe('8 columns · status Active · brand Acme')
    expect(rowSub(job({ withheldColumns: ['Cost price'] }))).toBe('7 columns · all products')
    expect(rowSub(job({ format: 'workbook', targetEntity: 'catalog' }))).toBe('One sheet per channel')
    expect(rowSub(job({ targetEntity: 'channelListing', filters: { listingStatus: 'ENDED' } }))).toBe('8 columns · status Ended')
    expect(rowSub(job({ targetEntity: 'inventory', columns: [{ id: 'sku', label: 'SKU' }] }))).toBe('1 column · all stock')
    expect(whatOf(job({ format: 'workbook', targetEntity: 'catalog' }))).toBe('Catalogue workbook')
  })

  it('a file made without money columns says so, never silently', () => {
    expect(withheldLine(job())).toBeNull()
    expect(withheldLine(job({ withheldColumns: ['Cost Price', 'Min Margin %'] })))
      .toBe('Cost Price and Min Margin % left out: the person who made this export may not see costs.')
    expect(listWords(['A', 'B', 'C'])).toBe('A, B and C')
  })

  it('rows: a number only for a finished file the server counted', () => {
    expect(rowsOf(job())).toBe('1,204')
    expect(rowsOf(job({ status: 'RUNNING' }))).toBe('—')
    expect(rowsOf(job({ format: 'workbook', targetEntity: 'catalog', rowCount: 0 }))).toBe('—')
    expect(sizeOf(319_488)).toBe('312 kB')
    expect(sizeOf(0)).toBe('')
  })

  it('who made it', () => {
    expect(madeByOf({ kind: 'person', name: 'Pat Doe' })).toEqual({ who: 'Pat Doe', sub: null })
    expect(madeByOf({ kind: 'schedule', name: 'Nightly ERP feed' })).toEqual({ who: 'Schedule', sub: 'Nightly ERP feed' })
    expect(madeByOf({ kind: 'unknown' })).toEqual({ who: 'Not recorded', sub: null })
  })

  it('when, in words', () => {
    expect(whenOf('2026-12-08T09:02:00', TODAY)).toEqual({ day: 'Today', time: '09:02' })
    expect(whenOf('2026-12-07T16:40:00', TODAY)).toEqual({ day: 'Yesterday', time: '16:40' })
    expect(whenOf('2026-12-05T17:00:00', TODAY).day).toBe('5 Dec')
    expect(whenOf('2025-12-05T17:00:00', TODAY).day).toBe('5 Dec 2025')
  })

  it('holds Download with the reason: still running, failed, or a right the viewer lacks (the Team page names)', () => {
    expect(downloadHeld(job())).toBeUndefined()
    expect(downloadHeld(job({ status: 'RUNNING' }))).toBe('Still making the file')
    expect(downloadHeld(job({ status: 'FAILED' }))).toBe('No file: this export failed')
    expect(downloadHeld(job({ downloadMissing: [COSTS_VIEW] })))
      .toBe("This file has cost columns. You need 'Costs view' (Financial fields) to download it.")
    expect(downloadHeld(job({ downloadMissing: [COSTS_VIEW, 'financials.margins.view'] })))
      .toBe("This file has cost and margin columns. You need 'Costs view' (Financial fields) and 'Margins view' (Financial fields) to download it.")
  })

  it('the header pill says how fresh the list is', () => {
    const now = Date.parse('2026-12-08T14:30:20')
    expect(freshnessOf({ lastFetchedAt: now - 20_000, error: false, loading: false }, now)).toEqual({ words: 'Updated 20 s ago', tone: 'success' })
    expect(freshnessOf({ lastFetchedAt: now - 180_000, error: false, loading: false }, now).words).toBe('Updated 3 min ago')
    expect(freshnessOf({ lastFetchedAt: null, error: false, loading: true }, now).words).toBe('Loading…')
    expect(freshnessOf({ lastFetchedAt: now, error: true, loading: false }, now).tone).toBe('danger')
  })

  it('search, delete words, toasts with the server counts, the download name, the tab', () => {
    expect(searchRows([job(), job({ id: 'x2', jobName: 'Stock IT-MAIN' })], 'stock').map((r) => r.id)).toEqual(['x2'])
    expect(deleteLabel(1)).toBe('Delete…')
    expect(deleteLabel(3)).toBe('Delete 3…')
    expect(deleteQuestion([job()]).title).toBe('Delete the export “Products 2026-12-08”?')
    expect(deleteQuestion([job(), job()]).confirmLabel).toBe('Delete 2 exports')
    expect(deleteResultWords(2, 0)).toEqual({ words: '2 exports deleted.', tone: 'success' })
    expect(deleteResultWords(1, 1).tone).toBe('warning')
    expect(startResultWords(job())).toEqual({ words: '“Products 2026-12-08” is ready. 1,204 rows.', tone: 'success' })
    expect(startResultWords(job({ withheldColumns: ['Cost price'] })).tone).toBe('warning')
    expect(startResultWords(job({ status: 'FAILED', errorMessage: 'Boom.' })).words).toBe('“Products 2026-12-08” failed: Boom.')
    expect(downloadName('attachment; filename="Products_2026-12-08.csv"', job())).toBe('Products_2026-12-08.csv')
    expect(downloadName(null, job({ format: 'workbook' }))).toBe('Products_2026-12-08.xlsx')
    expect(tabOf('scheduled')).toBe('scheduled')
    expect(tabOf(null)).toBe('recent')
  })
})
