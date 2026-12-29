import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { openPdf, PdfTooBig } from './open-pdf'

/** One page, and a list of the file's objects with lines of `widths`, saying `ranges`. */
function listed(widths: string, ranges: string, row: Buffer): Uint8Array {
  let file = '%PDF-1.5\n'
  const at: number[] = []
  for (const object of ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 9 9] >>']) {
    at.push(file.length)
    file += `${at.length} 0 obj\n${object}\nendobj\n`
  }
  const data = deflateSync(row)
  const start = file.length
  file += `4 0 obj\n<< /Type /XRef /W [${widths}] /Index [${ranges}] /Size 5 /Root 1 0 R /Filter /FlateDecode /Length ${data.length} >>\nstream\n${data.toString('latin1')}\nendstream\nendobj\nstartxref\n${start}\n%%EOF\n`
  return Buffer.from(file, 'latin1')
}

describe('the PDF of a design opens as far as a drawing needs', () => {
  it('a list with the lines it says is read', async () => {
    expect((await openPdf(listed('1 4 0', '0 4', Buffer.alloc(20)))).getPageCount()).toBe(1)
  })

  it('a list that says more lines than a drawing has stays closed at once', async () => {
    const from = performance.now()
    for (const file of [listed('0 0 0', '0 3000000', Buffer.alloc(1)), listed('1 1 1', '0 600000', Buffer.alloc(3)), listed('0 0 0', '0 1', Buffer.alloc(1))]) await expect(openPdf(file)).rejects.toThrow(PdfTooBig)
    expect(performance.now() - from).toBeLessThan(1_500)
  })

  it('a file that takes more steps than it may stays closed, and the next one opens', async () => {
    const long = Buffer.from(`%PDF-1.5\n${'>>'.repeat(300_000)}`, 'latin1')
    const from = performance.now()
    await expect(openPdf(long, {}, undefined, 100_000)).rejects.toThrow(PdfTooBig)
    expect(performance.now() - from).toBeLessThan(1_000)
    expect((await openPdf(listed('1 4 0', '0 4', Buffer.alloc(20)))).getPageCount()).toBe(1)
  })
})
