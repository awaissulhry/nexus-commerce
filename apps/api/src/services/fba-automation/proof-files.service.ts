/**
 * FBA v3 FB-14 — the proof store (`FbaProofFile`, migration 20261214l). Spec: docs/fulfillment-redesign/fba-v3/plan-notes/
 * P1-backend.md FB-14; boards design/fba-v3/F57FbaSendReceiving ("Kept proof": box weighed at packing, photos of the box,
 * box content sent, carrier proof of delivery; "The proof is kept 18 months") and F59FbaSendStates (409 words).
 * FB-15 (packing station photos + weights) adds through `addProof`; FB-19 (receiving reconcile + claim draft) reads
 * `listProof` and holds the rows a claim needs (`heldBy`).
 *
 * The bytes go to the upload store the inbound attachments already use (Cloudinary, services/cloudinary.service.ts);
 * no new provider. Nothing here calls Amazon or writes an FBA quantity.
 *
 *   add      kind + file (or a scale reading without a photo) for a plan; kind / mime / size checked; the same bytes
 *            twice on one plan → the stored row again (`duplicate: true`), never a second copy.
 *   list     a plan's proof, by shipment / box / kind; a person's deleted rows only when asked.
 *   read     one row with its served URL.
 *   delete   soft, a signed-in person only, one audit row; a row a claim holds → 409 HELD.
 *   purge    the retention cron (jobs/fba-proof-retention.job.ts): rows past keepUntil that no claim holds lose their
 *            stored file; the row stays as the record (purgedAt).
 */
import { createHash } from 'node:crypto'
import { Prisma, type FbaProofFile } from '@prisma/client'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import { deleteFromCloudinary, isCloudinaryConfigured, uploadBufferToCloudinary } from '../cloudinary.service.js'
import type { FbaAutoActor } from './common.js'

export const FBA_PROOF_KINDS = ['BOX_PHOTO', 'SCALE_WEIGHT', 'BOX_CONTENT', 'LABEL_PDF', 'BOL_PDF', 'CARRIER_PROOF', 'RECEIPT_EVIDENCE', 'OTHER'] as const
export type FbaProofKind = (typeof FBA_PROOF_KINDS)[number]
/** F57: "The proof is kept 18 months." */
export const FBA_PROOF_KEEP_MONTHS = 18
export const FBA_PROOF_MAX_BYTES = 20 * 1024 * 1024
/** The heaviest scale reading kept, in grams (a pallet). */
export const FBA_PROOF_MAX_GRAMS = 1_500_000

const IMAGES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
const PDF = ['application/pdf']
/** The file types each kind takes. */
export const FBA_PROOF_MIME: Record<FbaProofKind, readonly string[]> = {
  BOX_PHOTO: IMAGES,
  SCALE_WEIGHT: IMAGES,
  BOX_CONTENT: [...PDF, 'application/json', 'text/csv'],
  LABEL_PDF: PDF,
  BOL_PDF: PDF,
  CARRIER_PROOF: [...IMAGES, ...PDF],
  RECEIPT_EVIDENCE: [...IMAGES, ...PDF, 'application/json', 'text/csv'],
  OTHER: [...IMAGES, ...PDF, 'application/json', 'text/csv'],
}

export type FbaProofErrorCode = 'NOT_FOUND' | 'REFUSED' | 'FORBIDDEN' | 'HELD' | 'DELETED' | 'TOO_LARGE' | 'STORAGE_OFF'
const HTTP: Record<FbaProofErrorCode, number> = { NOT_FOUND: 404, REFUSED: 400, FORBIDDEN: 403, HELD: 409, DELETED: 409, TOO_LARGE: 413, STORAGE_OFF: 503 }
export class FbaProofError extends Error {
  constructor(readonly code: FbaProofErrorCode, message: string) {
    super(message)
    this.name = 'FbaProofError'
  }
  get httpStatus(): number { return HTTP[this.code] }
}
const refused = (message: string) => new FbaProofError('REFUSED', message)

/** Where the bytes go. The default is the existing Cloudinary helper; tests pass their own. */
export interface ProofStorage {
  configured(): boolean
  put(buffer: Buffer, options: { folder: string; mime: string }): Promise<{ key: string; url: string }>
  /** Deletes the stored file; a file already gone is not an error. */
  remove(key: string, mime: string | null): Promise<void>
}
const resourceTypeOf = (mime: string | null): 'image' | 'raw' => (mime && mime.startsWith('image/') ? 'image' : 'raw')
export const cloudinaryProofStorage: ProofStorage = {
  configured: isCloudinaryConfigured,
  async put(buffer, { folder, mime }) {
    const uploaded = await uploadBufferToCloudinary(buffer, { folder, resourceType: resourceTypeOf(mime) })
    return { key: uploaded.publicId, url: uploaded.url }
  },
  async remove(key, mime) {
    await deleteFromCloudinary(key, resourceTypeOf(mime))
  },
}

