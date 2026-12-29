/**
 * Settings › Mail, second half — the mailbox for the chats. Amazon, the own shop and Etsy bring the words of a buyer only by e-mail. One
 * press makes the receiving side at the mail service:
 *
 *   1. a domain that takes mails in. The sending domain does it too when it is a part of theirs ("post.example.com") and nothing else gets
 *      its mails; else "in.example.com". Never their main domain: its mailboxes would lose every mail
 *   2. the webhook that tells Nexus "a mail came in", with a secret of its own, kept like the key
 *   3. one line (MX) to copy; Nexus looks until it is there
 *
 * Then Messages gives each account its own address nobody can guess (messages/sources/source-store.ts), and the page says where to put it.
 */
import { randomUUID } from 'node:crypto'
import { resolveMx } from 'node:dns/promises'
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { encryptCredentials } from '../../../lib/crypto.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { logger } from '../../../utils/logger.js'
import { checkDomain, makeOrFindDomain, makeOrFindHook, readDomain, type MailDomain, type MailHook } from '../../email/resend-account.js'
import { publicApiOrigin } from '../../public-api-origin.js'
import { boxLineStops } from '../../messages/sources/mail/own-box.js'
import { organisationOf } from '../../messages/sources/mail/sender-check.js'
import { asSaid, FAILED, keyOf, linesOf, linkOf, LOOKS_FOR_MS, note, stop, theRow, type Actor, type LineView, type Row } from './mail-row.js'

export type BoxStep = 'FIRST' | 'START' | 'LINES' | 'READY'
export interface BoxView {
  step: BoxStep
  /** Why it cannot be started now. */
  held: string | null
  domain: string | null
  failed: boolean
  lines: LineView[]
  connect: { name: string; url: string } | null
  /** Accounts that bring their chats by mail, and how many of them are not done yet; null = none is connected. */
  accounts: { all: number; open: number } | null
}

/** Where the webhook of this business knocks. Its id is no secret: only the signature opens the door. */
export const hookAddress = (origin: string, workspaceId: string) => `${origin}/api/webhooks/mail/resend/${encodeURIComponent(workspaceId)}`

const stepOf = (row: Row | null): BoxStep => (!row?.startedAt && !row?.boxDomainId ? 'FIRST' : !row?.boxDomainId || !row.boxHookSecret ? 'START' : row.boxOk ? 'READY' : 'LINES')

export async function readBox(row: Row | null): Promise<BoxView> {
  const step = stepOf(row)
  return {
    step, held: boxLineStops() ? 'The server does not allow it.' : step === 'FIRST' ? 'First your own mails must work.' : null, domain: row?.boxDomain ?? null, failed: FAILED.includes(row?.boxStatus ?? ''),
    lines: linesOf(row?.boxRecords, row?.boxDomain ?? null).filter((line) => line.kind === 'RECEIVE'), connect: (row?.boxConnect as BoxView['connect'] | null) ?? null, accounts: await mailAccounts(),
  }
}
/** The accounts that need an address, as Messages › Settings knows them. */
export async function mailAccounts(): Promise<BoxView['accounts']> {
  const { readSources } = await import('../../messages/source-read.js')
  const { sources } = await readSources()
  const mine = sources.filter((source) => source.kind.endsWith('_MAIL') && source.isOn)
  return mine.length ? { all: mine.length, open: mine.filter((source) => source.action?.kind === 'SETUP' || (source.steps ?? []).some((step) => !step.done)).length } : null
}

/** Who gets the mails of a domain today. Asked before anything is taken over. [] = nobody; null = the internet gave no answer, so nobody knows. */
export const internet = {
  mailServers: async (domain: string): Promise<string[] | null> => {
    try { return (await resolveMx(domain)).map((mx) => mx.exchange.toLowerCase()) } catch (error) { return ['ENOTFOUND', 'ENODATA'].includes((error as { code?: string }).code ?? '') ? [] : null }
  },
}
const THEIRS = /(?:^|\.)(?:amazonaws\.com|amazonses\.com|resend\.(?:com|dev))$/
/** Its own part of the domain, and nobody else reads its mails. */
const mayTakeOver = async (domain: string): Promise<boolean> => domain !== organisationOf(domain) && ((await internet.mailServers(domain))?.every((host) => THEIRS.test(host)) ?? false)

const HOOK_WAIT_MS = 2 * 60_000
const making = (id: string | null) => { const at = /^making:(\d+):/.exec(id ?? '')?.[1]; return at ? Number(at) : null }

const looked = (domain: MailDomain) => ({ boxDomain: domain.name, boxDomainId: domain.id, boxStatus: domain.status, boxOk: domain.receivingOk, boxRecords: domain.lines as unknown as Prisma.InputJsonValue })

