/**
 * AX-IE.4 — upload guards and addressing.
 *
 * These cover the checks that run BEFORE any decompression is pointed at an
 * uploaded file, plus the cell addressing that makes an error message something
 * an operator can navigate to rather than just read.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { looksLikeXlsx, assertNotZipBomb, columnLetter, linePlaces, validateBulksheetStreaming, type StagedRow, MAX_ISSUES, MAX_ROWS } from './import-validate.js'
import { validateRow } from '@nexus/shared/ads-bulksheet'
import { isExcelJsStreamOrderingBug } from './spreadsheet-adapter.js'

/** Minimal but structurally valid ZIP: one stored entry, real EOCD. */
function makeZip(entries: Array<{ name: string; uncompressed: number }>): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, 'ascii')
    const local = Buffer.alloc(30 + name.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt32LE(e.uncompressed, 18) // compressed
    local.writeUInt32LE(e.uncompressed, 22) // uncompressed
    local.writeUInt16LE(name.length, 26)
    name.copy(local, 30)
    locals.push(local)

    const central = Buffer.alloc(46 + name.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt32LE(e.uncompressed, 20) // compressed
    central.writeUInt32LE(e.uncompressed, 24) // uncompressed
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    name.copy(central, 46)
    centrals.push(central)
    offset += local.length
  }
  const localBuf = Buffer.concat(locals)
  const centralBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(localBuf.length, 16)
  return Buffer.concat([localBuf, centralBuf, eocd])
}

describe('magic-byte sniff', () => {
  it('accepts a ZIP header and rejects anything else', () => {
    // Filename and browser-supplied MIME are both attacker-controlled; the bytes are not.
    expect(looksLikeXlsx(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBe(true)
    expect(looksLikeXlsx(Buffer.from('this is not a spreadsheet'))).toBe(false)
    expect(looksLikeXlsx(Buffer.from('%PDF-1.7'))).toBe(false)
    expect(looksLikeXlsx(Buffer.alloc(0))).toBe(false)
  })
})

describe('zip-bomb defence', () => {
  it('accepts an ordinary workbook', () => {
    const zip = makeZip([
      { name: 'xl/workbook.xml', uncompressed: 2_000 },
      { name: 'xl/worksheets/sheet1.xml', uncompressed: 900_000 },
    ])
    const r = assertNotZipBomb(zip)
    expect(r.entries).toBe(2)
    expect(r.uncompressed).toBe(902_000)
  })

  it('refuses on total uncompressed size — the upload cap only bounds COMPRESSED bytes', () => {
    const zip = makeZip([{ name: 'a.xml', uncompressed: 900 * 1024 * 1024 }])
    expect(() => assertNotZipBomb(zip)).toThrow(/expands to more than/)
  })

  it('refuses on entry count', () => {
    const many = Array.from({ length: 600 }, (_, i) => ({ name: `f${i}.xml`, uncompressed: 10 }))
    expect(() => assertNotZipBomb(makeZip(many))).toThrow(/internal entries/)
  })

  it('refuses a truncated or non-ZIP payload rather than handing it to a parser', () => {
    expect(() => assertNotZipBomb(Buffer.from('not a zip at all'))).toThrow(/ZIP directory is missing/)
  })

  it('honours caller-supplied limits', () => {
    const zip = makeZip([{ name: 'a.xml', uncompressed: 5_000_000 }])
    expect(() => assertNotZipBomb(zip, { maxUncompressed: 1_000_000 })).toThrow(/expands to more than/)
    expect(assertNotZipBomb(zip, { maxUncompressed: 10_000_000 }).uncompressed).toBe(5_000_000)
  })
})

describe('cell addressing', () => {
  it('maps column indexes to spreadsheet letters, including past Z', () => {
    expect(columnLetter(0)).toBe('A')
    expect(columnLetter(19)).toBe('T') // Bid, in the current layout
    expect(columnLetter(25)).toBe('Z')
    expect(columnLetter(26)).toBe('AA')
    expect(columnLetter(51)).toBe('AZ')
    expect(columnLetter(52)).toBe('BA')
  })
})

describe('ExcelJS streaming-reader ordering bug', () => {
  it('is recognised so the caller can fall back instead of failing the upload', () => {
    // workbook-reader.js:303 reads this.model.sheets while guarding
    // this.workbookRels on the line above — reproduced with a plain 2-row workbook.
    expect(isExcelJsStreamOrderingBug(new TypeError("Cannot read properties of undefined (reading 'sheets')"))).toBe(true)
    expect(isExcelJsStreamOrderingBug(new TypeError("Cannot read property 'sheets' of undefined"))).toBe(true)
    expect(isExcelJsStreamOrderingBug(new Error('ENOENT: no such file'))).toBe(false)
  })
})

describe('documented caps', () => {
  it('are the ones the README and the error messages promise', () => {
    expect(MAX_ROWS).toBe(100_000)
    expect(MAX_ISSUES).toBe(5_000)
  })
})

describe('the numbers that are only to read', () => {
  // The download writes 0 for the sales of a keyword that sold nothing. Nobody can change that cell, so it is no mistake.
  it('never hold a line back: a keyword without a sale can get a new bid', () => {
    const line: Record<string, string> = { Product: 'Sponsored Products', Entity: 'Keyword', Operation: 'Update', 'Campaign ID': '4000000000001', 'Ad group ID': '5000000000001', 'Keyword ID': '8000000000001', Bid: '0.41', Impressions: '605', Clicks: '0', Spend: '0', Sales: '0', Orders: '0', CPC: '0', ROAS: '0' }
    expect(validateRow((h) => line[h] ?? '')).toMatchObject({ ok: true, issues: [] })
    expect(validateRow((h) => ({ ...line, Bid: 'abc' })[h] ?? '').issues.map((i) => i.column)).toEqual(['Bid'])
    expect(validateRow((h) => ({ ...line, Entity: 'Campaign', 'Daily budget': '0' })[h] ?? '').issues.map((i) => i.column)).toEqual(['Daily budget'])
  })
})

describe('a file kept by another program than Excel', () => {
  const book = async (change: (xml: string) => string, part: string) => {
    const wb = new ExcelJS.Workbook()
    wb.addWorksheet('README').addRows([['Nexus — Amazon Ads bulksheet'], ['Read this first']])
    wb.addWorksheet('Sponsored Products Campaigns').addRows([['Product', 'Entity', 'Operation', 'Keyword ID', 'Bid'], ['Sponsored Products', 'Keyword', 'Update', '8000000000001', 0.4]])
    const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer())
    zip.file(part, change(await zip.file(part)!.async('string')))
    const dir = mkdtempSync(join(tmpdir(), 'bulksheet-')), file = join(dir, 'file.xlsx'), rows: unknown[] = []
    try {
      writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }))
      const read = await validateBulksheetStreaming(file, async (batch) => { rows.push(...batch) })
      return { error: read.structuralError, sheet: read.sheet, rows: rows.length }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  const good = { error: undefined, sheet: 'Sponsored Products Campaigns', rows: 1 }

  it('is read, also when its sheets stand under addresses that the streaming reader does not know', async () => {
    expect(await book((x) => x.replaceAll('Target="worksheets/', 'Target="/xl/worksheets/'), 'xl/_rels/workbook.xml.rels')).toEqual(good)
  })

  // The download has notes on its heads. Some programs keep a note in a folder of its own, and the reader then broke on the whole file.
  it('is read, also when its notes stand under an address that the reader does not know', async () => {
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Sponsored Products Campaigns')
    ws.addRows([['Product', 'Entity', 'Operation', 'Keyword ID', 'Bid'], ['Sponsored Products', 'Keyword', 'Update', '8000000000001', 0.4]])
    ws.getCell('C1').note = 'Create, Update or Archive'
    const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer()), rels = 'xl/worksheets/_rels/sheet1.xml.rels', part = async (n: string) => zip.file(n)!.async('string')
    zip.file('xl/comments/comment1.xml', await part('xl/comments1.xml')); zip.remove('xl/comments1.xml')
    zip.file(rels, (await part(rels)).replace('Target="../comments1.xml"', 'Target="/xl/comments/comment1.xml"'))
    zip.file('xl/_rels/workbook.xml.rels', (await part('xl/_rels/workbook.xml.rels')).replaceAll('Target="worksheets/', 'Target="/xl/worksheets/'))
    const rows: Array<{ values: Record<string, string> }> = [], dir = mkdtempSync(join(tmpdir(), 'bulksheet-')), file = join(dir, 'file.xlsx')
    try {
      writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }))
      expect((await validateBulksheetStreaming(file, async (batch) => { rows.push(...(batch as never[])) })).structuralError).toBeUndefined()
      expect(rows).toHaveLength(1); expect(JSON.stringify(rows[0])).toContain('0.4')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('as Excel writes it: a sheet that can be seen says nothing about that', async () => {
    expect(await book((x) => x.replaceAll(' state="visible"', ''), 'xl/workbook.xml')).toEqual(good)
  })
})

