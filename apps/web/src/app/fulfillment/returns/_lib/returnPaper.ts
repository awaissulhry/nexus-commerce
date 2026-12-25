/**
 * The return paper: one A6 sheet per return with its number as a bar code, for the parcel or the shelf. The scan station reads it.
 * `paperHtml` is pure; `printPapers` prints it in a hidden frame, so the page behind stays as it is.
 */
import { CODE128_QUIET_MODULES, code128Bars, encodeCode128 } from '@nexus/shared/barcode'
import type { ReturnRow } from '@nexus/shared/returns'
import { pieceTitle, sizeWords } from './words'

const safe = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** The bars with their quiet zone; nothing when a number cannot be a bar code (its text stands on the paper all the same). */
function bars(value: string): string {
  const code = encodeCode128(value)
  if (!code) return ''
  const path = code128Bars(code).map(([x, width]) => `M${x} 0h${width}v1h-${width}z`).join('')
  return `<svg viewBox="0 0 ${code.modules + CODE128_QUIET_MODULES * 2} 1" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="${safe(value)}"><path d="${path}"/></svg>`
}
export function paperHtml(rows: ReadonlyArray<Pick<ReturnRow, 'number' | 'order' | 'channelName' | 'pieces' | 'reason'>>): string {
  const sheet = (row: (typeof rows)[number]) => `<section><h1>Return ${safe(row.number)}</h1>${bars(row.number)}<p>${safe([row.channelName, row.order && `order ${row.order.number}`].filter(Boolean).join(' · '))}</p><ul>${row.pieces.map((p) => `<li><b>${safe(pieceTitle(p))}</b> ${safe(sizeWords(p) || `× ${p.quantity}`)}<br><small>${safe(p.sku)}</small></li>`).join('')}</ul><p>${safe(row.reason.words)}</p><footer>Put this paper into the parcel.</footer></section>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Return paper</title><style>@page{size:105mm 148mm;margin:8mm}*{box-sizing:border-box}body{margin:0;font:12pt/1.4 sans-serif;color:#000;overflow-wrap:anywhere}section{break-after:page}section:last-child{break-after:auto}h1{margin:0 0 4mm;font-size:17pt}svg{display:block;width:100%;height:22mm}ul{margin:3mm 0;padding-left:5mm}small{letter-spacing:.02em}footer{margin-top:5mm;font-size:10pt}</style></head><body>${rows.map(sheet).join('')}</body></html>`
}
export function printPapers(rows: Parameters<typeof paperHtml>[0]): void {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;inline-size:0;block-size:0;border:0'
  frame.setAttribute('aria-hidden', 'true')
  frame.srcdoc = paperHtml(rows)
  frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); window.setTimeout(() => frame.remove(), 60_000) }
  document.body.appendChild(frame)
}