export interface FbaProofFileView {
  id: string
  planId: string
  shipmentId: string | null
  boxRef: string | null
  productId: string | null
  kind: FbaProofKind
  /** The served URL; null for a scale reading without a photo, and once the retention cron deleted the file. */
  url: string | null
  filename: string | null
  mime: string | null
  bytes: number | null
  sha256: string | null
  weightGrams: number | null
  takenAt: string | null
  uploadedBy: string
  note: string | null
  /** A claim needs it (FB-19): it cannot be deleted. */
  held: boolean
  heldBy: string | null
  keepUntil: string
  createdAt: string
  deletedAt: string | null
  deletedBy: string | null
  deleteReason: string | null
  purgedAt: string | null
}

export interface FbaProofAddAnswer { proof: FbaProofFileView; duplicate: boolean }
export interface FbaProofListAnswer { planId: string; proof: FbaProofFileView[]; kinds: readonly FbaProofKind[]; keepMonths: number }

/** What a caller sends to add proof: the route reads the fields from the form (or JSON) and the file from the upload. */
export interface FbaProofAddInput {
  kind?: unknown
  shipmentId?: unknown
  boxRef?: unknown
  productId?: unknown
  takenAt?: unknown
  note?: unknown
  weightGrams?: unknown
  file?: { buffer: Buffer; filename: string | null; mime: string | null } | null
}

type Row = FbaProofFile

function viewOf(row: Row): FbaProofFileView {
  const iso = (d: Date | null) => (d ? d.toISOString() : null)
  return {
    id: row.id, planId: row.planId, shipmentId: row.shipmentId, boxRef: row.boxRef, productId: row.productId,
    kind: row.kind as FbaProofKind, url: row.url, filename: row.filename, mime: row.mime, bytes: row.bytes, sha256: row.sha256,
    weightGrams: row.weightGrams, takenAt: iso(row.takenAt), uploadedBy: row.uploadedBy, note: row.note,
    held: row.heldBy !== null, heldBy: row.heldBy, keepUntil: row.keepUntil.toISOString(), createdAt: row.createdAt.toISOString(),
    deletedAt: iso(row.deletedAt), deletedBy: row.deletedBy, deleteReason: row.deleteReason, purgedAt: iso(row.purgedAt),
  }
}

const isKind = (v: unknown): v is FbaProofKind => typeof v === 'string' && (FBA_PROOF_KINDS as readonly string[]).includes(v)

function optionalText(name: string, value: unknown, max: number): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw refused(`${name} is text`)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > max) throw refused(`${name} is at most ${max} characters`)
  return trimmed
}

function optionalGrams(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0 || n > FBA_PROOF_MAX_GRAMS) throw refused(`weightGrams is a whole number of grams, 1 to ${FBA_PROOF_MAX_GRAMS}`)
  return n
}

function optionalTakenAt(value: unknown, now: Date): Date | null {
  if (value === undefined || value === null || value === '') return null
  const at = typeof value === 'string' ? new Date(value) : null
  if (!at || Number.isNaN(at.getTime())) throw refused('takenAt is a date and time (ISO 8601)')
  // A device clock may run a little fast; a day ahead is a wrong clock.
  if (at.getTime() > now.getTime() + 24 * 60 * 60 * 1000) throw refused('takenAt is in the future')
  return at
}

/** keepUntil = the day it was kept + 18 months (the migration's default says the same for a row made without it). */
export function keepUntilOf(createdAt: Date): Date {
  const at = new Date(createdAt.getTime())
  at.setUTCMonth(at.getUTCMonth() + FBA_PROOF_KEEP_MONTHS)
  return at
}

async function assertPlan(planId: unknown): Promise<string> {
  if (typeof planId !== 'string' || !planId.trim()) throw refused('Name the plan')
  const plan = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: { id: true } })
  if (!plan) throw new FbaProofError('NOT_FOUND', `No FBA plan ${planId}`)
  return plan.id
}

const liveCopy = (planId: string, sha256: string) =>
  prisma.fbaProofFile.findFirst({ where: { planId, sha256, deletedAt: null } })

/**
 * Keep one piece of proof for a plan. A file is required, except a scale reading (SCALE_WEIGHT with weightGrams) kept
 * without a photo. The same bytes already kept on this plan answer that row (`duplicate: true`); nothing is uploaded.
 */
