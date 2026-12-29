/**
 * A shop's sign-in ended — said once to the people who can act, wherever they are, until it works again.
 *
 * Before (2026-12-24) an account that became `needs_reauth` or `revoked` stopped every send and every new order, and
 * reached nobody: the "in-app" way of `alertService` is a line in the server log, and its e-mail goes out only when one
 * address is set for the whole server.
 *
 * One ending = one bell row for each owner and one e-mail to the owners and admins, never one per check (the checks run
 * every 15 minutes). The ending is the `status_change` event that says so; its id makes the bell row's id, so a second
 * call finds it even after it was read. When the login works again, or the account is disconnected on purpose, the open
 * rows are marked read. `syncSignInNotice` is called right after each change of state and again by the 15-minute sweep
 * (`jobs/channel-alerts.job.ts`), which also tells of endings from before this existed.
 *
 * Shops only (Amazon, eBay, Shopify, Etsy). The ads accounts (AMAZON_ADS, GOOGLE, META) use the same connection code and
 * keep exactly the alerts they had: nothing here reads or writes them.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { listActiveConnections, type ConnectionRow } from '../connection-resolver.service.js'
import { sendEmail } from '../email/transport.js'
import { mailIsOffFor, SIGN_IN_ENDED_ALERT } from '../settings/my-alerts.service.js'
import { raiseChannelAlertInTx } from './channel-alerts.service.js'

export const SIGN_IN_ENDED_KIND = 'channel-sign-in-ended' as const
/** The notice of an eBay notification that access was taken away; the sign-in notice takes its place. */
const REVOKED_KIND = 'channel-authorization-revoked'
const SHOP_NAME: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }
export const SHOP_CHANNELS = Object.keys(SHOP_NAME)
export const SIGN_IN_ENDED_STATES = ['needs_reauth', 'revoked']
const REPAIR_PERMISSION = 'channels.connect'

const ACCOUNT_SELECT = {
  id: true, workspaceId: true, channelType: true, authStatus: true, displayName: true, accountLabel: true, externalAccountId: true,
  grantVersion: true, lastErrorAt: true, updatedAt: true,
} as const
type Account = { id: string; workspaceId: string; channelType: string; authStatus: string; displayName: string | null; accountLabel: string | null; externalAccountId: string | null; grantVersion: number; lastErrorAt: Date | null; updatedAt: Date }

const isEnded = (account: Pick<Account, 'channelType' | 'authStatus'>) => account.channelType in SHOP_NAME && SIGN_IN_ENDED_STATES.includes(account.authStatus)
const nameOf = (account: Account) => account.accountLabel?.trim() || account.displayName?.trim() || null

interface Ending { id: string; at: Date }
/** When each account's sign-in ended: its newest change to an ended state. No event (an old row): its last error. */
async function endingsOf(accounts: readonly Account[]): Promise<Map<string, Ending>> {
  const events = accounts.length === 0 ? [] : await prisma.connectionEvent.findMany({
    where: { connectionId: { in: accounts.map((a) => a.id) }, type: 'status_change', OR: SIGN_IN_ENDED_STATES.map((state) => ({ detail: { path: ['to'], equals: state } })) },
    select: { id: true, connectionId: true, createdAt: true }, orderBy: { createdAt: 'desc' },
  })
  const out = new Map<string, Ending>()
  for (const event of events) if (event.connectionId && !out.has(event.connectionId)) out.set(event.connectionId, { id: event.id, at: event.createdAt })
  for (const account of accounts) if (!out.has(account.id)) out.set(account.id, { id: `state:${account.authStatus}:${account.grantVersion}`, at: account.lastErrorAt ?? account.updatedAt })
  return out
}

const workingAccounts = async () => (await listActiveConnections()).filter((c) => ![...SIGN_IN_ENDED_STATES, 'disconnected'].includes(c.authStatus))

/** An ended account that another, working account of the same seller replaced is history: nobody has to act on it. */
async function withoutReplaced(accounts: Account[], working?: ConnectionRow[]): Promise<Account[]> {
  working ??= await workingAccounts()
  const replaced = new Set(working.map((w) => `${w.channelType}|${w.externalAccountId}`))
  return accounts.filter((a) => !a.externalAccountId || !replaced.has(`${a.channelType}|${a.externalAccountId}`))
}

export type NoticeOutcome = 'raised' | 'open' | 'cleared' | 'none'

