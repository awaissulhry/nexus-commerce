import type { DocumentLogo } from '@nexus/factory-domain/documents/model'
import { printablePicture } from '../branding/pictures'

/**
 * The company's logo above its name on the letters that have a painter of their own (claims, 8D and discrepancy reports, inspection papers,
 * price lists, receipts of protective gear …), as large as on every other paper (documents/look/arrange LOGO_ABOVE). It comes with the
 * company's legal data (documents/legal `letterCompany`). No logo, or one that does not open: the letter prints as it did, and never fails for it.
 */
const MAX = { width: 150, height: 42 } as const
const UNDER = 6

export async function letterLogo(company: object): Promise<Buffer | null> {
  try {
    const bytes = await (company as { readonly logo?: DocumentLogo | null }).logo?.load()
    return bytes ? await printablePicture(bytes) : null
  } catch {
    return null
  }
}

/** Paints it with its top left corner at x, y; the y where the company's name begins. */
export function paintLetterLogo(pdf: PDFKit.PDFDocument, logo: Buffer | null, x: number, y: number): number {
  if (!logo) return y
  try {
    const image = (pdf as unknown as { openImage(source: Buffer): { readonly width: number; readonly height: number } }).openImage(logo)
    const scale = Math.min(1, MAX.width / image.width, MAX.height / image.height)
    pdf.image(image as unknown as Buffer, x, y, { width: image.width * scale, height: image.height * scale })
    return y + image.height * scale + UNDER
  } catch {
    return y
  }
}
