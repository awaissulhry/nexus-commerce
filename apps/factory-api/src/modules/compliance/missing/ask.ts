import { CERTIFICATES_VIEW } from '@nexus/factory-domain/compliance/certificates/permissions'
import { askWords, PAPER_KEEPER, type MissingPaper } from '@nexus/factory-domain/compliance/missing/rules'
import { ConflictError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { SHIPPING_VIEW } from '@nexus/factory-domain/shipping/permissions'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { createTask } from '../../../platform/tasks/tasks'
import { officeOf } from '../declarations/common'
import { keepersReader } from './keepers'

/**
 * "Ask Quality…" about a missing paper: a task on the product for the person who adds it, in their language, with the day it is needed;
 * they see it in their tasks and get its notice. One open ask per product and paper: a second press answers the first one. For everybody
 * who meets the missing paper in their own work (the compliance reader, sales, shipping) and may make tasks; it adds no paper and opens no
 * gate.
 */

/** Who may ask: whoever makes tasks. */
export const ASK = 'tasks.manage' satisfies Permission
const ASKED = 'compliance.askForPaper' as const
const MEETS: readonly Permission[] = [CERTIFICATES_VIEW, ORDERS_VIEW, SHIPPING_VIEW]

export interface Asked {
  readonly taskId: string
  readonly who: string | null
  readonly at: string
}

/** The open asks of these products: `<style>|<paper>`. The ask keeps its paper on its audit row, the task its state. */
export async function tasksAsked(caller: CommandCaller, styleIds: readonly string[]): Promise<Map<string, Asked>> {
  const asked = new Map<string, Asked>()
  if (styleIds.length === 0) return asked
  return caller.withClient(async (db) => {
    const rows = await db.auditLog.findMany({ where: { recordType: 'Style', recordId: { in: [...styleIds] }, action: ASKED }, orderBy: [{ at: 'desc' }], take: 500, select: { recordId: true, at: true, after: true } })
    const facts = rows.map((row) => ({ ...row, ...((row.after ?? {}) as { paper?: string; taskId?: string }) }))
    const ids = facts.flatMap((row) => (row.taskId ? [row.taskId] : []))
    if (ids.length === 0) return asked
    const tasks = new Map((await db.task.findMany({ where: { id: { in: ids }, status: 'OPEN' }, select: { id: true, assignee: { select: { displayName: true } } } })).map((task) => [task.id, task]))
    for (const row of facts) {
      const task = row.taskId ? tasks.get(row.taskId) : undefined
      const key = `${row.recordId}|${row.paper ?? ''}`
      if (task && !asked.has(key)) asked.set(key, { taskId: task.id, who: task.assignee?.displayName ?? null, at: toUtcIso(row.at) })
    }
    return asked
  })
}

/** POST /compliance/missing/ask. */
export async function askForPaper(caller: CommandCaller, body: { readonly styleId: string; readonly paper: MissingPaper; readonly day?: BusinessDate | undefined }, idempotencyKey?: string) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const style = await caller.withClient((db) => db.style.findUnique({ where: { id: body.styleId }, select: { id: true, code: true, companyId: true, brandPartyId: true } }))
  const place = { ...(style?.companyId ? { companyId: style.companyId } : {}), ...(style?.brandPartyId ? { partyId: style.brandPartyId } : {}) }
  if (!style || !MEETS.some((permission) => can(actor, permission, place))) throw new NotFoundError('There is no such product.', 'Questo prodotto non esiste.')
  const open = (await tasksAsked(caller, [style.id])).get(`${style.id}|${body.paper}`)
  if (open) return { taskId: open.taskId, who: open.who ?? '', already: true }
  const keeper = (await keepersReader(caller, context.tenantId, new Date()))(PAPER_KEEPER[body.paper], style.companyId).find((one) => one.id !== context.actorId)
  if (!keeper) throw new ConflictError('Nobody in the office may add this paper: the Owner gives somebody the role first.', 'Nessuno in ufficio può aggiungere questo documento: prima il titolare deve dare il ruolo a qualcuno.')
  const words = askWords({ paper: body.paper, style: style.code, day: body.day ?? null, locale: keeper.locale })
  const { task } = await createTask(caller, { ...words, record: { type: 'Style', id: style.id }, assigneeId: keeper.id, dueDate: body.day ?? null }, idempotencyKey ? `${idempotencyKey}:task` : undefined)
  await command(caller, { name: ASKED, idempotencyKey, input: body }, async (tools) => {
    tools.audit({ action: ASKED, recordType: 'Style', recordId: style.id, companyId: style.companyId, siteId: null, after: { paper: body.paper, taskId: task.id, assigneeId: keeper.id } })
    return { taskId: task.id }
  })
  return { taskId: task.id, who: keeper.name, already: false }
}
