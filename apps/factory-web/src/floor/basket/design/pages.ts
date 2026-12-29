import { pdfPageImage } from '../../../lib/pdf/pdf-page'
import { nowHere, PDF_TO_WORK_FROM, storeBytes } from '../../../lib/pdf/held-pdf'
import { storeAddressOf } from '../../../lib/store-address/address'
import type { BasketPicture } from '../api'

/** A design opened to work from: how many pages it has, the first one drawn, and any other one. The file is read once: its address lives a minute. */
export interface PageDrawer {
  readonly count: number
  readonly first: string
  page(number: number): Promise<string>
}

export async function drawnPages(design: Pick<BasketPicture, 'src' | 'contentType'>): Promise<PageDrawer> {
  if (!/^application\/pdf\b/i.test(design.contentType ?? '')) return { count: 1, first: design.src, page: () => Promise.resolve(design.src) }
  const bytes = await storeBytes(design.src)
  nowHere(storeAddressOf(design.src)?.identity)
  const first = await pdfPageImage(bytes, 1, PDF_TO_WORK_FROM)
  return { count: first.pages, first: first.src, page: async (number) => (await pdfPageImage(bytes, number, PDF_TO_WORK_FROM)).src }
}
