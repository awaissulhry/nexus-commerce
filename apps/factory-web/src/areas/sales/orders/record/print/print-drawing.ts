import type { ApiClient } from '../../../../../lib/api/client'
import { browserAddress } from '../../../../../lib/api/browser-address'
import { printPdf } from '../../../../../lib/print-pdf'
import { downloadLink } from '../../../../../record-panels/api'
import { readFromStore } from '../../../../../record-panels/store'

/**
 * A stored drawing, read whole and ready: its print. What cannot be read fails here, before anybody says that it was printed. A PDF prints all its pages at
 * their own size; a picture fills one sheet. Browser only.
 */
export async function printableOf(api: ApiClient, drawing: { readonly fileId: string; readonly contentType: string }): Promise<() => Promise<void>> {
  const { download } = await downloadLink(api, drawing.fileId)
  if (drawing.contentType === 'application/pdf') {
    const bytes = await readFromStore(download)
    return () => printPdf(bytes)
  }
  const frame = await pictureSheet(browserAddress(download.url))
  return async () => {
    frame.contentWindow?.print()
  }
}

/** The picture on a sheet of its own, drawn and not seen. */
function pictureSheet(src: string): Promise<HTMLIFrameElement> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0' })
    frame.onload = () => {
      const paper = frame.contentDocument!
      const style = paper.createElement('style')
      style.textContent = '@page { margin: 10mm } html, body { margin: 0 } img { display: block; max-width: 100%; max-height: 95vh; margin: 0 auto }'
      paper.head.append(style)
      const picture = paper.createElement('img')
      picture.onload = () => resolve(frame)
      picture.onerror = () => {
        frame.remove()
        reject(new Error('The drawing could not be read.'))
      }
      picture.src = src
      paper.body.append(picture)
    }
    frame.srcdoc = '<!doctype html><title></title>'
    document.body.appendChild(frame)
  })
}
