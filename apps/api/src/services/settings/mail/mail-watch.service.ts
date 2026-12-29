/** Settings › Mail — the look that nobody has to press for (jobs/mail-setup.job.ts), for the business in context. */
import prisma from '../../../db.js'
import { look } from './mail-setup.service.js'
import { theRow } from './mail-row.js'

const DAY = 24 * 3600_000

export async function mailSetupTick(now = new Date()): Promise<string> {
  const row = await theRow()
  if (!row?.credentials || (!row.domainId && !row.boxDomainId)) return 'nothing to look at'
  const waits = (!!row.domainId && !row.sendingOk) || (!!row.boxDomainId && !row.boxOk)
  const due = waits ? !!row.lookUntil && row.lookUntil > now : !row.lookedAt || now.getTime() - row.lookedAt.getTime() >= DAY - 60_000
  if (!due) return waits ? 'two weeks are over' : 'looked today'
  const { ready, boxReady } = await look()
  if (ready) await tell(row.updatedBy, 'Your mail lines are right', 'One step is left: send a test to yourself.')
  if (boxReady) await tell(row.updatedBy, 'Your mailbox for the chats works', 'Now give each channel its address.')
  return ready || boxReady ? 'ready' : 'looked'
}
async function tell(userId: string | null, title: string, body: string): Promise<void> {
  if (userId) await prisma.notification.create({ data: { userId, type: 'mail-setup', severity: 'info', title, body, entityType: 'Settings', entityId: 'mail', href: '/settings/mail' } })
}
