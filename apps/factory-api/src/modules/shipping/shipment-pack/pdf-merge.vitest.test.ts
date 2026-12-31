import { deflateSync } from 'node:zlib'
import PDFDocument from 'pdfkit'
import { describe, expect, it } from 'vitest'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { mergePdfs, PdfMergeError, pdfPages, UNPACKED_MAX } from './pdf-merge'

/** A pdfkit PDF of `pages` A4 pages, each saying its text (compressed streams, a classic cross-reference). */
async function pdfkitFile(pages: number, text: string): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A4', compress: true, info: { CreationDate: new Date('2026-11-14T00:00:00Z') } })
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const done = new Promise<void>((resolve) => pdf.on('end', () => resolve()))
  for (let page = 0; page < pages; page++) {
    if (page > 0) pdf.addPage()
    pdf.font('Helvetica').fontSize(14).text(`${text} ${page + 1}`)
  }
  pdf.end()
  await done
  return Buffer.concat(chunks)
}

/** A hand-made PDF 1.5: a cross-reference STREAM with a PNG "Up" predictor, its objects inside an object stream, its MediaBox inherited. */
function xrefStreamFile(padding = 0): Buffer {
  const content = 'BT /F1 12 Tf 20 20 Td (label) Tj ET'
  // Objects 1 (catalog), 2 (pages, with the inherited MediaBox), 3 (the page) and 5 (the font) live in object stream 6.
  const inside: [number, string][] = [
    [1, '<< /Type /Catalog /Pages 2 0 R >>'],
    [2, '<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 283 425] /Resources << /Font << /F1 5 0 R >> >> >>'],
    [3, '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>'],
    [5, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'],
  ]
  let header = ''
  let bodies = ''
  for (const [number, text] of inside) {
    header += `${number} ${bodies.length} `
    bodies += `${text}\n`
  }
  bodies += ' '.repeat(padding)
  const objStm = deflateSync(Buffer.from(header + bodies, 'latin1'))
  let file = '%PDF-1.5\n'
  const at: Record<number, number> = {}
  at[4] = file.length
  file += `4 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`
  at[6] = file.length
  file += `6 0 obj\n<< /Type /ObjStm /N 4 /First ${header.length} /Filter /FlateDecode /Length ${objStm.length} >>\nstream\n${objStm.toString('latin1')}\nendstream\nendobj\n`
  // The cross-reference stream (object 7): W [1 4 1], rows for objects 0-7, each row with a PNG Up predictor byte.
  at[7] = file.length
  const rows: number[][] = [
    [0, 0, 0, 0, 0, 0],
    [2, 0, 0, 0, 6, 0],
    [2, 0, 0, 0, 6, 1],
    [2, 0, 0, 0, 6, 2],
    [1, ...be32(at[4]!), 0],
    [2, 0, 0, 0, 6, 3],
    [1, ...be32(at[6]!), 0],
    [1, ...be32(at[7]!), 0],
  ]
  const predicted: number[] = []
  rows.forEach((row, index) => {
    const previous = index > 0 ? rows[index - 1]! : row.map(() => 0)
    predicted.push(2, ...row.map((value, k) => (value - previous[k]! + 256) & 0xff))
  })
  const xref = deflateSync(Buffer.from(predicted))
  file += `7 0 obj\n<< /Type /XRef /Size 8 /W [1 4 1] /Root 1 0 R /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 6 >> /Length ${xref.length} >>\nstream\n${xref.toString('latin1')}\nendstream\nendobj\n`
  file += `startxref\n${at[7]}\n%%EOF\n`
  return Buffer.from(file, 'latin1')
}

const be32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]

