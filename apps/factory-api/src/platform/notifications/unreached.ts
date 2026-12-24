import type { FactoryClient } from '@nexus/factory-db'
import { ALWAYS_TOLD_PREFIX, ALWAYS_TOLD_TRIES_MS } from '@nexus/factory-domain/notifications/preferences/preferences'
import type { CommandTx } from '../../core/command'

/**
 * Whom of the office no mail reaches. Two things a person must know of a colleague, since the colleague cannot know it themselves:
 *
 *   ADDRESS  no mail goes to their address (blocked), or the last one to it came back
 *   NEWS     the news nobody can switch off (the factory's own bank account) did not reach them by mail, and they did not read it in the bell either
 *
 * Asked on Today for the Owners (modules/insights/sources/owners-unreached.ts) and at the person's name in Settings (platform/auth/users).
 */
export interface Unreached {
  readonly address: { readonly why: 'BLOCKED' | 'CAME_BACK'; readonly since: Date } | null
  /** The oldest such news of the last two weeks. */
  readonly news: { readonly since: Date; readonly companyId: string | null; readonly company: string } | null
}

/** A mail that did not arrive: it came back for good, or another mail server refused it (a full box, "not from you"): then it stays SENT, with how it came back. */
const NOT_ARRIVED = { OR: [{ status: { in: ['BOUNCED' as const, 'COMPLAINED' as const] } }, { status: 'SENT' as const, bounceKind: { not: null } }] }
/** A letter that says "it did not arrive" may take its time: a mail that only left proves nothing for a day. */
export const PROVES_AFTER_MS = 24 * 3_600_000

/** A mail may take some time: before this nobody says that it did not arrive. */
export const NEWS_TAKES_MS = 30 * 60_000

type Db = Pick<FactoryClient | CommandTx, 'suppression' | 'emailOutbound' | 'notification'>

export async function unreachedAmong(db: Db, people: readonly { readonly id: string; readonly email: string }[], now: Date): Promise<Map<string, Unreached>> {
  if (people.length === 0) return new Map()
  const ids = people.map((person) => person.id)
  const addressOf = new Map(people.map((person) => [person.id, person.email.trim().toLowerCase()]))
  const blocked = new Map((await db.suppression.findMany({ where: { address: { in: [...new Set(addressOf.values())] }, liftedAt: null }, select: { address: true, at: true } })).map((row) => [row.address, row.at]))
  const back = await db.emailOutbound.findMany({ where: { ...NOT_ARRIVED, recordType: 'User', recordId: { in: ids } }, orderBy: { queuedAt: 'desc' }, select: { recordId: true, to: true, queuedAt: true, bouncedAt: true } })
  // To the address they have now: a corrected one starts anew.
  const last = new Map([...addressOf].flatMap(([id, address]) => {
    const mail = blocked.has(address) ? undefined : back.find((row) => row.recordId === id && row.to.some((to) => to.toLowerCase() === address))
    return mail ? [[id, mail] as const] : []
  }))
  const oldest = Math.min(...[...last.values()].map((mail) => mail.queuedAt.getTime()))
  const arrived = last.size === 0 ? [] : await db.emailOutbound.findMany({
    where: { bounceKind: null, queuedAt: { gt: new Date(oldest) }, to: { hasSome: [...last.keys()].map((id) => addressOf.get(id)!) }, OR: [{ status: 'DELIVERED' }, { status: 'SENT', queuedAt: { lt: new Date(now.getTime() - PROVES_AFTER_MS) } }] },
    select: { to: true, queuedAt: true },
  })
  const cameBack = new Map([...last].flatMap(([id, mail]) => (arrived.some((row) => row.queuedAt > mail.queuedAt && row.to.includes(addressOf.get(id)!)) ? [] : [[id, mail.bouncedAt ?? mail.queuedAt] as const])))

  const told = await db.notification.findMany({
    where: { userId: { in: ids }, recordType: 'Company', messageKey: { startsWith: ALWAYS_TOLD_PREFIX }, readAt: null, doneAt: null, createdAt: { gt: new Date(now.getTime() - ALWAYS_TOLD_TRIES_MS), lt: new Date(now.getTime() - NEWS_TAKES_MS) } },
    orderBy: { createdAt: 'asc' },
    select: { userId: true, createdAt: true, companyId: true, recordLabel: true, deliveries: { where: { channel: 'EMAIL', outcome: 'SENT' }, select: { emailOutboundId: true } } },
  })
  const mails = told.flatMap((row) => row.deliveries.flatMap((delivery) => delivery.emailOutboundId ?? []))
  const returned = new Set(mails.length ? (await db.emailOutbound.findMany({ where: { ...NOT_ARRIVED, id: { in: mails } }, select: { id: true } })).map((mail) => mail.id) : [])
  const news = new Map<string, Unreached['news']>()
  for (const row of told) if (!news.has(row.userId) && row.deliveries.every((delivery) => delivery.emailOutboundId !== null && returned.has(delivery.emailOutboundId))) news.set(row.userId, { since: row.createdAt, companyId: row.companyId, company: row.recordLabel })

  const found = new Map<string, Unreached>()
  for (const [id, address] of addressOf) {
    const stop = blocked.get(address)
    const since = cameBack.get(id)
    const at = stop ? ({ why: 'BLOCKED', since: stop } as const) : since ? ({ why: 'CAME_BACK', since } as const) : null
    if (at || news.has(id)) found.set(id, { address: at, news: news.get(id) ?? null })
  }
  return found
}
