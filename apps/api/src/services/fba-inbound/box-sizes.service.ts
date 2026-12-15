/**
 * FBA v3 FW-29 — the business's own box sizes (`BoxSize`, migration 20261214q): the list behind the Box select of the
 * Cartons step (board F51, "Our box M · 55 × 40 × 40 cm"). A send copies the size it picks into its own `mixedBox`, so a
 * size changed or deleted here never changes a send. The limits are the mixed box's own (63.5 cm a side, 23 kg).
 */
import { Prisma } from '@prisma/client'
import { boxSizeProblem, type BoxSizeFields, type BoxSizeView } from '@nexus/shared/fba-send'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import type { FbaAutoActor } from '../fba-automation/common.js'

/** The most sizes a business keeps (one select shows them all). */
export const BOX_SIZES_MAX = 50

export type BoxSizeErrorCode = 'NOT_FOUND' | 'REFUSED' | 'NAME_TAKEN' | 'CONFLICT'
const HTTP: Record<BoxSizeErrorCode, number> = { NOT_FOUND: 404, REFUSED: 400, NAME_TAKEN: 409, CONFLICT: 409 }
export class BoxSizeError extends Error {
  constructor(readonly code: BoxSizeErrorCode, message: string) {
    super(message)
    this.name = 'BoxSizeError'
  }
  get httpStatus(): number { return HTTP[this.code] }
}

type Row = Prisma.BoxSizeGetPayload<object>
const viewOf = (r: Row): BoxSizeView => ({
  id: r.id, name: r.name, lengthCm: Number(r.lengthCm), widthCm: Number(r.widthCm), heightCm: Number(r.heightCm), emptyKg: Number(r.emptyKg), maxKg: Number(r.maxKg), version: r.version,
})

function fieldsOf(body: Record<string, unknown>): BoxSizeFields {
  const number = (key: string, places: number): number => {
    const v = body[key]
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN
    return Number.isFinite(n) ? Math.round(n * 10 ** places) / 10 ** places : Number.NaN
  }
  const fields = {
    name: typeof body.name === 'string' ? body.name.trim() : '', lengthCm: number('lengthCm', 1), widthCm: number('widthCm', 1), heightCm: number('heightCm', 1),
    emptyKg: number('emptyKg', 2), maxKg: number('maxKg', 2),
  }
  const problem = boxSizeProblem(fields)
  if (problem) throw new BoxSizeError('REFUSED', problem)
  return fields
}

const taken = (name: string) => new BoxSizeError('NAME_TAKEN', `There is a box named ${name} already`)
async function assertNameFree(name: string, exceptId: string | null): Promise<void> {
  const other = await prisma.boxSize.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { name: true } })
  if (other) throw taken(other.name)
}
const isUnique = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

async function audit(who: FbaAutoActor, id: string, action: string, after: object | null): Promise<void> {
  await auditLogService.write({ userId: who.userId, entityType: 'BoxSize', entityId: id, action, after: after as Prisma.InputJsonValue, metadata: { by: who.actor } }).catch(() => undefined)
}

export async function listBoxSizes(): Promise<{ sizes: BoxSizeView[] }> {
  return { sizes: (await prisma.boxSize.findMany({ orderBy: [{ name: 'asc' }, { id: 'asc' }] })).map(viewOf) }
}

export async function createBoxSize(body: Record<string, unknown>, who: FbaAutoActor): Promise<BoxSizeView> {
  const fields = fieldsOf(body)
  await assertNameFree(fields.name, null)
  if (await prisma.boxSize.count() >= BOX_SIZES_MAX) throw new BoxSizeError('REFUSED', `At most ${BOX_SIZES_MAX} box sizes: delete one first`)
  try {
    const view = viewOf(await prisma.boxSize.create({ data: { ...fields, updatedBy: who.actor } }))
    await audit(who, view.id, 'box_size_created', view)
    return view
  } catch (error) {
    if (isUnique(error)) throw taken(fields.name)
    throw error
  }
}

export async function updateBoxSize(id: string, body: Record<string, unknown>, who: FbaAutoActor): Promise<BoxSizeView> {
  const version = Number(body.version)
  if (body.version === undefined || body.version === null || !Number.isInteger(version) || version < 1) throw new BoxSizeError('REFUSED', 'Send the version you read (a whole number)')
  const fields = fieldsOf(body)
  await assertNameFree(fields.name, id)
  try {
    const done = await prisma.boxSize.updateMany({ where: { id, version }, data: { ...fields, updatedBy: who.actor, version: { increment: 1 } } })
    const row = await prisma.boxSize.findFirst({ where: { id } })
    if (!row) throw new BoxSizeError('NOT_FOUND', 'This box size was deleted')
    if (done.count === 0) throw new BoxSizeError('CONFLICT', `${row.name} was changed by someone else: read the list again`)
    const view = viewOf(row)
    await audit(who, id, 'box_size_updated', view)
    return view
  } catch (error) {
    if (isUnique(error)) throw taken(fields.name)
    throw error
  }
}

export async function deleteBoxSize(id: string, who: FbaAutoActor): Promise<{ ok: true; id: string }> {
  const done = await prisma.boxSize.deleteMany({ where: { id } })
  if (done.count === 0) throw new BoxSizeError('NOT_FOUND', 'This box size was deleted already')
  await audit(who, id, 'box_size_deleted', null)
  return { ok: true, id }
}
