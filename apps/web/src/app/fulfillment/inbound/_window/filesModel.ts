/**
 * ISR v2 IN-6 — the window's Files tab (board I16 WindowFiles). Pure: no React, no fetch.
 *
 *   fileRows      every file of the shipment, newest first: kind · name (a link) · the link shortened · who + when;
 *                 photos taken in Receive (each line's photoUrls) show here too, "from Receive"
 *   addFileBody   POST /fulfillment/inbound/:id/attachments { kind, url, filename } — "Added by" is the signed-in person
 *                 (the server takes it from the session, never from the body)
 *   UPLOAD_HELD / REMOVE_HELD   upload and remove have no route yet (backend N4 / N5): drawn, held, with the reason
 */
import { shortDay } from '../_arrivals/arrivalsModel'
import { actorWords, type WindowShipment } from './windowModel'

export interface WindowFile {
  id: string
  kind: string
  url: string
  filename?: string | null
  contentType?: string | null
  sizeBytes?: number | null
  uploadedBy?: string | null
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

export const UPLOAD_HELD = 'Coming later: upload needs a file route (backend N4, size S; the line photo upload route can be reused)'
export const REMOVE_HELD = 'Coming later: removing a file needs its route (backend N5)'

export interface FileRow {
  id: string
  kind: string
  name: string
  url: string
  /** "https://drive.example/…/DRG-INV-88119.pdf" */
  shortUrl: string
  added: string
  fromReceive: boolean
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

function nameOf(f: Pick<WindowFile, 'filename' | 'url'>): string {
  const own = f.filename?.trim()
  if (own) return own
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
      shortUrl: shortUrl(f.url),
      added: [actorWords(f.uploadedBy, meId), shortDay(f.uploadedAt, now)].join(' · '),
      fromReceive: false,
    }))
  const known = new Set(own.map((f) => f.url))
  const photos: FileRow[] = []
  for (const l of s.items) {
    const urls = (l as { photoUrls?: string[] }).photoUrls ?? []
    urls.forEach((url, i) => {
      if (known.has(url)) return
      known.add(url)
      photos.push({ id: `${l.id}:photo:${i}`, kind: 'Photo', name: `${l.sku} photo ${i + 1}`, url, shortUrl: shortUrl(url), added: `${l.sku} · from Receive`, fromReceive: true })
    })
  }
  return [...own, ...photos]
}

export function fileCount(s: FileShipment): number {
  return fileRows(s, 0).length
}

export interface AddFileDraft { kind: FileKind; name: string; url: string }

export const EMPTY_FILE: AddFileDraft = { kind: 'INVOICE', name: '', url: 'https://' }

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
