import type { ApiClient } from '../../../../../lib/api/client'
import { browserAddress } from '../../../../../lib/api/browser-address'
import { opensHere } from '../../../../../lib/pdf/opens-here'
import { printPdf } from '../../../../../lib/print-pdf'
import { downloadLink } from '../../../../../record-panels/api'
import { readFromStore } from '../../../../../record-panels/store'

type StoredDrawing = { readonly fileId: string; readonly contentType: string; readonly name?: string | null }

/** A PDF that does not open here, so it does not print from here: `password`: a person who knows it opens the file themselves. */
export class DrawingShut extends Error {
  constructor(
    readonly file: { readonly name: string; readonly bytes: Uint8Array },
    readonly password: boolean,
  ) {
    super('The drawing does not open.')
  }
}

/**
 * Stored drawings, read whole, opened and ready: their print. What cannot be read, or does not open, fails here, before anybody says that it was printed: the
 * browser would ask for the password in a frame that nobody sees. All PDFs are ONE print (one
 * after the other would throw the first away), each page at its own size; the pictures are one print too, each on a sheet. Browser only.
 */
export async function printableOf(api: ApiClient, drawings: readonly StoredDrawing[]): Promise<() => Promise<void>> {
  const isPdf = (drawing: StoredDrawing): boolean => drawing.contentType === 'application/pdf'
  const pdfs = await Promise.all(drawings.filter(isPdf).map(async (drawing) => readFromStore((await downloadLink(api, drawing.fileId)).download)))
  for (const [index, drawing] of drawings.filter(isPdf).entries()) {
    const opens = await opensHere(pdfs[index]!)
    if (opens !== 'YES') throw new DrawingShut({ name: drawing.name ?? '', bytes: pdfs[index]! }, opens === 'PASSWORD')
  }
  const pictures = await Promise.all(drawings.filter((drawing) => !isPdf(drawing)).map(async (drawing) => browserAddress((await downloadLink(api, drawing.fileId)).download.url)))
  const sheets = pictures.length > 0 ? await pictureSheets(pictures) : null
  return async () => {
    sheets?.contentWindow?.print()
    if (pdfs.length > 0) await printPdf(pdfs)
  }
}

/** The pictures of the last print. They stay until the next one: a person may leave the print window open for a long time. */
let last: HTMLIFrameElement | null = null

/** Each picture on a sheet of its own, drawn and not seen. */
export async function pictureSheets(sources: readonly string[]): Promise<HTMLIFrameElement> {
  last?.remove()
  const frame = document.createElement('iframe')
  last = frame
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0' })
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve()
    frame.srcdoc = '<!doctype html><title></title>'
    document.body.appendChild(frame)
  })
  const paper = frame.contentDocument!
  const style = paper.createElement('style')
  style.textContent = '@page { margin: 10mm } html, body { margin: 0 } img { display: block; max-width: 100%; max-height: 95vh; margin: 0 auto; break-after: page } img:last-child { break-after: auto }'
  paper.head.append(style)
  await Promise.all(
    sources.map(
      (source) =>
        new Promise<void>((resolve, reject) => {
          const picture = paper.createElement('img')
          picture.onload = () => resolve()
          picture.onerror = () => reject(new Error('The drawing could not be read.'))
          picture.src = source
          paper.body.append(picture)
        }),
    ),
  )
  return frame
}