/** Bring the bell and the e-mail in line with one account's state now. Safe to call at any time, any number of times. */
export async function syncSignInNotice(connectionId: string): Promise<NoticeOutcome> {
  const account = await prisma.channelConnection.findUnique({ where: { id: connectionId }, select: ACCOUNT_SELECT }) as Account | null
  if (!account || !(account.channelType in SHOP_NAME) || account.workspaceId !== workspaceIdForQuery()) return 'none'
  if (!isEnded(account) || (await withoutReplaced([account])).length === 0) return (await clearNotices([account.id])) > 0 ? 'cleared' : 'none'

  const ending = (await endingsOf([account])).get(account.id)!
  const shop = SHOP_NAME[account.channelType]
  const name = nameOf(account)
  const alert = {
    kind: SIGN_IN_ENDED_KIND, severity: 'danger' as const,
    title: `${shop} sign-in ended${name ? `: ${name}` : ''}`,
    body: `Nothing goes to this ${shop} account, and none of its new orders come in, until somebody signs in again. Waiting changes go out by themselves after that.`,
    entityType: 'ChannelConnection', entityId: account.id, href: `/settings/channels?reconnect=${encodeURIComponent(account.id)}`,
    meta: { connectionId: account.id, channel: account.channelType, endedAt: ending.at.toISOString() },
  }
  const { created } = await raiseChannelAlertInTx(prisma, alert, { occurrenceId: ending.id, actorUserId: null, workspaceId: account.workspaceId })
  if (created === 0) {
    await mailAgain(account, alert, ending)
    return 'open'
  }
  // The older notice of the same ending says the same thing: one row, not two.
  await prisma.notification.updateMany({ where: { type: REVOKED_KIND, entityId: account.id, readAt: null }, data: { readAt: new Date() } })
  await keepOpenMails(account, ending, (await mailOwnersAndAdmins(account, alert, ending)).refused, 1)
  return 'raised'
}

/** Called next to a change of state: a notice that cannot be filed must never undo or fail the change it reports. */
export async function reportSignInState(connectionId: string): Promise<void> {
  try { await syncSignInNotice(connectionId) } catch (error) {
    logger.warn('[sign-in-ended] the notice could not be brought in line; the next sweep tries again', { connectionId, error: error instanceof Error ? error.message : String(error) })
  }
}

async function clearNotices(connectionIds: readonly string[]): Promise<number> {
  const { count } = await prisma.notification.updateMany({
    where: { type: { in: [SIGN_IN_ENDED_KIND, REVOKED_KIND] }, entityType: 'ChannelConnection', entityId: { in: [...connectionIds] }, readAt: null },
    data: { readAt: new Date() },
  })
  return count
}

/** Every shop account of this business: the ended ones told of, the working ones' open notices closed. */
export async function sweepSignInNotices(): Promise<Record<NoticeOutcome, number>> {
  const out: Record<NoticeOutcome, number> = { raised: 0, open: 0, cleared: 0, none: 0 }
  const [ended, open] = await Promise.all([
    prisma.channelConnection.findMany({ where: { channelType: { in: SHOP_CHANNELS }, authStatus: { in: SIGN_IN_ENDED_STATES } }, select: { id: true } }),
    prisma.notification.findMany({ where: { type: SIGN_IN_ENDED_KIND, readAt: null }, select: { entityId: true }, distinct: ['entityId'] }),
  ])
  for (const id of new Set([...ended.map((a) => a.id), ...open.map((n) => n.entityId).filter((id): id is string => !!id)])) out[await syncSignInNotice(id)]++
  return out
}

/** Active people of this business who may sign an account in again: its owners, and every role with the right. */
async function peopleWhoCanRepair(workspaceId: string): Promise<Array<{ id: string; name: string; email: string }>> {
  const members = await prisma.workspaceMembership.findMany({
    where: { workspaceId, status: 'active', user: { status: 'active' }, roles: { some: { role: { OR: [{ key: 'OWNER' }, { permissions: { has: REPAIR_PERMISSION } }] } } } },
    select: { user: { select: { id: true, displayName: true, email: true } } }, orderBy: { createdAt: 'asc' },
  })
  return members.map(({ user }) => ({ id: user.id, name: user.displayName.trim() || user.email, email: user.email }))
}

const html = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** The mail service can say no for a moment. The sweep (every 15 minutes) tries the people it refused again, for a day at most. */
const MAIL_TRIES = 96
interface OpenMails { ending: string; people: string[]; tries: number }
const noticeOf = (account: Account) => prisma.notification.findFirst({ where: { type: SIGN_IN_ENDED_KIND, entityType: 'ChannelConnection', entityId: account.id }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, meta: true } })
/** Who did not get the mail yet stands on the notice of this ending: with it, it goes when the sign-in works again. */
async function keepOpenMails(account: Account, ending: Ending, people: string[], tries: number): Promise<void> {
  const notice = await noticeOf(account)
  if (!notice) return
  const { openMails: before, ...meta } = (notice.meta ?? {}) as { openMails?: OpenMails }
  if (people.length === 0 && !before) return
  await prisma.notification.update({ where: { id: notice.id }, data: { meta: { ...meta, ...(people.length ? { openMails: { ending: ending.id, people, tries } } : {}) } as Prisma.InputJsonValue } })
}
async function mailAgain(account: Account, alert: { title: string; body: string; href: string }, ending: Ending): Promise<void> {
  const open = (((await noticeOf(account))?.meta ?? {}) as { openMails?: OpenMails }).openMails
  if (!open || open.ending !== ending.id || open.tries >= MAIL_TRIES) return
  const { refused } = await mailOwnersAndAdmins(account, alert, ending, new Set(open.people))
  await keepOpenMails(account, ending, refused, open.tries + 1)
}

