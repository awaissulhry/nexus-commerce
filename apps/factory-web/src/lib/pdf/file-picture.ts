import { z } from 'zod'
import type { ApiClient } from '../api/client'
import { browserAddress } from '../api/browser-address'
import { downloadLink, fileSchema } from '../../record-panels/api'
import { readFromStore } from '../../record-panels/store'
import { pdfPageImage } from './pdf-page'

/**
 * A stored file as a picture, whatever it is: a photo or a drawing by its own address, a PDF by its first page drawn here (the order page shows
 * the same file the same way). `src` null: this browser draws no picture of it (a drawing program's file, a PDF that does not open).
 */
export interface FilePicture {
  readonly fileId: string
  readonly name: string
  readonly src: string | null
  /** A PDF's pages (the first is shown); null: no PDF, or not opened. */
  readonly pages: number | null
}

const DRAWN = /^image\/(png|jpe?g|webp|gif|avif|svg\+xml)$/i
export const isPdfFile = (file: { readonly contentType: string; readonly originalName?: string }): boolean => /^application\/pdf\b/i.test(file.contentType) || /\.pdf$/i.test(file.originalName ?? '')

/** The first page of a stored PDF, drawn `width` wide. */
export async function pdfPictureOf(api: ApiClient, fileId: string, width: number): Promise<{ readonly src: string; readonly pages: number }> {
  const { download } = await downloadLink(api, fileId)
  const { src, pages } = await pdfPageImage(await readFromStore(download), 1, width)
  return { src, pages }
}

export async function filePictureOf(api: ApiClient, fileId: string, width = 1400): Promise<FilePicture> {
  const { file } = await api.get(`/files/${encodeURIComponent(fileId)}`, { schema: z.object({ file: fileSchema }) })
  const found = { fileId, name: file.originalName, src: null, pages: null }
  if (isPdfFile(file)) {
    const page = await pdfPictureOf(api, fileId, width).catch(() => null)
    return page ? { ...found, ...page } : found
  }
  if (!DRAWN.test(file.contentType)) return found
  const { download } = await downloadLink(api, fileId)
  return { ...found, src: browserAddress(download.url) }
}

/** The file itself in a new tab, with an address of this moment (one lives 60 seconds). The tab opens with the press, so no browser stops it. */
export function openStoredFile(api: ApiClient, fileId: string): Promise<void> {
  const tab = window.open('', '_blank')
  return downloadLink(api, fileId).then(
    ({ download }) => {
      if (tab) tab.location.href = browserAddress(download.url)
      else window.open(browserAddress(download.url), '_blank', 'noopener')
    },
    (error: unknown) => {
      tab?.close()
      throw error
    },
  )
}
