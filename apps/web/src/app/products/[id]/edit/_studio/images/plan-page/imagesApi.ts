import type { MediaSetRef } from '@nexus/shared/media-plan'

import { getBackendUrl } from '@/lib/backend-url'
import { apiGet, apiSend } from '../api'
import type { PlaceRead, PlaceRef, PlacesRead } from './places'
import type { SamePhotoUndo } from './lookalikeApi'
import type { MediaChannel } from './model'

/**
 * What the Images page asks the server beside the photo plan (2026-12-24): places, photos on sale, uploads, one photo everywhere,
 * "Publish photos". Every refusal arrives in the server's own words.
 */
const at = (productId: string, path: string) => `/api/products/${encodeURIComponent(productId)}/media/${path}`
const placeQuery = (ref: PlaceRef) => new URLSearchParams({ key: ref.key ?? '', ...(ref.market ? { market: ref.market } : {}) })

/** The answer, or an Error with the server's words. */
async function must<T>(call: Promise<{ ok: true; data: T } | { ok: false; message: string }>): Promise<T> {
  const answer = await call
  if (!answer.ok) throw new Error(answer.message)
  return answer.data
}

export const getPlaces = (id: string) => must(apiGet<PlacesRead>(at(id, 'places')))
export const getPlace = (id: string, ref: PlaceRef) => must(apiGet<PlaceRead>(at(id, `place?${placeQuery(ref)}`)))
export const readAgain = (id: string, ref: PlaceRef) => must(apiSend<{ state: string; started: boolean }>(at(id, 'live'), 'POST', { key: ref.key, ...(ref.market ? { market: ref.market } : {}) }))
export const bringIn = (id: string, ref: PlaceRef) => must(apiSend<{ photos: Record<string, string>; added: string[]; failed: Array<{ url: string; message: string }> }>(at(id, 'photos/bring-in'), 'POST', { key: ref.key, ...(ref.market ? { market: ref.market } : {}) }))

// ── Uploads ──
export type UploadState = 'READY' | 'SAME' | 'LOOKS_ALIKE' | 'FAILED' | 'SAVING'
export interface UploadTarget { address?: Record<string, unknown> | null; set?: MediaSetRef | null; position?: number | null; language?: string | null; swatch?: boolean }
export interface UploadPhoto { id: string; url: string; width: number | null; height: number | null; fileSize: number | null; label: string }
export interface UploadAnswer { id: string; state: UploadState; fileName: string; fileSize: number; message: string | null; notes: string[]; photo: UploadPhoto | null; looksLike: { id: string; url: string; label: string } | null; target: UploadTarget | null; createdAt: string }
export const openUploads = async (id: string) => (await must(apiGet<{ uploads: UploadAnswer[] }>(at(id, 'uploads')))).uploads
export const closeUploads = (id: string, ids: string[]) => must(apiSend<{ closed: number }>(at(id, 'uploads/close'), 'POST', { ids }))

export class UploadBroke extends Error {}
/** What the upload answers: the record of the file (also a refused one, 422, which says why), or an error without a record. */
type UploadReply = { kind: 'record'; record: UploadAnswer } | { kind: 'error'; message: string | null }
function uploadReply(text: string): UploadReply {
  let body: Partial<UploadAnswer> & { error?: string } = {}
  try { body = (JSON.parse(text) ?? {}) as typeof body } catch { /* a proxy's page */ }
  return body.id && body.state ? { kind: 'record', record: body as UploadAnswer } : { kind: 'error', message: body.error ?? body.message ?? null }
}
/** One file, with how much of it has left (0–1). A lost line is `UploadBroke`: the same id sends it again. */
export function sendFile(productId: string, input: { uploadId: string; file: File; force?: boolean; target?: UploadTarget | null }, onProgress: (part: number) => void): Promise<UploadAnswer> {
  const query = new URLSearchParams({ uploadId: input.uploadId, ...(input.force ? { force: 'true' } : {}), ...(input.target ? { target: JSON.stringify(input.target) } : {}) })
  return new Promise((resolve, reject) => {
    // XMLHttpRequest, as the media library's uploads: fetch says nothing about the bytes that have left.
    const request = new XMLHttpRequest(), body = new FormData()
    body.append('file', input.file)
    request.open('POST', `${getBackendUrl()}${at(productId, `uploads?${query}`)}`)
    request.upload.onprogress = event => { if (event.lengthComputable && event.total) onProgress(event.loaded / event.total) }
    request.onerror = () => reject(new UploadBroke('The connection broke.'))
    request.ontimeout = () => reject(new UploadBroke('The server did not answer.'))
    request.onload = () => {
      const reply = uploadReply(request.responseText)
      if (reply.kind === 'record') resolve(reply.record)
      else if ([0, 502, 503, 504].includes(request.status)) reject(new UploadBroke('The server did not answer.'))
      else reject(new Error(reply.message ?? `The file was not taken (${request.status}).`))
    }
    request.send(body)
  })
}