export async function startBox(actor: Actor): Promise<void> {
  if (boxLineStops()) stop('STOPPED', 'The server does not allow it.')
  const row = await theRow()
  if (!row?.startedAt || !row.domain) return stop('NOT_READY', 'First your own mails must work.')
  const origin = publicApiOrigin()
  if ('error' in origin) return stop('NO_PUBLIC_ADDRESS', 'Nexus does not know its own address on the internet. The person who looks after the server must set it.')
  const key = await keyOf(row)
  // One press at a time: two webhooks for one address would knock with two secrets.
  const mark = `making:${Date.now()}:${randomUUID()}`, since = making(row.boxHookId)
  if (since !== null && Date.now() - since < HOOK_WAIT_MS) return stop('BUSY', 'This is being made already. Wait a moment.')
  const mine = await prisma.businessMail.updateMany({ where: { id: row.id, boxHookId: row.boxHookId }, data: { boxHookId: mark } })
  if (mine.count !== 1) return stop('BUSY', 'This is being made already. Wait a moment.')
  try {
    const name = row.boxDomain ?? ((await mayTakeOver(row.domain)) ? row.domain : `in.${organisationOf(row.domain)}`)
    const domain = await makeOrFindDomain(key, name, { receiving: true })
    const hook = await makeOrFindHook(key, hookAddress(origin.origin, workspaceIdForQuery()))
    if (!domain.receivingOk) await checkDomain(key, domain.id).catch(() => undefined)
    const { blob, keyId } = await encryptCredentials({ signingSecret: hook.signingSecret })
    const saved = await prisma.businessMail.updateMany({
      where: { id: row.id, boxHookId: mark },
      data: { ...looked(domain), boxConnect: domain.receivingOk ? Prisma.DbNull : await linkOf(key, domain.id), boxHookId: hook.id, boxHookSecret: blob, boxHookKeyId: keyId, lookedAt: new Date(), lookError: null, lookUntil: new Date(Date.now() + LOOKS_FOR_MS), updatedBy: actor.id },
    })
    if (!saved.count) stop('BUSY', 'Somebody changed this in between. Look again.')
    await note({ chatMailbox: row.boxDomain }, { chatMailbox: domain.name })
  } catch (error) {
    await prisma.businessMail.updateMany({ where: { id: row.id, boxHookId: mark }, data: { boxHookId: since === null ? row.boxHookId : null } })
    asSaid(error)
  }
}

/** Answers if the mailbox became ready now. */
export async function lookAtBox(key: string, row: Row, options: { pressed?: boolean } = {}): Promise<boolean> {
  if (!row.boxDomainId) return false
  if (options.pressed && !row.boxOk) await checkDomain(key, row.boxDomainId)
  const domain = (await readDomain(key, row.boxDomainId)) ?? stop('GONE', 'Resend does not know the domain of the mailbox any more. Make it again.')
  if (!options.pressed && !domain.receivingOk && ['not_started', ...FAILED].includes(domain.status)) await checkDomain(key, row.boxDomainId)
  await prisma.businessMail.updateMany({ where: { id: row.id, boxDomainId: row.boxDomainId }, data: looked(domain) })
  return domain.receivingOk && !row.boxOk
}

/** A new key: the mailbox goes on when its domain stands in that account too, with the webhook of that account. Else it must be made again. */
export async function carryBoxOver(key: string, there: readonly MailDomain[], actor: Actor): Promise<void> {
  const row = await theRow()
  if (!row?.boxHookId || making(row.boxHookId) !== null) return
  const same = there.find((domain) => domain.name === row.boxDomain), origin = publicApiOrigin()
  let hook: MailHook | null = null
  if (same && !('error' in origin)) hook = await makeOrFindHook(key, hookAddress(origin.origin, workspaceIdForQuery())).catch((error) => { logger.warn('[mail-setup] the webhook was not found with the new key', { problem: (error as { problem?: string }).problem }); return null })
  const secret = hook ? await encryptCredentials({ signingSecret: hook.signingSecret }) : null
  await prisma.businessMail.update({
    where: { id: row.id },
    data: hook && secret && same ? { boxDomainId: same.id, boxHookId: hook.id, boxHookSecret: secret.blob, boxHookKeyId: secret.keyId, updatedBy: actor.id }
      : { boxDomainId: null, boxStatus: null, boxOk: false, boxRecords: Prisma.DbNull, boxConnect: Prisma.DbNull, boxHookId: null, boxHookSecret: null, boxHookKeyId: null, updatedBy: actor.id },
  })
}
