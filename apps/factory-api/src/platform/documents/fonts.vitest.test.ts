import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import PDFDocument from 'pdfkit'
import { describe, expect, it } from 'vitest'
import { FACES, FONT, oneLine, printableText, useFonts } from './fonts'

// owr-s3-7: every PDF the factory API makes prints in Inter, the design system's text font. The Owner saw Arial in the PDFs:
// they printed Liberation Sans (Arial's metrics). This guard keeps Inter the only face: the names, the files, what a PDF
// embeds, and no other face named as a pdfkit font anywhere in the API's code but in fonts.ts, for the one other face a company may
// pick for its papers (a book face, Liberation Serif).

/** A small PDF made with the documents fonts, its text in `draw`. */
async function pdfWith(draw: (pdf: PDFKit.PDFDocument) => void): Promise<string> {
  const pdf = new PDFDocument({ size: 'A6', margin: 20, compress: false })
  useFonts(pdf)
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const ended = new Promise<void>((resolve) => pdf.on('end', () => resolve()))
  draw(pdf)
  pdf.end()
  await ended
  return Buffer.concat(chunks).toString('latin1')
}

describe('the letters a company may pick for its papers', () => {
  it('embeds the book face only where a paper asks for it', async () => {
    const pdf = new PDFDocument({ size: 'A6', margin: 20, compress: false })
    useFonts(pdf, 'BOOK')
    const chunks: Buffer[] = []
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
    const ended = new Promise<void>((resolve) => pdf.on('end', () => resolve()))
    pdf.font(FACES.BOOK.regular).fontSize(10).text(printableText('Fattura · Łódź · Ελληνικά', 'BOOK'))
    pdf.end()
    await ended
    const source = Buffer.concat(chunks).toString('latin1')
    expect(source).toMatch(/\/BaseFont \/[A-Z]{6}\+LiberationSerif\b/)
    expect(source).not.toMatch(/\+Inter-/)
    expect(printableText('Fattura · Łódź · Ελληνικά', 'BOOK')).toBe('Fattura · Łódź · Ελληνικά')
  })
})

describe('the PDF fonts are Inter (owr-s3-7)', () => {
  it('registers Inter regular and bold under FONT', () => {
    expect(FONT).toEqual({ regular: 'Inter', bold: 'Inter-Bold' })
    expect(Object.isFrozen(FONT)).toBe(true)
  })

  it('ships the official Inter files with their licence, and no other font file', () => {
    const folder = fileURLToPath(new URL('../../../assets/fonts', import.meta.url))
    expect(readdirSync(folder).sort()).toEqual(['Inter-Bold.ttf', 'Inter-Regular.ttf', 'LICENSE-Inter.txt', 'LICENSE-LiberationSerif.txt', 'LiberationSerif-Bold.ttf', 'LiberationSerif-Regular.ttf'])
    expect(readFileSync(join(folder, 'LICENSE-LiberationSerif.txt'), 'utf8')).toMatch(/Reserved Font Name Liberation[\s\S]*SIL Open Font License, Version 1\.1/)
    expect(readFileSync(join(folder, 'LICENSE-Inter.txt'), 'utf8')).toMatch(/The Inter Project Authors[\s\S]*SIL Open Font License, Version 1\.1/)
  })

  it('embeds Inter in a PDF, regular and bold, and no standard font', async () => {
    const source = await pdfWith((pdf) => {
      pdf.font(FONT.regular).fontSize(10).text(printableText('Giacca in pelle · Łódź · Ελληνικά · Москва'))
      pdf.font(FONT.bold).text(printableText('Totale'))
    })
    expect(source).toMatch(/\/BaseFont \/[A-Z]{6}\+Inter-Regular\b/)
    expect(source).toMatch(/\/BaseFont \/[A-Z]{6}\+Inter-Bold\b/)
    expect(source).toMatch(/\/FontFile2/)
    expect(source).not.toMatch(/\/BaseFont \/(?:[A-Z]{6}\+)?(?:Helvetica|Arial|Liberation|Times|Courier)/)
  })

  it('prints "?" for what Inter lacks, and leaves out a soft hyphen (Inter has none)', () => {
    expect(printableText('Ελληνικά · Žluťoučký kůň · Ștefănescu · Москва')).toBe('Ελληνικά · Žluťoučký kůň · Ștefănescu · Москва')
    expect(printableText('row ⋯ menu')).toBe('row ? menu')
    expect(printableText('Giac­ca')).toBe('Giacca')
    expect(printableText('東京 🙂\tok')).toBe('?? ??ok')
  })

  it('condenses a line its box cannot hold (oneLine), never cuts or wraps it', async () => {
    const value = 'MARCHIO INVENTATO ABBIGLIAMENTO TECNICO S.R.L.'
    let natural = 0
    const source = await pdfWith((pdf) => {
      pdf.font(FONT.regular).fontSize(10)
      natural = pdf.widthOfString(value)
      oneLine(pdf, value, 20, 20, 200)
      oneLine(pdf, 'Fits', 20, 40, 200)
    })
    expect(natural).toBeGreaterThan(200)
    // Only the long line is condensed, exactly to the box's width.
    const scales = [...source.matchAll(/([\d.]+) Tz/g)].map((match) => Number(match[1]))
    expect(scales).toHaveLength(1)
    expect(scales[0]).toBeCloseTo((200 / natural) * 100, 1)
    expect(scales[0]).toBeLessThan(100)
    // One text operation per line: nothing wrapped onto a second line.
    expect(source.match(/\bBT\b/g)).toHaveLength(2)
  })
})

describe('no other face is named as a pdfkit font in the API (owr-s3-7)', () => {
  const SRC = fileURLToPath(new URL('../..', import.meta.url))
  const files = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) return entry.name === 'testing' ? [] : files(path)
      return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : []
    })
  const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
  // A string that names a PDF standard face (pdfkit's built-in names), Arial or Liberation: a font a PDF would print in.
  const OTHER_FACE = /(['"`])(?:Helvetica(?:-Bold|-Oblique|-BoldOblique)?|Times-(?:Roman|Bold|Italic|BoldItalic)|Times New Roman|Courier(?:-Bold|-Oblique|-BoldOblique)?|Arial[^'"`]*|Liberation[^'"`]*)\1/

  it('finds a face named in planted source', () => {
    expect(OTHER_FACE.test(code("pdf.font('Helvetica-Bold').text('x')"))).toBe(true)
    expect(OTHER_FACE.test(code('const BOLD = "Times-Roman"'))).toBe(true)
    expect(OTHER_FACE.test(code("registerFont('LiberationSans', bytes)"))).toBe(true)
    expect(OTHER_FACE.test(code("{ font: 'Arial' }"))).toBe(true)
    expect(OTHER_FACE.test(code("{ label: 'Times reported' }"))).toBe(false)
    expect(OTHER_FACE.test(code('// prints Helvetica no more'))).toBe(false)
  })

  it('names none in apps/factory-api/src but the book face of a look', () => {
    const named = files(SRC).filter((path) => OTHER_FACE.test(code(readFileSync(path, 'utf8'))))
    expect(named.map((path) => path.slice(SRC.length))).toEqual(['platform/documents/fonts.ts'])
  })
})
