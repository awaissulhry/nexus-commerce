/**
 * Outbound › End of day — the handover list: one paper for each carrier with the parcels that go with its driver, to be signed.
 *
 *   handoverHtml    pure: a title, how many parcels, one row for each (tracking number · order · service), one place to sign. Several
 *                   carriers print as several papers. No buyer, no address, no price: the paper leaves the house.
 *   printHandover   prints it in a hidden frame, so the page behind stays as it is.
 *
 * It is printed before the parcels are marked shipped (the card of the carrier) or right after it (the "marked shipped" notice).
 */
import type { ShipRow } from '../../shipments/_ship/shipmentsModel'
import { byCarrier, clock, daySubtitle, parcelWords } from './endOfDayModel'

type HandoverRow = Pick<ShipRow, 'id' | 'carrierCode' | 'serviceName' | 'trackingNumber' | 'trackingCarrier' | 'order' | 'warehouse'>

const safe = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** "BRT Express", else the carrier a person typed with its number; a parcel with neither shows none. */
const serviceOf = (row: HandoverRow) => row.serviceName?.trim() || row.trackingCarrier?.trim() || ''

const STYLE = '@page{size:A4;margin:14mm}*{box-sizing:border-box}body{margin:0;font:11pt/1.4 sans-serif;color:#000;overflow-wrap:anywhere}'
  + 'section{break-after:page}section:last-child{break-after:auto}h1{margin:0;font-size:18pt}p{margin:1mm 0 5mm}table{width:100%;border-collapse:collapse}'
  + 'thead{display:table-header-group}tr{break-inside:avoid}th,td{padding:1.6mm 2mm;border-bottom:.3mm solid #999;text-align:left;vertical-align:top}'
  + 'th{border-bottom:.5mm solid #000}.n{width:12mm;text-align:right;white-space:nowrap}.sign{display:grid;grid-template-columns:1fr 1fr;gap:12mm;margin-top:14mm;break-inside:avoid}'
  + '.sign div{border-top:.3mm solid #000;padding-top:1.5mm;font-size:9.5pt}'

export function handoverHtml(rows: readonly HandoverRow[], now: Date, note?: string | null): string {
  const paper = ({ code, name, count }: { code: string; name: string; count: number }) => {
    // The same service together: a driver counts one heap at a time.
    const mine = rows.filter((r) => r.carrierCode === code)
      .sort((a, b) => serviceOf(a).localeCompare(serviceOf(b)) || (a.trackingNumber ?? '').localeCompare(b.trackingNumber ?? ''))
    const from = [...new Set(mine.flatMap((r) => (r.warehouse ? [`${r.warehouse.code} · ${r.warehouse.name}`] : [])))].join(', ')
    // "7 × BRT Express · 4 × GLS Business Parcel": behind one carrier stand several drivers, each takes one heap.
    const heaps = new Map<string, number>()
    for (const r of mine) heaps.set(serviceOf(r) || 'no service named', (heaps.get(serviceOf(r) || 'no service named') ?? 0) + 1)
    const services = heaps.size > 1 ? [...heaps].map(([service, n]) => `${n} × ${service}`).join(' · ') : ''
    const lines = mine.map((r, i) => `<tr><td class="n">${i + 1}</td><td>${safe(r.trackingNumber?.trim() || 'No tracking number')}</td><td>${safe(r.order?.channelOrderId || 'No order')}</td><td>${safe(serviceOf(r))}</td></tr>`).join('')
    return `<section><h1>Handover list · ${safe(name)}</h1><p><b>${parcelWords(count)}</b> · ${safe(daySubtitle(now, null))} ${now.getFullYear()}, ${clock(now)}${from ? ` · from ${safe(from)}` : ''}${services ? `<br>${safe(services)}` : ''}${note ? `<br>${safe(note)}` : ''}</p>`
      + `<table><thead><tr><th class="n">No.</th><th>Tracking number</th><th>Order</th><th>Service</th></tr></thead><tbody>${lines}</tbody></table>`
      + `<div class="sign"><div>Handed over by, name and signature</div><div>Taken by the driver: name, signature and time</div></div></section>`
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Handover list</title><style>${STYLE}</style></head><body>${byCarrier(rows).map(paper).join('')}</body></html>`
}

export function printHandover(rows: readonly HandoverRow[], now: Date, note?: string | null): void {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;inline-size:0;block-size:0;border:0'
  frame.setAttribute('aria-hidden', 'true')
  frame.srcdoc = handoverHtml(rows, now, note)
  frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); window.setTimeout(() => frame.remove(), 60_000) }
  document.body.appendChild(frame)
}