describe('merging PDFs page by page (one PDF per shipment, LOG-031)', () => {
  it('merges pdfkit files and a cross-reference-stream file into one PDF of every page, in order', async () => {
    const ddt = await pdfkitFile(2, 'DDT page')
    const list = await pdfkitFile(1, 'Packing list page')
    const label = xrefStreamFile()
    const merged = mergePdfs([label, ddt, list], { title: 'SH-00001 pack' })
    expect(merged.pagesPerFile).toEqual([1, 2, 1])
    expect(merged.pages).toBe(4)
    const text = merged.pdf.toString('latin1')
    expect(text.startsWith('%PDF-1.7')).toBe(true)
    expect(text).toContain('/Title (SH-00001 pack)')
    // The label's inherited media box and fonts are written on its page.
    expect(text).toMatch(/\/Type \/Page [^]*?\/MediaBox \[0 0 283 425\]/)
    // The merged file reads back (its own classic cross-reference), page for page.
    expect(pdfPages(merged.pdf)).toBe(4)
    expect(mergePdfs([merged.pdf, label], { title: 'again' }).pages).toBe(5)
  })

  it('gives the same bytes for the same files', async () => {
    const ddt = await pdfkitFile(1, 'DDT')
    expect(mergePdfs([ddt, xrefStreamFile()], { title: 't' }).pdf.equals(mergePdfs([ddt, xrefStreamFile()], { title: 't' }).pdf)).toBe(true)
  })

  it('reads a file whose cross-reference points nowhere by its objects', async () => {
    const broken = Buffer.from((await pdfkitFile(1, 'x')).toString('latin1').replace(/startxref\s+\d+/, 'startxref\n999999'), 'latin1')
    expect(pdfPages(broken)).toBe(1)
  })

  it('unpacks the list of objects of a file up to its limit, and says no to a longer one', () => {
    expect(pdfPages(xrefStreamFile(1024 * 1024))).toBe(1)
    const long = xrefStreamFile(UNPACKED_MAX + 1)
    expect(long.length).toBeLessThan(64 * 1024)
    expect(() => mergePdfs([long], { title: 't' })).toThrow(PdfMergeError)
  })

  describe('a file costs in proportion to its size, whatever it says of itself', () => {
    /** The time a file may take here: far more than an honest one of this size needs, far less than a long list. */
    const QUICK_MS = 1_500
    const quick = <Result>(run: () => Result, most = QUICK_MS): Result => {
      const from = performance.now()
      try {
        return run()
      } finally {
        expect(performance.now() - from).toBeLessThan(most)
      }
    }
    const refused = (file: Buffer, most = QUICK_MS) => quick(() => expect(() => mergePdfs([file], { title: 't' })).toThrow(PdfMergeError), most)
    /** How long it takes to say no. */
    const took = (run: () => unknown): number => {
      const from = performance.now()
      expect(run).toThrow(PdfMergeError)
      return performance.now() - from
    }
    /** Objects 1 to n as they are given, then the trailer; without a list of objects the file is read by its objects. */
    const byObjects = (objects: readonly string[], trailer = '<< /Root 1 0 R >>') => Buffer.from(`%PDF-1.5\n${objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`).join('')}trailer\n${trailer}\n`, 'latin1')
    const PAGE = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 9 9] >>'

    /** One page, and a list of objects with lines of `widths`, saying `ranges`. */
    function listed(widths: string, ranges: string, rows: Buffer): Buffer {
      let file = '%PDF-1.5\n'
      const at: number[] = []
      for (const object of ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', PAGE]) {
        at.push(file.length)
        file += `${at.length} 0 obj\n${object}\nendobj\n`
      }
      const data = deflateSync(rows.length > 0 ? rows : Buffer.concat([Buffer.alloc(5), ...at.map((place) => Buffer.from([1, ...be32(place)]))]))
      const start = file.length
      file += `4 0 obj\n<< /Type /XRef /W [${widths}] /Index [${ranges}] /Size 5 /Root 1 0 R /Filter /FlateDecode /Length ${data.length} >>\nstream\n${data.toString('latin1')}\nendstream\nendobj\nstartxref\n${start}\n%%EOF\n`
      return Buffer.from(file, 'latin1')
    }

    it('a list that says more lines than it has: the file is read by its objects instead', () => {
      expect(pdfPages(listed('1 4 0', '0 4', Buffer.alloc(0)))).toBe(1)
      for (const file of [listed('0 0 0', '0 2000000000', Buffer.alloc(1)), listed('0 0 0', '0 1000000 '.repeat(80), Buffer.alloc(1)), listed('1 0 0', '0 600000', Buffer.alloc(600_000, 1))]) expect(quick(() => pdfPages(file))).toBe(1)
    })

    it('a long row of digits, and a long row of spaces', () => {
      refused(Buffer.from(`%PDF-1.5\n${'1'.repeat(400_000)}`, 'latin1'))
      refused(Buffer.from(`%PDF-1.5\n${'1 '.repeat(200)}${' '.repeat(400_000)}x`, 'latin1'))
    })

    it('many objects whose stream ends at one place far away', () => {
      const file = byObjects(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: 6_000 }, (_, index) => `${index + 3} 0 R`).join(' ')}] >>`, ...Array.from({ length: 6_000 }, () => '<< /Type /Page >>\nstream')])
      refused(Buffer.concat([file, Buffer.alloc(200_000, 0x20), Buffer.from('endstream')]))
    })

    it('many page trees that share one long list of pages', () => {
      // Read until the file has had all its steps: 0.6 s here, 0.7 to 0.9 s on GitHub, 1.6 s on a slow machine of theirs; 2.7 s here when no step is counted.
      // A clock alone cannot tell the last two apart. So it is held against itself: with an eighth of the steps it says no in far less than half the time, on
      // any machine; when no step is counted both take the same.
      const trees = 3_000
      const shared = trees + 3
      const kids = (from: number, count: number) => Array.from({ length: count }, (_, index) => `${from + index} 0 R`).join(' ')
      const file = byObjects(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${kids(3, trees)}] >>`, ...Array.from({ length: trees }, () => `<< /Type /Pages /Kids ${shared} 0 R >>`), `[${'2 0 R '.repeat(100_000)}]`])
      refused(file, 5_000)
      expect(took(() => pdfPages(file, 8_000_000))).toBeLessThan(took(() => pdfPages(file)) / 2)
    }, SLOW_TEST_TIMEOUT_MS)

    it('many pages that take over one long description', () => {
      const pages = 4_000
      refused(byObjects(['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Resources << /Note (${'x'.repeat(100_000)}) >> /Kids [${Array.from({ length: pages }, (_, index) => `${index + 3} 0 R`).join(' ')}] >>`, ...Array.from({ length: pages }, () => PAGE)]))
    })

    it('whoever waits says how many steps they wait for: one long list or name is not read to its end', () => {
      for (const long of [`[${'1 '.repeat(4_000_000)}]`, `/${'#41'.repeat(2_500_000)}`]) {
        // The file says that its list of objects stands there, so this is the first thing that is read.
        const file = Buffer.from(`%PDF-1.4\n1 0 obj ${long}\nendobj\nstartxref\n9\n%%EOF`, 'latin1')
        expect(took(() => pdfPages(file, 500_000))).toBeLessThan(took(() => pdfPages(file)) / 2)
      }
      expect(pdfPages(byObjects(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', PAGE]), 500_000)).toBe(1)
      // It reads the long ones to their end once, to compare: 4 of the usual 5 seconds on GitHub, and more on a slow machine of theirs.
    }, SLOW_TEST_TIMEOUT_MS)

    it('page trees one inside the other, deeper than can be followed', () => {
      const deep = 60_000
      refused(byObjects(['<< /Type /Catalog /Pages 2 0 R >>', ...Array.from({ length: deep }, (_, index) => `<< /Type /Pages /Kids [${index + 3} 0 R] >>`), PAGE]))
    })
  })

  it('refuses what is not a PDF, an encrypted file and too many pages, in words', async () => {
    expect(() => mergePdfs([Buffer.from('hello')], { title: 't' })).toThrow(PdfMergeError)
    const encrypted = Buffer.from((await pdfkitFile(1, 'x')).toString('latin1').replace('/Root', '/Encrypt 99 0 R /Root'), 'latin1')
    expect(() => mergePdfs([encrypted], { title: 't' })).toThrow('One of the files is encrypted: it cannot be merged.')
    const three = await pdfkitFile(3, 'x')
    expect(() => mergePdfs([three], { title: 't', maxPages: 2 })).toThrow('The pack would have more than 2 pages.')
    expect(() => mergePdfs([], { title: 't' })).toThrow('There is nothing to merge.')
  })
})
