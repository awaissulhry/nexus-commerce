import { INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import type { Prisma } from '@nexus/factory-db'
import { scopeWhere } from '@nexus/factory-domain/core/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { officeContextOf } from '../store'
import { PRESS_COLUMNS, outcomeOf, pressViews, type PressRow } from './store'

const LOOK_BACK_MS = 30 * 86_400_000
/** A mail that left and did not arrive. */
const CAME_BACK = new Set(['BOUNCED', 'FAILED'])

/**
 * GET /invoicing/presses (invoices.view): what a person still looks at: presses that wait or are under way; those that were refused while
 * their draft (or reminder) still waits; and invoices whose mail did not go and none went after. The newest press of a record speaks for it.
 */
export async function openPresses(caller: CommandCaller, query: { readonly companyId?: string | undefined }) {
  const context = officeContextOf(caller)
  const now = serverClock.now()
  const wall = scopeWhere(actorOf(context), INVOICES_VIEW, { company: 'companyId', party: 'partyId' }) as Prisma.MoneyPressWhereInput
  return caller.withClient(async (db) => {
    const rows = await db.moneyPress.findMany({
      where: { AND: [wall, query.companyId ? { companyId: query.companyId } : {}, { OR: [{ status: { in: ['WAITING', 'ACTED'] } }, { status: { in: ['REFUSED', 'DONE'] }, createdAt: { gte: new Date(now.getTime() - LOOK_BACK_MS) } }] }] },
      select: PRESS_COLUMNS,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1000,
    })
    const newest = new Map<string, PressRow>()
    for (const row of rows) if (!newest.has(row.recordId)) newest.set(row.recordId, row)
    const seen = [...newest.values()]
    const refused = seen.filter((row) => row.status === 'REFUSED')
    const drafts = new Set((await db.invoice.findMany({ where: { id: { in: refused.map((row) => row.recordId) }, status: 'DRAFT' }, select: { id: true } })).map((row) => row.id))
    const reminders = new Set((await db.paymentReminder.findMany({ where: { id: { in: refused.map((row) => row.recordId) }, status: { in: ['PREPARED', 'APPROVED'] } }, select: { id: true } })).map((row) => row.id))
    // The newest mail of an invoice speaks for it: none went, or it came back days later. A later one that went takes the row away.
    const sent = seen.filter((row) => row.status === 'DONE' && row.kind === 'INVOICE_SEND' && (outcomeOf(row).mail?.state === 'NOT_SENT' || outcomeOf(row).mail?.state === 'QUEUED'))
    const lastMail = new Map((sent.length === 0 ? [] : await db.emailOutbound.findMany({ where: { recordType: 'Invoice', recordId: { in: sent.map((row) => row.recordId) } }, select: { recordId: true, status: true }, orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }] })).map((row) => [row.recordId, row.status as string]))
    const cameBack = new Set([...lastMail].flatMap(([id, status]) => (id && CAME_BACK.has(status) ? [id] : [])))
    const unsent = sent.filter((row) => (lastMail.has(row.recordId) ? cameBack.has(row.recordId) : outcomeOf(row).mail?.state === 'NOT_SENT'))
    const shown = seen.filter((row) => row.status === 'WAITING' || row.status === 'ACTED' || (row.status === 'REFUSED' ? drafts.has(row.recordId) || reminders.has(row.recordId) : unsent.includes(row)))
    return { presses: await pressViews(db, context, shown, now, cameBack) }
  })
}
