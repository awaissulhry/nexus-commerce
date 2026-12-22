import type { SamplePaper } from '@nexus/factory-domain/privacy/samples'

/**
 * The sample of the paper on work data, printed from a hidden frame of its own: no style of the page it is pressed on can touch it, and the
 * page stays where it is. Black on white, big enough to read and to write on.
 */

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const lines = (text: string): string => escaped(text).replace(/\n/g, '<br>')

const STYLE = '@page{margin:20mm}body{font:12pt/1.5 Arial,Helvetica,sans-serif;color:#000;margin:0}h1{font-size:18pt;line-height:1.25;margin:0 0 8mm}h2{font-size:12pt;margin:6mm 0 1mm}p{margin:0}.line{font-weight:bold;margin-bottom:6mm}.sign{margin-top:12mm}.sign p{margin-top:8mm}section{break-inside:avoid}'

export function paperHtml(paper: SamplePaper): string {
  const parts = paper.parts.map((part) => `<section><h2>${escaped(part.title)}</h2><p>${lines(part.text)}</p></section>`).join('')
  return `<!doctype html><html lang="${paper.locale}"><head><meta charset="utf-8"><title>${escaped(paper.title)}</title><style>${STYLE}</style></head><body><p class="line">${escaped(paper.line)}</p><h1>${escaped(paper.title)}</h1>${parts}<section class="sign">${paper.sign.map((line) => `<p>${escaped(line)}</p>`).join('')}</section></body></html>`
}

export function printPaper(paper: SamplePaper): void {
  const frame = document.createElement('iframe')
  frame.title = paper.title
  frame.setAttribute('aria-hidden', 'true')
  Object.assign(frame.style, { position: 'fixed', width: '0', height: '0', border: '0' })
  frame.srcdoc = paperHtml(paper)
  frame.onload = () => {
    frame.contentWindow?.print()
    window.setTimeout(() => frame.remove(), 60_000)
  }
  document.body.appendChild(frame)
}
