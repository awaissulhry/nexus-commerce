/**
 * The history of an inbound problem: every step (acknowledged, disputed, resolved, waived, reopened) is one AuditLog row with its note,
 * written in the same transaction as the step (the table the history of a shipment stands in, inbound-status-history.ts).
 *
 * The problem itself has one place for a note (resolutionNotes) and the next step writes over it. Here every note stays: `before` keeps
 * the note that stood there, so also a note of before this history is not lost at the next step.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { userNames } from './inbound-user-names.js'

const ENTITY = 'InboundDiscrepancy'
export interface ProblemMoveRow { id: string; shipmentId: string; from: string; to: string; note?: string | null; noteBefore?: string | null }
export interface ProblemStep { id: string; from: string | null; to: string | null; note: string | null; at: Date | null; by: string | null; byName: string | null }

const text = (v: string | null | undefined) => v?.trim() || null

export async function recordProblemMoves(tx: Prisma.TransactionClient, moves: readonly ProblemMoveRow[], ctx: { actor?: string | null; source: 'page' | 'bulk' }): Promise<void> {
  if (moves.length === 0) return
  await tx.auditLog.createMany({
    data: moves.map((m) => ({
      userId: ctx.actor ?? null, entityType: ENTITY, entityId: m.id, action: 'status',
      before: { status: m.from, ...(text(m.noteBefore) ? { note: text(m.noteBefore) } : {}) },
      after: { status: m.to, ...(text(m.note) ? { note: text(m.note) } : {}) },
      metadata: { source: ctx.source, shipmentId: m.shipmentId },
    })),
  })
}

const said = (v: Prisma.JsonValue | null) => { const o = (v ?? {}) as { status?: unknown; note?: unknown }; return { status: typeof o.status === 'string' ? o.status : null, note: typeof o.note === 'string' ? o.note : null } }

/** The steps of these problems, the newest first. A note of before the history stands at the end, without a time. */
export async function readProblemSteps(ids: readonly string[]): Promise<Map<string, ProblemStep[]>> {
  if (ids.length === 0) return new Map()
  const rows = await prisma.auditLog.findMany({
    where: { entityType: ENTITY, entityId: { in: [...new Set(ids)] }, action: 'status' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, entityId: true, before: true, after: true, userId: true, createdAt: true },
  })
  const names = await userNames(rows.map((r) => r.userId))
  const out = new Map<string, ProblemStep[]>()
  for (const r of rows) {
    const list = out.get(r.entityId) ?? []
    list.push({ id: r.id, from: said(r.before).status, to: said(r.after).status, note: said(r.after).note, at: r.createdAt, by: r.userId, byName: r.userId ? names.get(r.userId) ?? null : null })
    out.set(r.entityId, list)
  }
  for (const r of rows) {
    const list = out.get(r.entityId)!, first = said(r.before)
    if (list[list.length - 1].id === r.id && first.note) list.push({ id: `${r.id}:before`, from: null, to: first.status, note: first.note, at: null, by: null, byName: null })
  }
  return out
}
