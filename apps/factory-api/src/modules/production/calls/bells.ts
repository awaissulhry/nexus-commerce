import type { Prisma } from '@nexus/factory-db'
import type { RuleContext } from '../../../platform/notifications/fan-out'

/** Who has a notice of it that still waits (`open`), and who was told and has none waiting any more (`over`). */
export async function bellsOfIt(context: Pick<RuleContext, 'tx'>, where: Prisma.NotificationWhereInput): Promise<{ readonly open: ReadonlySet<string>; readonly over: ReadonlySet<string> }> {
  const rows = await context.tx.notification.findMany({ where, select: { userId: true, doneAt: true } })
  const open = new Set(rows.filter((row) => row.doneAt === null).map((row) => row.userId))
  return { open, over: new Set(rows.map((row) => row.userId).filter((userId) => !open.has(userId))) }
}
