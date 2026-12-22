import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { printPdf } from './print-pdf'

/**
 * A page that shows a PDF prints the PDF: `window.print()` there prints the page, with the viewer in it, cut at the right. The rule is read
 * from the sources; the print itself, with a frame that is a stand-in (what a browser makes of it is its own).
 */
const SRC = fileURLToPath(new URL('..', import.meta.url))
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(join(dir, entry.name)) : /\.tsx$/.test(entry.name) ? [join(dir, entry.name)] : []))

describe('a page with a PDF on it', () => {
  const pages = sources(SRC)
    .map((path) => ({ path: relative(SRC, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }))
    .filter(({ text }) => /<PdfViewer\b/.test(text))

  it('never prints the page', () => {
    expect(pages.length).toBeGreaterThan(40)
    expect(pages.filter(({ text }) => text.includes('window.print')).map(({ path }) => path)).toEqual([])
  })

  it('prints its file, on each of the pages made to print one', () => {
    expect(pages.filter(({ text }) => /\bprintPdf\(/.test(text)).map(({ path }) => path).sort()).toEqual([
      'areas/finance/receivables/statement/view/StatementPdfView.tsx',
      'areas/people/piecerates/statement/view/StatementPdfView.tsx',
      'areas/people/skills/training/certificate/view/CertificateView.tsx',
      'areas/people/skills/training/due/view/DueListView.tsx',
      'areas/plant/ppe/receipt/view/ReceiptTabView.tsx',
      'areas/plant/preventive/report/view/CheckReportView.tsx',
      'areas/plant/risk/dvr/view/DvrTabView.tsx',
      'areas/production/bundles/ticket/view/TicketPdfView.tsx',
      'areas/production/instructions/sheet/view/SheetView.tsx',
      'areas/production/work-orders/every-shift/traveller/view/TravellerPdfView.tsx',
      'areas/quality/capa/report/view/CapaReportView.tsx',
      'areas/quality/inspections/report/view/InspectionReportView.tsx',
      'areas/quality/inspections/report/view/InspectionReportsView.tsx',
      'areas/sales/mtm/worksheet/view/WorksheetView.tsx',
      'areas/sales/orders/confirmation/view/ConfirmationPdfView.tsx',
    ])
  })
})

describe('the print', () => {
  afterEach(() => vi.unstubAllGlobals())

  /** A browser that shows PDFs itself: the frames put on the page, what was printed and what opened in a tab. */
  function browser() {
    const frames: { src: string; onload: (() => void) | null; there: boolean; printed: number }[] = []
    const files = new Map<string, Blob>()
    const tabs: string[] = []
    vi.stubGlobal('navigator', { pdfViewerEnabled: true })
    vi.stubGlobal('window', { open: (address: string) => tabs.push(address) })
    vi.stubGlobal('document', {
      createElement: () => {
        const frame = { src: '', onload: null as (() => void) | null, there: false, printed: 0, tabIndex: 0, style: {}, setAttribute: () => undefined, remove: () => void (frame.there = false), contentWindow: { print: () => void (frame.printed += 1) } }
        frames.push(frame)
        return frame
      },
      body: {
        appendChild: (frame: (typeof frames)[number]) => {
          frame.there = true
          frame.onload?.()
        },
      },
    })
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: (file: Blob) => (files.set(`blob:${files.size + 1}`, file), `blob:${files.size}`), revokeObjectURL: (address: string) => void files.delete(address) }))
    return { frames, files, tabs }
  }

  it('is of the file: a frame that holds the very bytes, as a PDF; the frame before it goes', async () => {
    const { frames, files, tabs } = browser()
    const bytes = new TextEncoder().encode('%PDF-1.7 made up')
    await printPdf(bytes)
    expect(frames.map(({ src, printed, there }) => ({ src, printed, there }))).toEqual([{ src: 'blob:1', printed: 1, there: true }])
    expect(files.get('blob:1')!.type).toBe('application/pdf')
    expect(new Uint8Array(await files.get('blob:1')!.arrayBuffer())).toEqual(bytes)
    await printPdf([null, bytes])
    expect(frames.map((frame) => frame.there)).toEqual([false, true])
    expect(tabs).toEqual([])
  })

  it('reads an address first; one that does not answer opens in a tab; nothing to print is no print', async () => {
    const { frames, tabs } = browser()
    const fetch = vi.fn(async (address: string) => new Response('%PDF', { status: address.includes('gone') ? 404 : 200 }))
    vi.stubGlobal('fetch', fetch)
    await printPdf('/files/a.pdf')
    expect([fetch.mock.calls.length, frames.length, frames[0]!.printed]).toEqual([1, 1, 1])
    await printPdf('/files/gone.pdf')
    expect([frames.length, tabs]).toEqual([1, ['/files/gone.pdf']])
    await printPdf(null)
    await printPdf([null])
    expect(frames).toHaveLength(1)
  })
})