describe('a file with more than one sheet', () => {
  // The download has all of these. "Lists" holds the choices of the drop-down lists, and its first choice list is called Entity.
  const HEAD = ['Product', 'Entity', 'Operation', 'Portfolio ID', 'Portfolio name', 'Keyword ID', 'Bid']
  const SHEETS: ReadonlyArray<readonly [string, unknown[][]]> = [
    ['README', [['Read this first']]], ['My notes', [['Idea'], ['Try blue lamps']]],
    ['Sponsored Products Campaigns', [HEAD, ['Sponsored Products', 'Keyword', 'Update', null, null, '8000000000001', 0.4], ['Sponsored Products', 'Keyword', 'Update', null, null, '8000000000002', 0.5]]],
    ['Lists', [['Entity', 'State'], ['Campaign', 'enabled'], ['Keyword', 'paused']]],
    ['Portfolios', [HEAD, ['Portfolios', 'Portfolio', 'Update', '700000000009', 'Blue lamps']]],
  ]
  it.each([['Excel', (x: string) => x], ['another program', (x: string) => x.replaceAll('Target="worksheets/', 'Target="/xl/worksheets/')]])('of %s: the lines of every sheet with lines are read, each in a place of its own', async (_, change) => {
    const wb = new ExcelJS.Workbook()
    for (const [name, rows] of SHEETS) wb.addWorksheet(name).addRows(rows as unknown[][])
    const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer()), rels = 'xl/_rels/workbook.xml.rels'
    zip.file(rels, change(await zip.file(rels)!.async('string')))
    const dir = mkdtempSync(join(tmpdir(), 'bulksheet-')), file = join(dir, 'file.xlsx'), rows: StagedRow[] = [], placeOf = linePlaces()
    try {
      writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }))
      const read = await validateBulksheetStreaming(file, async (batch) => { rows.push(...batch) })
      expect({ error: read.structuralError, sheet: read.sheet, total: read.counts.total }).toEqual({ error: undefined, sheet: 'Sponsored Products Campaigns', total: 3 })
      expect(rows.map((r) => [r.sheet, r.rowNumber, r.entity, placeOf(r)])).toEqual([['Sponsored Products Campaigns', 2, 'Keyword', 2], ['Sponsored Products Campaigns', 3, 'Keyword', 3], ['Portfolios', 2, 'Portfolio', 5]])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
