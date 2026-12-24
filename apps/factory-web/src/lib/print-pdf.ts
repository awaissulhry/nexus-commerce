import { canShowPdfInline, openPdf } from '@nexus/ui/components/PdfViewer/index'
import { loadPdfJs } from './pdf/load-pdfjs'
import { isDead } from './store-address/address'
import { freshAddress } from './store-address/fresh'

/**
 * Prints a PDF, not the page it is shown on: every sheet whole, at its own size (`window.print()` prints the page with the viewer in it).
 * The file goes into a hidden frame and that frame is printed. Several files are ONE print, in their order; the browser joins no files, so
 * their sheets are drawn into the frame one after the other. A browser that shows no PDF of its own (Android Chrome) gets them drawn too.
 * Browser only; nothing is stored. A page that is real HTML keeps `window.print()`.
 */
export type PrintablePdf = Uint8Array | string

/** Dots of a drawn sheet for each point of its paper: 216 to the inch, small letters stay sharp. */
const DRAWN = 3

/** The frame of the last print. It stays until the next one: a person may leave the print window open for a long time. */
let drop: (() => void) | null = null

/** One file, or several (`null`: not there, left out). An address is read first. */
export async function printPdf(pdf: PrintablePdf | null | readonly (PrintablePdf | null)[], /** `tab` false: what cannot be printed from here is an error, and opens nothing. */ { tab = true }: { readonly tab?: boolean } = {}): Promise<void> {
  const files = (typeof pdf === 'string' || pdf instanceof Uint8Array || pdf === null ? [pdf] : pdf).filter((file): file is PrintablePdf => file !== null)
  if (files.length === 0) return
  try {
    const read = await Promise.all(files.map(bytesOf))
    if (read.length === 1 && canShowPdfInline(navigator)) printFile(read[0]!)
    else await printDrawn(read)
  } catch (error) {
    if (!tab) throw error
    // It can not be printed from here: the person gets it in a tab of its own.
    for (const file of files) window.open(typeof file === 'string' ? file : addressOf(file), '_blank', 'noopener')
  }
}

async function bytesOf(file: PrintablePdf): Promise<Uint8Array> {
  if (typeof file !== 'string') return file
  // An address of the file store lives for some minutes only.
  const url = isDead(file, Date.now()) ? ((await freshAddress(file, false)) ?? file) : file
  const answer = await fetch(url, { credentials: url.startsWith('/') ? 'same-origin' : 'omit', cache: 'no-store' })
  if (!answer.ok) throw new Error(`The file store answered ${answer.status}.`)
  return new Uint8Array(await answer.arrayBuffer())
}

const addressOf = (bytes: Uint8Array): string => URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))

function hiddenFrame(gone?: () => void): HTMLIFrameElement {
  drop?.()
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.tabIndex = -1
  Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0' })
  drop = () => {
    drop = null
    frame.remove()
    gone?.()
  }
  return frame
}

function printFile(bytes: Uint8Array): void {
  const url = addressOf(bytes)
  const frame = hiddenFrame(() => URL.revokeObjectURL(url))
  frame.onload = () => {
    try {
      frame.contentWindow?.print()
    } catch {
      window.open(url, '_blank', 'noopener')
    }
  }
  frame.src = url
  document.body.appendChild(frame)
}

async function printDrawn(files: readonly Uint8Array[]): Promise<void> {
  const frame = hiddenFrame()
  await new Promise<void>((resolve) => {
    frame.onload = () => resolve()
    frame.srcdoc = '<!doctype html><title></title>'
    document.body.appendChild(frame)
  })
  const paper = frame.contentDocument!
  const style = paper.createElement('style')
  paper.head.append(style)
  const rules = ['@page { margin: 0 } html, body { margin: 0 } canvas { display: block; break-after: page } canvas:last-child { break-after: auto }']
  const sizes = new Map<string, string>()
  for (const bytes of files) {
    const { promise } = openPdf(loadPdfJs, bytes)
    const pdf = await promise
    try {
      for (let number = 1; number <= pdf.numPages; number += 1) {
        const page = await pdf.getPage(number)
        const { width, height } = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: DRAWN })
        const canvas = paper.createElement('canvas')
        canvas.width = Math.round(viewport.width)
        canvas.height = Math.round(viewport.height)
        const canvasContext = canvas.getContext('2d')
        if (!canvasContext) throw new Error('no canvas')
        await page.render({ canvasContext, canvas, viewport }).promise
        // Each sheet on paper of its own size: a landscape one between two upright ones too.
        const size = `${width}pt ${height}pt`
        if (!sizes.has(size)) {
          const name = `sheet${sizes.size}`
          sizes.set(size, name)
          rules.push(`@page ${name} { size: ${size}; margin: 0 } .${name} { page: ${name}; width: ${width}pt; height: ${Math.floor(height * 100 - 10) / 100}pt }`)
        }
        canvas.className = sizes.get(size)!
        paper.body.append(canvas)
      }
    } finally {
      void pdf.destroy?.()
    }
  }
  style.textContent = rules.join('\n')
  frame.contentWindow!.print()
}