export async function addProof(
  planId: unknown, input: FbaProofAddInput, who: FbaAutoActor,
  options: { now?: Date; storage?: ProofStorage } = {},
): Promise<FbaProofAddAnswer> {
  const now = options.now ?? new Date()
  const storage = options.storage ?? cloudinaryProofStorage
  if (!isKind(input.kind)) throw refused(`kind is one of ${FBA_PROOF_KINDS.join(', ')}`)
  const kind = input.kind
  const shipmentId = optionalText('shipmentId', input.shipmentId, 64)
  const boxRef = optionalText('boxRef', input.boxRef, 64)
  const productId = optionalText('productId', input.productId, 64)
  const note = optionalText('note', input.note, 1000)
  const weightGrams = optionalGrams(input.weightGrams)
  const takenAt = optionalTakenAt(input.takenAt, now)
  if (weightGrams !== null && kind !== 'SCALE_WEIGHT') throw refused('weightGrams goes with kind SCALE_WEIGHT')

  const file = input.file ?? null
  if (!file) {
    if (kind !== 'SCALE_WEIGHT' || weightGrams === null) throw refused('Add the file (a scale reading without a photo needs kind SCALE_WEIGHT and weightGrams)')
  } else {
    const mime = (file.mime ?? '').toLowerCase()
    if (!FBA_PROOF_MIME[kind].includes(mime)) throw refused(`${kind} takes ${FBA_PROOF_MIME[kind].join(', ')} (this file is ${mime || 'of no type'})`)
    if (file.buffer.byteLength === 0) throw refused('The file is empty')
    if (file.buffer.byteLength > FBA_PROOF_MAX_BYTES) throw new FbaProofError('TOO_LARGE', `The file is ${(file.buffer.byteLength / 1024 / 1024).toFixed(1)} MB; at most ${FBA_PROOF_MAX_BYTES / 1024 / 1024} MB`)
  }
  const plan = await assertPlan(planId)

  const data = {
    planId: plan, shipmentId, boxRef, productId, kind, weightGrams, takenAt, note,
    uploadedBy: who.actor, keepUntil: keepUntilOf(now), createdAt: now,
  }
  if (!file) {
    const row = await prisma.fbaProofFile.create({ data })
    return { proof: viewOf(row), duplicate: false }
  }

  const sha256 = createHash('sha256').update(file.buffer).digest('hex')
  const existing = await liveCopy(plan, sha256)
  if (existing) return { proof: viewOf(existing), duplicate: true }
  if (!storage.configured()) throw new FbaProofError('STORAGE_OFF', 'The file store is not set up on this server (Cloudinary): nothing was kept')

  const mime = (file.mime ?? '').toLowerCase()
  const stored = await storage.put(file.buffer, { folder: `fba-proof/${workspaceIdForQuery()}/${plan}`, mime })
  try {
    const row = await prisma.fbaProofFile.create({
      data: { ...data, storageKey: stored.key, url: stored.url, filename: file.filename?.slice(0, 255) ?? null, mime, bytes: file.buffer.byteLength, sha256 },
    })
    return { proof: viewOf(row), duplicate: false }
  } catch (error) {
    // The file this call stored is not kept by any row: remove it (best effort).
    await storage.remove(stored.key, mime).catch(() => undefined)
    // Two uploads of the same bytes at once: the other one is kept (FbaProofFile_live_sha256_key).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const winner = await liveCopy(plan, sha256)
      if (winner) return { proof: viewOf(winner), duplicate: true }
    }
    throw error
  }
}

/** A plan's proof, oldest first; filters by shipment, box and kind; a person's deleted rows only with includeDeleted. */
export async function listProof(planId: unknown, query: { shipmentId?: unknown; boxRef?: unknown; kind?: unknown; includeDeleted?: unknown } = {}): Promise<FbaProofListAnswer> {
  const plan = await assertPlan(planId)
  const where: Prisma.FbaProofFileWhereInput = { planId: plan }
  const shipmentId = optionalText('shipmentId', query.shipmentId, 64)
  const boxRef = optionalText('boxRef', query.boxRef, 64)
  if (shipmentId) where.shipmentId = shipmentId
  if (boxRef) where.boxRef = boxRef
  if (query.kind !== undefined && query.kind !== '') {
    if (!isKind(query.kind)) throw refused(`kind is one of ${FBA_PROOF_KINDS.join(', ')}`)
    where.kind = query.kind
  }
  if (!(query.includeDeleted === true || query.includeDeleted === '1' || query.includeDeleted === 'true')) where.deletedAt = null
  const rows = await prisma.fbaProofFile.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500 })
  return { planId: plan, proof: rows.map(viewOf), kinds: FBA_PROOF_KINDS, keepMonths: FBA_PROOF_KEEP_MONTHS }
}