/** One e-mail per ending and person. When e-mail is off it is said in the log as off, never counted as sent. `refused` = who did not get it. */
async function mailOwnersAndAdmins(account: Account, alert: { title: string; body: string; href: string }, ending: Ending, only?: ReadonlySet<string>): Promise<{ answer: 'sent' | 'off' | 'failed' | 'nobody'; refused: string[] }> {
  const people = (await peopleWhoCanRepair(account.workspaceId)).filter((p) => !only || only.has(p.id))
  // The server's own alert address (NEXUS_CONNECTION_ALERT_EMAIL) already got this ending from `alertService`.
  const already = process.env.NEXUS_CONNECTION_ALERT_EMAIL?.trim().toLowerCase()
  // Settings › My account: somebody who does not want this mail still has the bell and the red bar.
  const off = await mailIsOffFor(people.map((p) => p.id), SIGN_IN_ENDED_ALERT)
  const to = [...new Set(people.filter((p) => !off.has(p.id)).map((p) => p.email.trim()).filter((email) => email && email.toLowerCase() !== already))]
  if (to.length === 0) return { answer: 'nobody', refused: [] }
  const web = process.env.NEXUS_WEB_URL?.replace(/\/$/, '')
  const link = web ? `${web}/w/${account.workspaceId}${alert.href}` : null
  let answer: 'sent' | 'off' | 'failed' = 'sent'
  const refused: string[] = []
  // One message each: nobody sees another person's address.
  for (const email of to) {
    const result = await sendEmail({
      to: email, subject: alert.title, tag: 'connection-sign-in-ended',
      text: `${alert.title}\n\n${alert.body}${link ? `\n\nSign in again: ${link}` : '\n\nOpen Settings, then Connections, and sign in again.'}`,
      html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;overflow-wrap:anywhere;max-width:480px;margin:0 auto;padding:24px;color:#1a1a1a"><h1 style="font-size:18px;margin:0 0 16px">${html(alert.title)}</h1><p>${html(alert.body)}</p>${link ? `<p style="margin:20px 0"><a href="${html(link)}">Sign in again</a></p>` : '<p>Open Settings, then Connections, and sign in again.</p>'}</div>`,
    })
    if (result.dryRun) answer = 'off'
    else if (!result.ok) { answer = 'failed'; refused.push(...people.filter((p) => p.email.trim() === email).map((p) => p.id)); logger.warn('[sign-in-ended] an e-mail was refused', { connectionId: account.id, error: result.error }) }
  }
  logger.info('[sign-in-ended] e-mail', { connectionId: account.id, ending: ending.id, answer, recipients: to.length })
  return { answer, refused }
}

export interface EndedSignIn {
  accountId: string
  channel: string
  channelName: string
  accountName: string | null
  endedAt: string
  /** The channel has another account here that works: the bar names the ended one, and speaks of its orders only. */
  othersWork: boolean
  /** Changes that wait for this account and go out by themselves after the sign-in. */
  waiting: number
  /** This business only uses the account: its own business has to sign in. */
  ownedElsewhere: boolean
}
export interface SignInState { ended: EndedSignIn[]; canRepair: boolean; whoCan: string[] }

/** What the red bar on every page says: the shop accounts of this business whose sign-in ended, the oldest first. */
export async function signInState(canRepair: boolean): Promise<SignInState> {
  const here = workspaceIdForQuery()
  const all = await prisma.channelConnection.findMany({ where: { channelType: { in: SHOP_CHANNELS }, authStatus: { in: SIGN_IN_ENDED_STATES } }, select: ACCOUNT_SELECT }) as Account[]
  if (all.length === 0) return { ended: [], canRepair, whoCan: [] }
  const working = await workingAccounts()
  const accounts = await withoutReplaced(all, working)
  if (accounts.length === 0) return { ended: [], canRepair, whoCan: [] }
  const [endings, queue, people] = await Promise.all([
    endingsOf(accounts),
    prisma.outboundSyncQueue.groupBy({
      by: ['channelConnectionId'], _count: { _all: true },
      // Waiting, or held for the sign-in (AUTH_REQUIRED: tried again by itself once the login works).
      where: { channelConnectionId: { in: accounts.map((a) => a.id) }, isDead: false, OR: [{ syncStatus: { in: ['PENDING', 'IN_PROGRESS'] } }, { syncStatus: 'FAILED', errorCode: 'AUTH_REQUIRED' }] },
    }),
    canRepair ? [] : peopleWhoCanRepair(here),
  ])
  const waiting = new Map(queue.map((row) => [row.channelConnectionId, row._count._all]))
  const ended = accounts.map((account): EndedSignIn => ({
    accountId: account.id, channel: account.channelType, channelName: SHOP_NAME[account.channelType], accountName: nameOf(account),
    endedAt: endings.get(account.id)!.at.toISOString(), waiting: waiting.get(account.id) ?? 0,
    othersWork: working.some((w) => w.channelType === account.channelType), ownedElsewhere: account.workspaceId !== here,
  })).sort((a, b) => a.endedAt.localeCompare(b.endedAt))
  return { ended, canRepair, whoCan: people.map((p) => p.name) }
}
