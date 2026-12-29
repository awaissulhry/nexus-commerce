import { crc32, deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { TechPackPaper } from '@nexus/factory-domain/product/techpack/paper'
import { pdfFlatText, pdfPageCount, pdfStreams } from '../../../platform/documents/testing/pdf-text'
import { renderTechPack } from './pdf'

/**
 * The tech pack painter (B-W2b-230; PRD-131, PRD-138) on a made-up paper: no database, no file store. owr-s4-7s (round 38
 * techPdfPages): the design's head on every page ("TECH PACK", the name and code, "Revision N (draft) · Version N.x", "For: …",
 * "Scan for the / newest version"), the foot "No price and no cost on any page." with "Page n of m", logos as letters on the
 * pictures; the answer carries the number of pages. Wall: no "€", no price figure, no cost amount on any page.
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
const PNG = png(40, 30)
/** A picture with a see-through part, and its data is not whole. */
const damaged = (): Buffer => {
  const whole = png(30, 30)
  whole[25] = 6
  return whole
}
const PICTURE = '01900000-0000-7000-8000-0000000000e1'
const MISSING = '01900000-0000-7000-8000-0000000000e2'

const paper: TechPackPaper = {
  language: 'en',
  title: 'TECH PACK',
  styleLine: 'Made-up jacket · SEED-JKT-01',
  versionLine: 'Revision 2 (draft) · Version 2.1',
  audienceLine: 'For: Workshop',
  qr: 'https://factory.example/tech-pack/01ABCDEFGH',
  code: 'TP 01ABC-DEFGH',
  qrWords: ['Scan for the', 'newest version'],
  banner: 'Revision 2 is a draft: it can change before it is released.',
  sections: [
    { section: 'COVER', title: '1 · Cover', blocks: [{ kind: 'facts', facts: [{ label: 'Style', value: 'SEED-JKT-01' }] }, { kind: 'notes', title: 'Description', notes: ['word '.repeat(2400)] }] },
    {
      section: 'SKETCHES',
      title: '2 · Pictures with pins',
      blocks: [
        {
          kind: 'pictures',
          pictures: [
            { fileId: PICTURE, caption: 'Front · Front flat', callouts: [{ n: 1, x: '0.5', y: '0.5', text: 'Double stitch, 4 mm' }], marks: [{ letter: 'A', x: 0.62, y: 0.35 }] },
            { fileId: MISSING, caption: 'Back · Back flat', callouts: [], marks: [] },
          ],
          missing: 'Picture not in the PDF: open the current tech pack.',
        },
      ],
    },
    {
      section: 'BOM',
      title: '4 · Materials',
      blocks: [
        {
          kind: 'table',
          table: {
            title: 'Shell',
            columns: [
              { label: 'No.', width: 100, align: 'left' },
              { label: 'Material', width: 900, align: 'left' },
            ],
            rows: Array.from({ length: 80 }, (_, index) => [String((index + 1) * 10), `SEED-MAT-${index}`]),
            empty: 'Nothing to show.',
          },
        },
      ],
    },
  ],
  footer: { printed: 'Printed on 10 Nov 2026, 10:00', page: 'Page {page} of {pages}', continued: 'continued', scan: 'Scan for the newest version', promise: 'No price and no cost on any page.' },
  meta: { title: 'TECH PACK SEED-JKT-01 2.1', subject: 'Made-up jacket · SEED-JKT-01', createdAt: '2026-11-10T09:00:00.000Z' },
}

describe('the tech pack PDF painter', () => {
  it('prints the header with the QR code on every page, pictures with their callouts or why not, long notes and tables across pages', async () => {
    const { body: pdf, pages: counted } = await renderTechPack(paper, new Map([[PICTURE, PNG]]))
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    const pages = pdfPageCount(pdf)
    expect(pages).toBeGreaterThan(2)
    // owr-s4-7s: the answer says how many pages the PDF has.
    expect(counted).toBe(pages)
    const text = pdfFlatText(pdf)
    // The code under the QR: once per page, also on a page pdfkit added by itself for the long note.
    expect(text.split('TP 01ABC-DEFGH').length - 1).toBe(pages)
    expect(text).toContain('1. Double stitch, 4 mm')
    expect(text).toContain('Picture not in the PDF: open the current tech pack.')
    expect(text).toContain('SEED-MAT-79')
    expect(text).toContain(`Page ${pages} of ${pages}`)
    // owr-s4-7s: the design's head and foot on EVERY page; the logo's letter on the picture.
    expect(text.split('Scan for the').length - 1).toBeGreaterThanOrEqual(pages)
    expect(text.split('newest version').length - 1).toBeGreaterThanOrEqual(pages)
    expect(text.split('No price and no cost on any page.').length - 1).toBe(pages)
    expect(text.split('For: Workshop').length - 1).toBe(pages)
    expect(text.split('Version 2.1').length - 1).toBe(pages)
    // The wall: no currency sign and no amount on any page.
    expect(text).not.toMatch(/€|EUR \d|\d+[.,]\d{2} ?€/)
    // The picture is an image object in the file.
    expect(pdf.toString('latin1')).toMatch(/\/Subtype\s*\/Image/)
  })

  it('a picture whose data is not whole prints its caption and why, as one that is missing', async () => {
    const { body: pdf } = await renderTechPack(paper, new Map([[PICTURE, damaged()]]))
    const text = pdfFlatText(pdf)
    expect(text).toContain('Front · Front flat')
    expect(text.split('Picture not in the PDF: open the current tech pack.')).toHaveLength(3)
  })

  it('reads a long name, whom it is for and a long code: smaller, on more lines, never pressed together or over each other', async () => {
    const long = {
      ...paper,
      banner: null,
      sections: [],
      styleLine: 'Made-up racing suit of perforated kangaroo leather, two pieces, made for an airbag, season 2027 · SEED-ENDURANCE-2027-PRO-BLACK',
      audienceLine: 'For: Customer · SEED-CUSTOMER-01 · Made-up International Company for Protective Garments of Motorcycle Riders mbH & Co. KG',
      code: 'SEED-ENDURANCE-2027-PRO-BLACK',
    }
    const { body, pages } = await renderTechPack(long, new Map())
    expect(pages).toBe(1)
    // Whole words, in lines of their own; pressed letters have a scale (Tz) under 75.
    const text = pdfFlatText(body).replace(/ /g, '')
    for (const said of [long.styleLine, long.audienceLine, long.code]) expect(text, said).toContain(said.replace(/ /g, ''))
    const scales = pdfStreams(body).flatMap((stream) => [...stream.matchAll(/([\d.]+) Tz\b/g)].map((match) => Number(match[1])))
    expect(Math.min(100, ...scales)).toBeGreaterThanOrEqual(75)
  })
})
