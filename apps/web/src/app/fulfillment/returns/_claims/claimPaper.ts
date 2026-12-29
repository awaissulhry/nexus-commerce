/** The proof of a claim on paper: the facts, the text in both languages and the photos. The browser saves it as a PDF. `claimHtml` is pure. */
import type { ClaimDetail } from '@nexus/shared/returns'
import { cash } from '../_lib/words'

const safe = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export function claimHtml(claim: ClaimDetail): string {
  const { row, proof, text } = claim
  const product = row.product ? [row.product.name, row.product.colour, row.product.size, row.product.sku].filter(Boolean).join(', ') : ''
  const facts = [['Claim', row.title], ['To', row.who], ['Order', row.order?.number ?? ''], ['Product', product], ['Amount', row.amountHidden ? 'Hidden for the person who printed this' : cash(row.amount)]].filter(([, value]) => value)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${safe(`Claim ${row.order?.number ?? row.title}`)}</title><style>@page{size:A4;margin:16mm}body{margin:0;font:11pt/1.45 sans-serif;color:#000;overflow-wrap:anywhere}h1{margin:0 0 5mm;font-size:17pt}h2{margin:7mm 0 2mm;font-size:12pt}dl{display:grid;grid-template-columns:28mm minmax(0,1fr);gap:1mm 4mm;margin:0}dt{font-weight:700}dd{margin:0}dd[data-one]{white-space:nowrap}figure{display:inline-block;width:80mm;margin:0 4mm 5mm 0;break-inside:avoid;vertical-align:top}img{max-width:80mm;max-height:80mm}figcaption{font-size:9pt}</style></head><body><h1>${safe(row.title)}</h1><dl>${facts.map(([name, value]) => `<dt>${safe(name)}</dt><dd${name === 'Order' || name === 'Amount' ? ' data-one' : ''}>${safe(value)}</dd>`).join('')}</dl><h2>What happened</h2><ul>${proof.filter((one) => one.ok).map((one) => `<li><b>${safe(one.words)}</b> · ${safe(one.sub)}</li>`).join('')}</ul><h2>The text</h2><p>${safe(text.own)}</p>${text.en && text.en !== text.own ? `<p>${safe(text.en)}</p>` : ''}${proof.some((one) => one.photo) ? `<h2>Photos</h2>${proof.filter((one) => one.photo).map((one) => `<figure><img src="${safe(one.photo!)}" alt=""><figcaption>${safe(one.words)} · ${safe(one.sub)}</figcaption></figure>`).join('')}` : ''}</body></html>`
}
export function printClaim(claim: ClaimDetail): void {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;inline-size:0;block-size:0;border:0'
  frame.setAttribute('aria-hidden', 'true')
  frame.srcdoc = claimHtml(claim)
  // `load` waits for the photos.
  frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); window.setTimeout(() => frame.remove(), 60_000) }
  document.body.appendChild(frame)
}
