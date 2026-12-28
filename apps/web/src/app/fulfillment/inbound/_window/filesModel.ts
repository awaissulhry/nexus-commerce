/**
 * ISR v2 IN-6 — the window's Files tab (board I16 WindowFiles). Pure: no React, no fetch.
 *
 *   fileRows      every file of the shipment, newest first: kind · name (a link) · the link shortened · who + when;
 *                 photos taken in Receive (each line's photoUrls) show here too, "from Receive". A paper that says what we
 *                 pay (an invoice, a customs paper of somebody else) comes without its address for a person who may not see that: its row says why
 *   addFileBody   POST /fulfillment/inbound/:id/attachments { kind, url, filename } — "Added by" is the signed-in person
 *                 (the server takes it from the session, never from the body)
 *   uploadPath    POST …/attachments/upload?kind= (one file, multipart): kept where the papers of an order are kept
 *   removePath    DELETE …/attachments/:fileId: the row goes, the history says who took it off. Not for a photo from Receive (it is on
 *                 the line), nor for a paper that says what we pay when this person may not see that and did not add it themself
 */
import { shortDay } from '../_arrivals/arrivalsModel'
import { fileHeld } from '../../replenishment/_buying/buyingWords'
import { actorWords, type WindowShipment } from './windowModel'

export interface WindowFile {
  id: string
  kind: string
  /** null: it says what we pay, and this person may not see that. */
  url: string | null
  filename?: string | null
  contentType?: string | null
  sizeBytes?: number | null
  uploadedBy?: string | null
  uploadedByName?: string | null
  uploadedAt: string
}

export const FILE_KINDS = [
  { code: 'INVOICE', word: 'Invoice' },
  { code: 'PACKING', word: 'Packing list' },
  { code: 'CUSTOMS', word: 'Customs' },
  { code: 'ASN', word: 'ASN' },
  { code: 'PHOTO', word: 'Photo' },
  { code: 'OTHER', word: 'Other' },
] as const
export type FileKind = (typeof FILE_KINDS)[number]['code']

export function kindWords(kind: string): string {
  return FILE_KINDS.find((k) => k.code === kind.toUpperCase())?.word ?? 'Other'
}

/** The server's own limit (services/supply/inbound-files.ts). */
export const FILE_MAX_BYTES = 20 * 1024 * 1024
export const uploadPath = (shipmentId: string, kind: string) => `/fulfillment/inbound/${encodeURIComponent(shipmentId)}/attachments/upload?kind=${encodeURIComponent(kind)}`
export const removePath = (shipmentId: string, fileId: string) => `/fulfillment/inbound/${encodeURIComponent(shipmentId)}/attachments/${encodeURIComponent(fileId)}`

const PHOTO_STAYS = 'This photo was taken at Receive. It stays with its line.'
const CLOSED_STAYS = 'This file can show what we pay. You may not see that, so you cannot remove it.'
/** The kinds that say what we pay (services/supply/inbound-files.ts deliveryPaperShowsWhatWePay). */
const CLOSED_KINDS = new Set(['INVOICE', 'CUSTOMS'])
/** Who opens a paper of this kind, said before it is added. A customs paper stays open for the person who adds it. */
export const whoOpensPaper = (kind: string, seesWhatWePay: boolean): string =>
  (!CLOSED_KINDS.has(kind) ? 'Everybody here can open it.' : `Only people who see what we pay can open it${seesWhatWePay ? '' : kind === 'CUSTOMS' ? ', and you' : ', so not you'}.`)
/** Under the drop zone: how big a file may be, as what it will stand in the list, and who can open it. */
export const dropHint = (kind: string, seesWhatWePay = true) => `Any file up to 20 MB. It is added as: ${kindWords(kind)}. ${whoOpensPaper(kind, seesWhatWePay)}`

