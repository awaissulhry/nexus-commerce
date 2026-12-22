import PDFDocument from 'pdfkit'
import { describe, expect, it } from 'vitest'
import { PDF_CREATOR } from '../../../platform/documents/pdf'
import { signedFileProblem } from './signed-file'

/** What a signed paper is, read from its bytes: a PDF, and not the app's own draft given back without a signature. */
const painted = (creator: string) =>
  new Promise<Buffer>((resolve) => {
    // As the app paints its papers (platform/documents/pdf.ts): compressed pages, the maker in the file's own notes.
    const pdf = new PDFDocument({ compress: true, info: { Title: 'Made-up draft', Creator: creator, Producer: creator } })
    const chunks: Buffer[] = []
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
    pdf.on('end', () => resolve(Buffer.concat(chunks)))
    pdf.text('Made-up draft')
    pdf.end()
  })

describe('a signed paper', () => {
  it('is a PDF inside, whatever its name says', () => {
    expect(signedFileProblem(Buffer.from('\x89PNG'))).toBe('NOT_PDF')
    expect(signedFileProblem(Buffer.alloc(0))).toBe('NOT_PDF')
    // Some scanners write a few bytes before the header.
    expect(signedFileProblem(Buffer.from('\r\n%PDF-1.4 made-up'))).toBeNull()
  })

  it('is never the app\'s own draft as it was printed; one signed on the screen carries its signature, a scan another maker', async () => {
    const draft = await painted(PDF_CREATOR)
    expect(signedFileProblem(draft)).toBe('OWN_DRAFT')
    expect(signedFileProblem(Buffer.concat([draft, Buffer.from('\n9 0 obj << /Type /Sig /ByteRange [0 1 2 3] >> endobj')]))).toBeNull()
    expect(signedFileProblem(await painted('Made-up scanner'))).toBeNull()
  })
})
