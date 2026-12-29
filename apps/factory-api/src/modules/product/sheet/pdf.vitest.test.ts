import { crc32, deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { sheetPaper, type SheetFacts } from '@nexus/factory-domain/product/sheet/paper'
import { pdfFlatText, pdfPageCount, pdfStreams } from '../../../platform/documents/testing/pdf-text'
import { renderSheet } from './pdf'

/**
 * owr-s4-5 step 3: the product sheet painter on a made-up paper — no database, no file store. ONE A4 landscape page (841.89 ×
 * 595.28), the rows and words of the design, a picture that cannot embed says "No picture", and never a price. Written, not run
 * (Owner rule: checks at the end).
 */

/** A small grey PNG (8-bit RGB), made here. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([head, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x99)])))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

/** A picture with a see-through part, and its data is not whole. */
const damaged = (): Buffer => {
  const whole = png(30, 30)
  whole[25] = 6
  return whole
}

const facts: SheetFacts = {
  name: 'Made-up touring jacket',
  code: 'MU-JKT-01',
  productType: 'JACKET',
  typeName: 'Touring jacket',
  customerName: 'Made-up Moto',
  sizes: ['50', '52', '54'],
  madeToMeasure: false,
  materials: ['Kangaroo', 'Cowhide'],
  ppeCategory: 'CATEGORY_II',
  ppeStandard: 'EN 17092-4:2020',
  ppeClass: 'A',
  released: 1,
  draft: 2,
  companyName: 'Made-up Factory',
}

describe('the product sheet PDF (owr-s4-5 step 3)', () => {
  it('is ONE A4 landscape page with the design\'s words; the office copy names the code and the revision', async () => {
    const pdf = await renderSheet(sheetPaper(facts, 'office'), { front: png(40, 60), back: null }, new Date('2026-11-30T09:00:00.000Z'))
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    expect(pdfPageCount(pdf)).toBe(1)
    expect(pdf.toString('latin1')).toMatch(/\/MediaBox \[0 0 841\.89 595\.28\]/)
    const text = pdfFlatText(pdf)
    for (const word of ['Made-up touring jacket', 'MU-JKT-01 · product sheet', 'Front', 'Back', 'No picture', 'TYPE', 'Touring jacket', 'FAMILY', 'Made for Made-up Moto', 'SIZES', '50 · 52 · 54', 'MATERIAL', 'Kangaroo · Cowhide', 'PROTECTION', 'CE class A · EN 17092', 'VERSION', 'Version 1 released · Version 2 draft', 'no price on this page']) {
      expect(text, word).toContain(word)
    }
  })

  it('the portal copy: no code, no revision; a picture the PDF cannot read is an empty tile', async () => {
    const pdf = await renderSheet(sheetPaper(facts, 'portal'), { front: Buffer.from('not a picture'), back: png(30, 30) }, new Date('2026-11-30T09:00:00.000Z'))
    expect(pdfPageCount(pdf)).toBe(1)
    const text = pdfFlatText(pdf)
    expect(text).toContain('Product sheet')
    expect(text).toContain('Your design')
    expect(text).toContain('No picture')
    expect(text).not.toContain('MU-JKT-01')
    expect(text).not.toContain('VERSION')
  })

  it('a picture whose data is not whole is an empty tile, and the other one prints', async () => {
    const pdf = await renderSheet(sheetPaper(facts, 'office'), { front: damaged(), back: png(30, 30) }, new Date('2026-11-30T09:00:00.000Z'))
    expect(pdfPageCount(pdf)).toBe(1)
    expect(pdfFlatText(pdf)).toContain('No picture')
    expect(pdf.toString('latin1').match(/\/Subtype \/Image/g)).toHaveLength(1)
  })

  it('never a price: no "€" and no figure with decimals anywhere on the page (the wall)', async () => {
    for (const door of ['office', 'portal'] as const) {
      const text = pdfFlatText(await renderSheet(sheetPaper(facts, door), { front: null, back: null }, new Date('2026-11-30T09:00:00.000Z')))
      expect(text).not.toContain('€')
      expect(text).not.toMatch(/\d+[.,]\d{2}\b/)
    }
  })

  it('reads many materials: they take the lines they need on the one page, and are never pressed together', async () => {
    const materials = ['Kangaroo leather, full grain, chrome tanned, 0.9 to 1.1 mm', 'Three-dimensional breathing mesh lining', 'Elastic fabric with aramid fibres in two directions', 'Bovine leather, perforated']
    const paper = sheetPaper({ ...facts, materials }, 'office')
    const body = await renderSheet(paper, { front: null, back: null }, new Date('2026-11-17T08:00:00.000Z'))
    expect(pdfPageCount(body)).toBe(1)
    expect(pdfFlatText(body).replace(/ /g, '')).toContain(materials.join(' · ').replace(/ /g, ''))
    const scales = pdfStreams(body).flatMap((stream) => [...stream.matchAll(/([\d.]+) Tz\b/g)].map((match) => Number(match[1])))
    expect(Math.min(100, ...scales)).toBeGreaterThanOrEqual(75)
  })

  it('says how many more there are when even the smallest letters do not hold them all, and the other rows stay on the page', async () => {
    const materials = Array.from({ length: 40 }, (_, index) => `Made-up leather number ${index + 1}, full grain, chrome tanned`)
    const body = await renderSheet(sheetPaper({ ...facts, materials }, 'office'), { front: null, back: null }, new Date('2026-11-17T08:00:00.000Z'))
    const text = pdfFlatText(body)
    expect(pdfPageCount(body)).toBe(1)
    expect(text).toMatch(/\+\d+/)
    const places = pdfStreams(body).flatMap((stream) => [...stream.matchAll(/([-\d.]+) ([-\d.]+) Tm\b/g)].map((match) => Number.parseFloat(match[2]!)))
    expect(Math.min(...places)).toBeGreaterThan(20)
  })
})