export interface FileRow {
  id: string
  kind: string
  name: string
  url: string | null
  /** "https://drive.example/…/DRG-INV-88119.pdf" */
  shortUrl: string
  /** Why it does not open. */
  held: string | null
  added: string
  fromReceive: boolean
  /** Why it cannot be taken off; null: it can. */
  removeHeld: string | null
}

/** "https://drive.example/…/DRG-INV-88119.pdf": the host and the last part. */
export function shortUrl(url: string): string {
  if (url.startsWith('data:')) return 'Kept in Nexus (no web link)'
  try {
    const u = new URL(url)
    const parts = u.pathname.split('/').filter(Boolean)
    const last = parts[parts.length - 1] ?? ''
    return parts.length > 1 ? `${u.protocol}//${u.host}/…/${last}` : `${u.protocol}//${u.host}/${last}`
  } catch {
    return url
  }
}

function nameOf(f: Pick<WindowFile, 'filename' | 'url' | 'kind'>): string {
  const own = f.filename?.trim()
  if (own) return own
  if (!f.url) return kindWords(f.kind)
  try {
    const last = new URL(f.url).pathname.split('/').filter(Boolean).pop()
    return last ? decodeURIComponent(last) : f.url
  } catch {
    return f.url
  }
}

type FileShipment = WindowShipment & { attachments?: WindowFile[] }

export function fileRows(s: FileShipment, now: number = Date.now(), meId?: string | null): FileRow[] {
  const own = [...(s.attachments ?? [])]
    .sort((a, b) => Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt) || b.id.localeCompare(a.id))
    .map((f) => ({
      id: f.id,
      kind: kindWords(f.kind),
      name: nameOf(f),
      url: f.url,
      shortUrl: f.url ? shortUrl(f.url) : '',
      held: fileHeld({ href: f.url, kind: f.kind.toUpperCase() }),
      added: [actorWords(f.uploadedBy, meId, f.uploadedByName), shortDay(f.uploadedAt, now)].join(' · '),
      fromReceive: false,
      removeHeld: f.url === null && !(meId && f.uploadedBy === meId) ? CLOSED_STAYS : null,
    }))
  const known = new Set(own.map((f) => f.url))
  const photos: FileRow[] = []
  for (const l of s.items) {
    const urls = (l as { photoUrls?: string[] }).photoUrls ?? []
    urls.forEach((url, i) => {
      if (known.has(url)) return
      known.add(url)
      photos.push({ id: `${l.id}:photo:${i}`, kind: 'Photo', name: `${l.sku} photo ${i + 1}`, url, shortUrl: shortUrl(url), held: null, added: `${l.sku} · from Receive`, fromReceive: true, removeHeld: PHOTO_STAYS })
    })
  }
  return [...own, ...photos]
}

export function fileCount(s: FileShipment): number {
  return fileRows(s, 0).length
}

export interface AddFileDraft { kind: FileKind; name: string; url: string }

export const EMPTY_FILE: AddFileDraft = { kind: 'INVOICE', name: '', url: 'https://' }
/** An invoice opens only for people who may see what we pay: the form of anybody else starts with a packing list. */
export const emptyFile = (seesWhatWePay: boolean): AddFileDraft => (seesWhatWePay ? EMPTY_FILE : { ...EMPTY_FILE, kind: 'PACKING' })

/** The draft as POST attachments wants it, or what is wrong ("A link that starts with https://"). */
export function addFileBody(d: AddFileDraft): { ok: true; body: { kind: string; url: string; filename?: string } } | { ok: false; error: string; field: 'url' | 'name' } {
  const url = d.url.trim()
  let parsed: URL | null = null
  try { parsed = new URL(url) } catch { parsed = null }
  if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname.includes('.')) {
    return { ok: false, error: 'A link that starts with https://', field: 'url' }
  }
  const name = d.name.trim()
  if (name.length > 200) return { ok: false, error: 'At most 200 characters.', field: 'name' }
  return { ok: true, body: { kind: d.kind, url, ...(name ? { filename: name } : {}) } }
}
