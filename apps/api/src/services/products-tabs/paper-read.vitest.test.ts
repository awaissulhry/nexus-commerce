/** The words of a PDF and what a law paper says about itself. Every name and number is invented. */
import PDFDocument from 'pdfkit'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { dayIn, nothingRead, readPaper } from './paper-read.js'
import { pdfText } from './pdf-text.js'

const FONT = join(__dirname, '../../../assets/fonts/Inter-Regular.ttf')
const pdf = (lines: string[], font?: string, pages = 1) => new Promise<Buffer>((resolve) => { const doc = new PDFDocument(), parts: Buffer[] = []; doc.on('data', (b: Buffer) => parts.push(b)); doc.on('end', () => resolve(Buffer.concat(parts))); if (font) doc.font(font); lines.forEach((l) => doc.text(l)); for (let i = 1; i < pages; i++) doc.addPage(); doc.end() })
const PAPER = ['Testhaus Nord', 'EU TYPE-EXAMINATION CERTIFICATE', 'Certificate No.: 0000-PPE-27-0093', 'The garment follows EN 17092-3:2020', 'Class AA', 'Issued by: Testhaus Nord, 0000', 'Date of issue: 05/01/2027', 'Valid until: 4 January 2032']

describe('a law paper', () => {
  it('🔴 is read from the PDF itself: standard letters and letters with a table of their own', async () => {
    for (const font of [undefined, FONT]) {
      const read = await pdfText(await pdf(PAPER, font, 4))
      expect(read?.pages).toBe(4)
      expect(readPaper(read!.text)).toEqual({ kind: 'CE', number: '0000-PPE-27-0093', rule: 'EN 17092-3:2020', level: 'AA', givenBy: 'Testhaus Nord, 0000', from: '2027-01-05', until: '2032-01-04' })
    }
  })
  it('Italian and German papers, protectors, a declaration, a leather test', () => {
    expect(readPaper('Certificato di esame UE del tipo n. IT-4471/27\nEN 1621-2:2014 Livello 2\nData di rilascio: 12.03.2026\nScadenza: 11.03.2031')).toMatchObject({ kind: 'EN_1621', number: 'IT-4471/27', rule: 'EN 1621-2:2014', level: 'level 2', from: '2026-03-12', until: '2031-03-11' })
    expect(readPaper('EU-Konformitätserklärung\nEN 13594:2015')).toMatchObject({ kind: 'EU_DECLARATION', rule: 'EN 13594:2015', until: null })
    expect(readPaper('Test report no. LB-20931\nChromium VI in leather, REACH')).toMatchObject({ kind: 'REACH', number: 'LB-20931' })
  })
  it('🔴 what is not there stays empty: no guess, no day that does not exist', async () => {
    expect(nothingRead(readPaper('Hello, this is a price list for the winter.'))).toBe(true)
    expect([dayIn('31/02/2027'), dayIn('5 May 2027'), dayIn('2027-01-05'), dayIn('ref 12.2027')]).toEqual([null, '2027-05-05', '2027-01-05', null])
    expect(await pdfText(Buffer.from('not a pdf'))).toBeNull()
  })
})
