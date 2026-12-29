/**
 * Settings › Alerts › By mail to me: new orders, new returns, changes that did not arrive. Each person chooses for themselves.
 *
 * Until 28 December 2026 the page kept such choices and nothing sent them. Those old rows (`NEW_ORDER`, `RETURN_REQUEST`, `SYNC_FAILURE`)
 * start nothing: the page asks once "You chose this in the past. Send it now?", and only the answer makes a row that counts (`MAIL_…`).
 *
 *   one mail an hour at most for one thing, with everything that came since the last one; nothing new = no mail
 *   only an active person of this business who may see the thing, at the address they sign in with
 *   not in their quiet hours: it waits, and comes with everything in one mail
 *   only when mails may leave this server; while they may not, nothing is counted as told
 * `mailedAt` is moved before the mail goes, by one server only. When the mail service says no, it goes back and the next look tries again.
 */
import type { Prisma } from '@prisma/client'
import { FEATURES as F, PAGES as PG } from '@nexus/shared/permissions'
import { channelLabel } from '@nexus/shared/channel-label'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { mailsLeave, sendEmail } from '../email/transport.js'

export type MyMailKind = 'orders' | 'returns' | 'failed'
interface Told { count: number; lines: string[] }
interface Kind {
  id: MyMailKind; row: string; /** The row of the old page, which nothing ever read. */ old: string; label: string; words: string; need: string
  subject: (n: number) => string; href: string; read: (since: Date, until: Date) => Promise<Told>
}
const SHOWN = 10, DAY_MS = 24 * 3600_000, HOUR_MS = 3600_000
/** After a pause (mails were off, the job stood still) the first mail tells of the last day, not of a month. */
const LOOK_BACK_MS = DAY_MS
const between = (gt: Date, lte: Date) => ({ gt, lte })
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

export const MY_MAILS: readonly Kind[] = [
  {
    id: 'orders', row: 'MAIL_NEW_ORDER', old: 'NEW_ORDER', label: 'New orders', words: 'What came in since the last mail', need: PG.orders, href: '/orders/all',
    subject: (n) => plural(n, 'new order', 'new orders'),
    read: async (since, until) => {
      // An order that a first import brings in may be a year old: that is no news. The parcel of a swap is no sale.
      const where: Prisma.OrderWhereInput = { createdAt: between(since, until), deletedAt: null, replacesReturnId: null, status: { not: 'CANCELLED' }, OR: [{ purchaseDate: null }, { purchaseDate: { gt: new Date(since.getTime() - 3 * DAY_MS) } }] }
      const [count, rows] = await Promise.all([prisma.order.count({ where }), prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, take: SHOWN, select: { channel: true, marketplace: true, channelOrderId: true, items: { select: { quantity: true } } } })])
      return { count, lines: rows.map((o) => `${o.channelOrderId}, ${channelLabel(o.channel)}${o.marketplace ? ` ${o.marketplace}` : ''}, ${plural(o.items.reduce((sum, i) => sum + i.quantity, 0), 'piece', 'pieces')}`) }
    },
  },
  {
    id: 'returns', row: 'MAIL_NEW_RETURN', old: 'RETURN_REQUEST', label: 'New returns', words: 'What buyers want to send back since the last mail', need: F.returnsView, href: '/fulfillment/returns',
    subject: (n) => plural(n, 'new return', 'new returns'),
    read: async (since, until) => {
      const where: Prisma.ReturnWhereInput = { createdAt: between(since, until), isFbaReturn: false }
      const [count, rows] = await Promise.all([prisma.return.count({ where }), prisma.return.findMany({ where, orderBy: { createdAt: 'desc' }, take: SHOWN, select: { rmaNumber: true, channel: true, order: { select: { channelOrderId: true } }, items: { select: { sku: true, quantity: true } } } })])
      return { count, lines: rows.map((r) => [r.order ? `Order ${r.order.channelOrderId}` : r.rmaNumber ?? 'Return', channelLabel(r.channel), r.items.map((i) => `${i.quantity} × ${i.sku}`).join(', ')].filter(Boolean).join(', ')) }
    },
  },
  {
    id: 'failed', row: 'MAIL_FAILED_CHANGE', old: 'SYNC_FAILURE', label: 'Changes that did not arrive', words: 'A price, a stock number or a text that a channel did not take, after every try', need: PG.syncLogs, href: '/channels',
    subject: (n) => plural(n, 'change did not arrive', 'changes did not arrive'),
    read: async (since, until) => {
      const where: Prisma.OutboundSyncQueueWhereInput = { isDead: true, diedAt: between(since, until) }
      const [count, rows] = await Promise.all([prisma.outboundSyncQueue.count({ where }), prisma.outboundSyncQueue.findMany({ where, orderBy: { diedAt: 'desc' }, take: SHOWN, select: { targetChannel: true, targetRegion: true, product: { select: { sku: true } }, channelListing: { select: { product: { select: { sku: true } } } } } })])
      return { count, lines: rows.map((q) => [q.product?.sku ?? q.channelListing?.product?.sku ?? 'A product that is gone', `${channelLabel(q.targetChannel)}${q.targetRegion ? ` ${q.targetRegion}` : ''}`].join(', ')) }
    },
  },
]

// ── The page ────────────────────────────────────────────────────────

