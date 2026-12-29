/**
 * Messages › mail — the mailbox of this business (Settings › Mail), or the one of the server. A business that made its own needs no line on
 * the server; NEXUS_ENABLE_INBOUND_MAIL=0 stops the reading everywhere. The lines of the server count as before for everybody else:
 * NEXUS_ENABLE_INBOUND_MAIL=1, NEXUS_MESSAGES_MAIL_DOMAIN, RESEND_WEBHOOK_SECRET, RESEND_API_KEY.
 */
import prisma from '../../../../db.js'
import { decryptCredentials } from '../../../../lib/crypto.js'
import { envEnabled } from '../../../../utils/env-flag.js'
import { knowsBusiness, lineStops, openKey } from '../../../email/mail-service.js'
import { INBOUND_MAIL_SWITCH } from './mail-event.js'

export const boxLineStops = (): boolean => lineStops(INBOUND_MAIL_SWITCH)
const MAIL_DOMAIN = 'NEXUS_MESSAGES_MAIL_DOMAIN'
function serverDomain(): string | null {
  const value = (process.env[MAIL_DOMAIN] ?? '').trim().toLowerCase().replace(/^@/, '')
  return /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(value) ? value : null
}
const ownBox = async () => (knowsBusiness() ? prisma.businessMail.findFirst({ where: { boxOk: true, boxHookSecret: { not: null }, credentials: { not: null } }, select: { boxDomain: true } }) : null)

/** The domain whose mails the mail service hands to Nexus for this business; null = none yet. */
export async function mailDomain(): Promise<string | null> {
  return (await ownBox())?.boxDomain ?? serverDomain()
}
/** Is the reading of mails on for this business? */
export async function readsMails(): Promise<boolean> {
  return envEnabled(INBOUND_MAIL_SWITCH) || (!boxLineStops() && !!(await ownBox()))
}
/** The secret of this business's webhook; null = it has none. Never log it. */
export async function ownHookSecret(): Promise<string | null> {
  const row = await prisma.businessMail.findFirst({ where: { boxHookSecret: { not: null } }, select: { boxHookSecret: true } })
  if (!row?.boxHookSecret) return null
  const { signingSecret } = await decryptCredentials(row.boxHookSecret)
  return typeof signingSecret === 'string' && signingSecret ? signingSecret : null
}
/** The keys that may read a mail of this business: its own first, then the one of the server (a mail that came in before). By the door of the business: only its own. */
export async function readingKeys(door?: 'BUSINESS'): Promise<string[]> {
  const row = knowsBusiness() ? await prisma.businessMail.findFirst({ where: { credentials: { not: null } }, select: { credentials: true } }) : null
  const own = row ? await openKey(row.credentials).catch(() => null) : null
  return [...new Set([own, door === 'BUSINESS' ? null : process.env.RESEND_API_KEY?.trim() || null].filter((key): key is string => !!key))]
}