// ── One photo, everywhere ──
export const saveAlt = (id: string, photoId: string, texts: Record<string, string | null>) => must(apiSend<{ alt: Record<string, string>; before: Record<string, string | null> }>(at(id, `photos/${encodeURIComponent(photoId)}/alt`), 'PATCH', { texts }))
export interface ReplaceUndo { from: string; to: string; layers: SamePhotoUndo['layers'] }
export const replaceEverywhere = (id: string, from: string, to: string) => must(apiSend<{ layersChanged: number; undo: ReplaceUndo }>(at(id, 'photos/replace'), 'POST', { action: 'replace', from, to }))
export const undoReplace = (id: string, undo: ReplaceUndo) => must(apiSend<unknown>(at(id, 'photos/replace'), 'POST', { action: 'undo', undo }))
export const removePhotos = (id: string, ids: string[]) => must(apiSend<{ removalId: string; removed: number; layersChanged: number }>(at(id, 'photos/remove'), 'POST', { ids, takeOut: true }))
export const restorePhotos = (id: string, removalId: string) => must(apiSend<{ restored: number; words: string | null }>(at(id, 'photos/restore'), 'POST', { removalId }))
export interface PhotoChange { crop?: { x: number; y: number; width: number; height: number }; rotate?: number; flipH?: boolean; flipV?: boolean; square?: boolean }
export const changePhoto = (ownerId: string, photoId: string, change: PhotoChange) => must(apiSend<{ id: string }>(`/api/products/${encodeURIComponent(ownerId)}/images/${encodeURIComponent(photoId)}/derive`, 'POST', change))
export const editPhoto = (ownerId: string, photoId: string, change: { alt?: string | null; type?: string }) => must(apiSend<{ id: string }>(`/api/products/${encodeURIComponent(ownerId)}/images/${encodeURIComponent(photoId)}`, 'PATCH', change))
export const toNexusLibrary = (ownerId: string, photoId: string) => must(apiSend<{ created?: boolean }>(`/api/products/${encodeURIComponent(ownerId)}/images/${encodeURIComponent(photoId)}/push-to-dam`, 'POST'))
export const setLanguage = (id: string, photoId: string, languageTag: string) => must(apiSend<unknown>(at(id, 'library'), 'PATCH', { languages: [{ id: photoId, languageTag }], groups: [] }))

// ── Publish ──
export type LineStatus = 'WAITING' | 'SENDING' | 'SENT' | 'LIVE' | 'SAME' | 'FAILED' | 'UNKNOWN' | 'STOPPED'
export interface PublishLine { id: string; place: string; key: string; channel: MediaChannel; market: string; sku: string; status: LineStatus; message: string | null; attempts: number; sentAt: string | null; checkedAt: string | null; canRetry: boolean }
export interface PublishRun { id: string; status: 'WAITING' | 'WORKING' | 'DONE' | 'STOPPED'; startedAt: string; finishedAt: string | null; total: number; counts: Record<LineStatus, number>; lines: PublishLine[]; refused?: Array<{ key: string; place: string; reason: string }> }
export const listRuns = async (id: string) => (await must(apiGet<{ runs: PublishRun[] }>(at(id, 'publish')))).runs
export const getRun = (id: string, runId: string) => must(apiGet<PublishRun>(at(id, `publish/${encodeURIComponent(runId)}`)))
export const startRun = (id: string, requestKey: string, places: Array<{ key: string; seen: string | null; takeOff?: boolean }>) => must(apiSend<PublishRun>(at(id, 'publish'), 'POST', { requestKey, places }))
export const stopRun = (id: string, runId: string) => must(apiSend<PublishRun>(at(id, `publish/${encodeURIComponent(runId)}/stop`), 'POST'))
export const retryRun = (id: string, runId: string, lineIds?: string[]) => must(apiSend<PublishRun>(at(id, `publish/${encodeURIComponent(runId)}/retry`), 'POST', lineIds ? { lineIds } : {}))
