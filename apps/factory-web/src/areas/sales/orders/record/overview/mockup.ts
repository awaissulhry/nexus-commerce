import type { Translate } from '../../../../../lib/i18n/messages'
import type { Placements } from '../print/api'
import type { PageMm } from '../print/place/model'

/**
 * owr-s2-4 step 1 (O7; prototype ui.js mockViewer, mockFile) — the Overview's mockup viewer, pure: one design page a line (S3's print
 * read `pages`, in the order's line order), its file name (the line's artwork file of the same id the reader may open; else the line's
 * label — never a made-up name), and the page's size in words ("A4 page" for an A4, else its millimetres).
 */
export interface MockPage {
  readonly salesOrderLineId: string
  readonly label: string
  readonly fileId: string
  readonly contentType: string | null
  /** The design file's name ("Custom-suit-mockup-1.pdf"), else the line's label. */
  readonly name: string
  /** owr-s3-25 (25A): the number under the page's code (the placements read's `codeNumber`); empty: none said. */
  readonly codeNumber: string
}

export function mockPagesOf(read: Pick<Placements, 'pages'>, lines: readonly { readonly id: string; readonly artwork?: readonly { readonly fileId: string; readonly name: string }[] | undefined }[]): MockPage[] {
  const order = new Map(lines.map((line, index) => [line.id, index]))
  return [...read.pages]
    .sort((a, b) => (order.get(a.salesOrderLineId) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.salesOrderLineId) ?? Number.MAX_SAFE_INTEGER))
    .map((page) => {
      const file = lines.find((line) => line.id === page.salesOrderLineId)?.artwork?.find((entry) => entry.fileId === page.fileId) ?? lines.flatMap((line) => line.artwork ?? []).find((entry) => entry.fileId === page.fileId)
      return { salesOrderLineId: page.salesOrderLineId, label: page.label, fileId: page.fileId, contentType: page.contentType, name: file?.name ?? page.label, codeNumber: page.codeNumber ?? '' }
    })
}

/** An A4 within 3 mm, upright or across. */
const isA4 = (page: PageMm): boolean => {
  const [short, long] = page.widthMm <= page.heightMm ? [page.widthMm, page.heightMm] : [page.heightMm, page.widthMm]
  return Math.abs(short - 210) <= 3 && Math.abs(long - 297) <= 3
}

/** "A4" for an A4 page (and while the page draws: the print sheet's page), else "200 × 280 mm". */
export function pageSizeWordsOf(page: PageMm | null, f: Translate): string {
  if (!page || isA4(page)) return f('owr.mock.a4')
  return f('owr.mock.mm', { w: Math.round(page.widthMm), h: Math.round(page.heightMm) })
}