/** One row with its served URL. */
export async function readProof(id: string): Promise<FbaProofFileView> {
  const row = await prisma.fbaProofFile.findFirst({ where: { id } })
  if (!row) throw new FbaProofError('NOT_FOUND', `No proof ${id}`)
  return viewOf(row)
}

/**
 * A person's delete: soft (deletedAt), one audit row. Refused for a row a claim holds (409 HELD, FB-19 sets heldBy) and
 * for a row someone deleted first (409 DELETED). The stored file stays until keepUntil (the retention cron).
 */
export async function deleteProof(id: string, body: { reason?: unknown }, who: FbaAutoActor, now: Date = new Date()): Promise<FbaProofFileView> {
  if (!who.userId) throw new FbaProofError('FORBIDDEN', 'A signed-in person deletes proof')
  const reason = optionalText('reason', body?.reason, 500)
  const row = await prisma.fbaProofFile.findFirst({ where: { id } })
  if (!row) throw new FbaProofError('NOT_FOUND', `No proof ${id}`)
  if (row.deletedAt) throw new FbaProofError('DELETED', `Someone deleted this proof first (${row.deletedBy ?? 'unknown'}, ${row.deletedAt.toISOString()})`)
  if (row.heldBy) throw new FbaProofError('HELD', `A claim needs this proof (${row.heldBy}): it cannot be deleted`)
  const done = await prisma.fbaProofFile.updateMany({
    where: { id, deletedAt: null, heldBy: null },
    data: { deletedAt: now, deletedBy: who.actor, deleteReason: reason },
  })
  if (done.count === 0) {
    const current = await prisma.fbaProofFile.findFirst({ where: { id } })
    if (current?.heldBy) throw new FbaProofError('HELD', `A claim needs this proof (${current.heldBy}): it cannot be deleted`)
    throw new FbaProofError('DELETED', 'Someone deleted this proof first')
  }
  const after = await prisma.fbaProofFile.findFirstOrThrow({ where: { id } })
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaProofFile', entityId: id, action: 'delete_fba_proof',
    before: { deletedAt: null }, after: { deletedAt: now.toISOString(), deletedBy: who.actor, deleteReason: reason },
    metadata: { planId: row.planId, kind: row.kind, sha256: row.sha256 },
  }).catch(() => undefined)
  return viewOf(after)
}

export interface FbaProofPurgeAnswer { scanned: number; purged: number; failed: number }

/**
 * The retention cron's work in the business in context: every row past keepUntil that no claim holds and whose file is
 * still stored loses the file. The row is marked first (purgedAt, so a claim taking it meanwhile is not overtaken), then
 * the file is deleted; a store that refuses puts the mark back, and the next run tries again. A person's deleted rows go
 * the same way; a live row past keepUntil becomes deleted (RETENTION). Rows stay as the record. Safe to run twice.
 */
export async function purgeExpiredProof(options: { now?: Date; storage?: ProofStorage; limit?: number } = {}): Promise<FbaProofPurgeAnswer> {
  const now = options.now ?? new Date()
  const storage = options.storage ?? cloudinaryProofStorage
  const rows = await prisma.fbaProofFile.findMany({
    where: { keepUntil: { lt: now }, purgedAt: null, heldBy: null },
    orderBy: [{ keepUntil: 'asc' }, { id: 'asc' }],
    take: options.limit ?? 200,
  })
  let purged = 0
  let failed = 0
  for (const row of rows) {
    const marked = await prisma.fbaProofFile.updateMany({
      where: { id: row.id, purgedAt: null, heldBy: null, keepUntil: { lt: now }, deletedAt: row.deletedAt },
      data: {
        purgedAt: now, url: null,
        ...(row.deletedAt ? {} : { deletedAt: now, deletedBy: 'retention', deleteReason: 'RETENTION' }),
      },
    })
    if (marked.count === 0) continue
    if (row.storageKey) {
      try {
        await storage.remove(row.storageKey, row.mime)
      } catch {
        await prisma.fbaProofFile.updateMany({
          where: { id: row.id, purgedAt: now },
          data: { purgedAt: null, url: row.url, deletedAt: row.deletedAt, deletedBy: row.deletedBy, deleteReason: row.deleteReason },
        })
        failed += 1
        continue
      }
    }
    purged += 1
  }
  return { scanned: rows.length, purged, failed }
}