export interface MyMail { id: MyMailKind; label: string; words: string; mail: boolean; /** This person may see the thing itself. */ forMe: boolean; /** Chosen on the old page, never answered here. */ ask: boolean }
export async function readMyMails(userId: string, can: (permission: string) => boolean): Promise<{ mailsLeave: boolean; items: MyMail[] }> {
  const rows = await prisma.notificationPreference.findMany({ where: { userId, eventType: { in: MY_MAILS.flatMap((k) => [k.row, k.old]) } }, select: { eventType: true, email: true, digestCadence: true } })
  const at = (type: string) => rows.find((row) => row.eventType === type)
  return { mailsLeave: await mailsLeave(), items: MY_MAILS.map((k) => { const now = at(k.row), before = at(k.old), forMe = can(k.need); return { id: k.id, label: k.label, words: k.words, mail: now?.email ?? false, forMe, ask: forMe && !now && !!before?.email && before.digestCadence !== 'off' } }) }
}
/** Also the "No" to the old choice stands here, so it is asked once. From now on: what came before is not told. */
export async function saveMyMail(userId: string, id: unknown, mail: boolean, can: (permission: string) => boolean, now = new Date()): Promise<{ error: string } | null> {
  const kind = MY_MAILS.find((k) => k.id === id)
  if (!kind) return { error: 'Nexus has no such mail.' }
  if (mail && !can(kind.need)) return { error: 'You may not see this, so it cannot be mailed to you.' }
  const row = await prisma.notificationPreference.findFirst({ where: { userId, eventType: kind.row }, select: { id: true, email: true } })
  if (!row) await prisma.notificationPreference.create({ data: { userId, eventType: kind.row, email: mail, inApp: false, mailedAt: now } })
  else if (row.email !== mail) await prisma.notificationPreference.update({ where: { id: row.id }, data: { email: mail, ...(mail ? { mailedAt: now } : {}) } })
  return null
}

// ── The mails ───────────────────────────────────────────────────────

/** "22:00" to "07:00" goes over midnight. The clock is the person's, else the business's place. */
export function inQuietHours(person: { quietHoursStart: string | null; quietHoursEnd: string | null; timezone: string | null }, now: Date): boolean {
  const { quietHoursStart: from, quietHoursEnd: to } = person
  if (!from || !to || from === to) return false
  let at: string
  const clock = (timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now)
  try { at = clock(person.timezone || 'Europe/Rome') } catch { at = clock('Europe/Rome') }
  return from < to ? at >= from && at < to : at >= from || at < to
}
const html = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** One look for the business in context (jobs/my-mails.job.ts, every 10 minutes). Answers what went out. */
export async function sendMyMails(now = new Date()): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 }
  if (!(await mailsLeave())) return out
  const workspaceId = workspaceIdForQuery()
  for (const kind of MY_MAILS) {
    const rows = await prisma.notificationPreference.findMany({
      where: { eventType: kind.row, email: true, userId: { not: null }, OR: [{ mailedAt: null }, { mailedAt: { lte: new Date(now.getTime() - HOUR_MS) } }] },
      select: { id: true, mailedAt: true, user: { select: { id: true, email: true, quietHoursStart: true, quietHoursEnd: true, timezone: true } } },
    })
    if (rows.length === 0) continue
    // The right of today, not of the day they chose it.
    const may = new Set((await prisma.workspaceMembership.findMany({ where: { workspaceId, status: 'active', userId: { in: rows.map((row) => row.user!.id) }, user: { status: 'active' }, roles: { some: { role: { OR: [{ key: 'OWNER' }, { permissions: { has: kind.need } }] } } } }, select: { userId: true } })).map((m) => m.userId))
    for (const { id, mailedAt, user } of rows) {
      if (!user?.email || !may.has(user.id) || inQuietHours(user, now)) continue
      const since = new Date(Math.max(mailedAt?.getTime() ?? 0, now.getTime() - LOOK_BACK_MS)), told = await kind.read(since, now)
      if (told.count === 0) continue
      // One server takes it: the others find another time here.
      const mine = await prisma.notificationPreference.updateMany({ where: { id, email: true, mailedAt }, data: { mailedAt: now } })
      if (mine.count !== 1) continue
      const result = await sendEmail(mailOf(kind, told, user.email, workspaceId, `my-mail:${id}:${now.toISOString()}`))
      if (result.ok && !result.dryRun) { out.sent++; continue }
      out.failed++
      logger.warn('[my-mails] a mail was not taken', { kind: kind.id, error: result.error })
      // No answer at all: it may have gone. Then it is not sent a second time.
      if (!result.noAnswer) await prisma.notificationPreference.updateMany({ where: { id, mailedAt: now }, data: { mailedAt } })
    }
  }
  return out
}

function mailOf(kind: Kind, { count, lines }: Told, to: string, workspaceId: string, idempotencyKey: string) {
  const web = process.env.NEXUS_WEB_URL?.replace(/\/$/, ''), link = web ? `${web}/w/${workspaceId}${kind.href}` : null, off = web ? `${web}/w/${workspaceId}/settings/alerts` : null
  const more = count > lines.length ? `and ${(count - lines.length).toLocaleString('en-GB')} more` : null, title = kind.subject(count)
  return {
    to, subject: title, tag: `my-mail-${kind.id}`, idempotencyKey,
    text: [title, '', ...lines, ...(more ? [more] : []), '', ...(link ? [`Open them: ${link}`] : []), `You chose this mail in Nexus, Settings, Alerts.${off ? ` Switch it off there: ${off}` : ''}`].join('\n'),
    html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;overflow-wrap:anywhere;max-width:480px;margin:0 auto;padding:24px;color:#1a1a1a"><h1 style="font-size:18px;margin:0 0 16px">${html(title)}</h1><ul style="padding-left:18px;margin:0">${[...lines, ...(more ? [more] : [])].map((line) => `<li>${html(line)}</li>`).join('')}</ul>${link ? `<p style="margin:20px 0"><a href="${html(link)}">Open them</a></p>` : ''}<p style="font-size:12px;color:#666">You chose this mail in Nexus, Settings, Alerts.${off ? ` <a href="${html(off)}">Switch it off there</a>.` : ''}</p></div>`,
  }
}
