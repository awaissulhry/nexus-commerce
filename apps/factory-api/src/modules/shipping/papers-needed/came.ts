import { z } from 'zod'
import { eventFor } from '@nexus/factory-domain/events/define'
import type { NeededPaper } from '@nexus/factory-domain/shipping/papers-needed/rules'
import { events as taskEvents } from '@nexus/factory-domain/tasks/events'
import { command, type CommandTools } from '../../../core/command'
import { defineHandler, type EventHandler } from '../../../platform/outbox/dispatch'
import { titlesOf } from './read'

/**
 * A paper that was asked for came ("Ask Quality…", ./ask.ts): its task is done by itself, whoever made the paper and wherever. A customs paper
 * closes it in the command that makes it; a paper of the law is made on the product's own page, and the worker closes the ask when it is
 * issued. A shipment that is cancelled waits for no customs paper any more.
 */

const taskCompleted = taskEvents.find((event) => event.type === 'task.completed')!

export async function closeAsksInCommand(tools: CommandTools, on: { readonly type: 'Style' | 'Shipment'; readonly id: string }, papers: readonly NeededPaper[], product: string | null, by: string): Promise<number> {
  const { tx, now } = tools
  const titles = papers.flatMap((paper) => titlesOf(paper, product))
  const open = await tx.task.findMany({ where: { recordType: on.type, recordId: on.id, status: 'OPEN', title: { in: titles } }, select: { id: true, companyId: true, siteId: true } })
  for (const task of open) {
    const where = { ...(task.companyId ? { companyId: task.companyId } : {}), ...(task.siteId ? { siteId: task.siteId } : {}) }
    await tx.task.update({ where: { id: task.id }, data: { status: 'DONE', closedAt: now, closedById: tools.context.audience === 'office' ? tools.context.actorId : null, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'tasks.complete', recordType: 'Task', recordId: task.id, ...where, before: { status: 'OPEN' }, after: { status: 'DONE', by } })
    tools.emit(eventFor(taskCompleted, { subject: task.id, ...where, payload: { taskId: task.id, recordType: on.type, recordId: on.id } }))
  }
  return open.length
}

export const PAPER_CAME_HANDLER = 'shipping.paperCame'
const CUSTOMS_PAPERS: readonly NeededPaper[] = ['CUSTOMS_INVOICE', 'POSTAL_FORM', 'EXPORT_ENTRY']
const OF_KIND: Readonly<Record<string, NeededPaper>> = { DECLARATION_OF_CONFORMITY: 'DECLARATION', USER_INFORMATION: 'LEAFLET' }

const issued = z.object({ styleId: z.uuid(), kind: z.string() })
const moved = z.object({ shipmentId: z.uuid(), to: z.string() })

export function paperCameHandler(): EventHandler {
  return defineHandler({
    name: PAPER_CAME_HANDLER,
    events: ['style.compliance_document_issued', 'shipment.status_changed'],
    async handle(event, { caller }) {
      const of = event.type === 'shipment.status_changed' ? cancelled(event.payload) : paperOf(event.payload)
      if (!of) return
      const waits = await caller.withClient((client) => client.task.count({ where: { recordType: of.on.type, recordId: of.on.id, status: 'OPEN' } }))
      if (waits === 0) return
      await command(caller, { name: PAPER_CAME_HANDLER, idempotencyKey: `paper-came:${event.eventId}`, input: of, causationId: event.eventId }, async (tools) => {
        const style = of.on.type === 'Style' ? await tools.tx.style.findUnique({ where: { id: of.on.id }, select: { name: true } }) : null
        const closed = await closeAsksInCommand(tools, of.on, of.papers, style?.name ?? null, PAPER_CAME_HANDLER)
        tools.audit({ action: PAPER_CAME_HANDLER, recordType: of.on.type, recordId: of.on.id, after: { papers: of.papers, closed } })
        return { closed }
      })
    },
  })
}

function cancelled(payload: unknown) {
  const { shipmentId, to } = moved.parse(payload)
  return to === 'CANCELLED' ? { on: { type: 'Shipment' as const, id: shipmentId }, papers: CUSTOMS_PAPERS } : null
}
function paperOf(payload: unknown) {
  const { styleId, kind } = issued.parse(payload)
  const paper = OF_KIND[kind]
  return paper ? { on: { type: 'Style' as const, id: styleId }, papers: [paper] } : null
}
