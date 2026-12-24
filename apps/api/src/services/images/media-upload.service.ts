import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { WorkspaceScopeError } from '../pim/workspace-destination.js'
import { sha256Buffer } from './image-hash.service.js'
import { familyRoot } from './media-plan.service.js'
import { PhotoFileError, photoSizeNotes } from './photo-file.js'
import { savePhoto, type LookAlike } from './photo-store.service.js'

/**
 * Images server (2026-12-24) — the upload window's files. Each file is one request (the page sends four at a time) and one
 * record: its state, its photo, and the slot where the person dropped it. A file that failed is sent again under the same
 * id. When the page closes in the middle, what arrived is saved and stays; the page finds here what still waits for a
 * place. Nothing is put in a photo set here: the plan's own edits do that, and close the record.
 */

/** Files sent at the same time (the page keeps this number; the lock per file makes more of them safe too). */
export const UPLOADS_AT_ONCE = 4
/** A record a person never placed is shown this long. The photo itself stays in the library. */
const WAITS_DAYS = 14
const SAVING_DEAD_MS = 3 * 60_000

export interface UploadAnswer {
  id: string
  state: 'SAVING' | 'READY' | 'SAME' | 'LOOKS_ALIKE' | 'FAILED'
  fileName: string; fileSize: number
  /** For a person: why it failed, or what the photo is. */
  message: string | null
  /** What a channel will say about this photo ("640 px. Amazon wants 1,000 px or more, so buyers can zoom."). */
  notes: string[]
  photo: { id: string; url: string; width: number | null; height: number | null; fileSize: number | null; label: string } | null
  looksLike: { id: string; url: string; label: string } | null
  target: unknown
  createdAt: string
}

type Row = Awaited<ReturnType<typeof prisma.mediaUpload.findFirstOrThrow>>
const labelOf = (row: { alt: string | null; url: string }) => row.alt?.trim() || decodeURIComponent(row.url.split('/').pop()?.split('?')[0] ?? '') || 'Photo'

async function answers(rows: Row[]): Promise<UploadAnswer[]> {
  const ids = [...new Set(rows.flatMap(r => [r.assetId, r.candidateId]).filter((id): id is string => !!id))]
  const photos = new Map((ids.length ? await prisma.productImage.findMany({ where: { id: { in: ids } }, select: { id: true, url: true, alt: true, width: true, height: true, fileSize: true } }) : []).map(p => [p.id, p]))
  return rows.map(row => {
    const photo = row.assetId ? photos.get(row.assetId) ?? null : null, like = row.candidateId ? photos.get(row.candidateId) ?? null : null
    const dead = row.state === 'SAVING' && row.updatedAt.getTime() < Date.now() - SAVING_DEAD_MS
    const gone = (row.state === 'READY' || row.state === 'SAME') && !photo
    return { id: row.id, state: dead || gone ? 'FAILED' : row.state as UploadAnswer['state'], fileName: row.fileName, fileSize: row.fileSize,
      message: dead ? 'Nexus stopped while it saved this file. Try again.' : gone ? 'This photo was deleted from the library after the upload.' : row.message,
      notes: photo?.width && photo.height ? photoSizeNotes(photo.width, photo.height) : [],
      photo: photo ? { id: photo.id, url: photo.url, width: photo.width, height: photo.height, fileSize: photo.fileSize, label: labelOf(photo) } : null,
      looksLike: like ? { id: like.id, url: like.url, label: labelOf(like) } : null, target: row.target ?? null, createdAt: row.createdAt.toISOString() }
  })
}

export interface ReceiveUploadInput {
  productId: string
  /** The page's own id for this file: a second try uses the same one. */
  uploadId: string
  buffer: Buffer
  fileName: string
  target?: Prisma.InputJsonValue | null
  /** The person looked at the look-alike and wants this file too. */
  force?: boolean
  actorId?: string | null
}

export async function receiveUpload(input: ReceiveUploadInput): Promise<UploadAnswer> {
  const rootId = await familyRoot(input.productId)
  const contentHash = sha256Buffer(input.buffer)
  const data = { fileName: input.fileName.slice(0, 300), fileSize: input.buffer.length, contentHash, state: 'SAVING', message: null, candidateId: null, actorId: input.actorId ?? null,
    ...(input.target !== undefined ? { target: input.target as Prisma.InputJsonValue } : {}) }
  const known = await prisma.mediaUpload.findFirst({ where: { id: input.uploadId } })
  if (known && known.productId !== rootId) throw new WorkspaceScopeError('This upload belongs to another product. Reload the page.', 409)
  // The same file sent twice (a lost answer): the first answer again, nothing stored again.
  if (known && (known.state === 'READY' || known.state === 'SAME') && known.contentHash === contentHash && known.assetId) return (await answers([known]))[0]
  if (known) await prisma.mediaUpload.update({ where: { id: known.id }, data })
  else await prisma.mediaUpload.create({ data: { id: input.uploadId, productId: rootId, ...data } })
  let end: { state: string; message: string | null; assetId?: string; candidateId?: string }
  try {
    const saved = await savePhoto({ productId: rootId, buffer: input.buffer, fileName: input.fileName, alt: input.fileName.replace(/\.[a-z0-9]{2,5}$/i, ''), force: input.force, source: 'upload', uploadId: input.uploadId, actorId: input.actorId })
    end = saved.kind === 'alike' ? { state: 'LOOKS_ALIKE', message: `It looks like ${labelOf(saved.candidate as LookAlike)}.`, candidateId: saved.candidate.id }
      : { state: saved.kind === 'same' ? 'SAME' : 'READY', message: saved.kind === 'same' ? 'This photo is in the library already. That one is used.' : null, assetId: saved.image.id }
  } catch (error) {
    if (!(error instanceof PhotoFileError)) logger.error('photo upload failed', { uploadId: input.uploadId, error: error instanceof Error ? error.message : String(error) })
    end = { state: 'FAILED', message: error instanceof PhotoFileError ? error.message : 'The photo store did not answer. Try again.' }
  }
  return (await answers([await prisma.mediaUpload.update({ where: { id: input.uploadId }, data: end })]))[0]
}

/** What still waits for a place (or for a second try), newest last. */
export async function openUploads(productId: string): Promise<UploadAnswer[]> {
  const rootId = await familyRoot(productId)
  return answers(await prisma.mediaUpload.findMany({ where: { productId: rootId, closedAt: null, createdAt: { gt: new Date(Date.now() - WAITS_DAYS * 86_400_000) } }, orderBy: { createdAt: 'asc' }, take: 200 }))
}

/** The person put these photos where they want them (or keeps them in the library only): they wait for nothing. */
export async function closeUploads(productId: string, ids: string[]): Promise<{ closed: number }> {
  const rootId = await familyRoot(productId)
  const { count } = await prisma.mediaUpload.updateMany({ where: { productId: rootId, id: { in: ids }, closedAt: null }, data: { closedAt: new Date() } })
  return { closed: count }
}
