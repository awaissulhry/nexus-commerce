/**
 * Which mail service sends for this business, and may a mail leave at all? The ONE place that answers it; `transport.ts` sends.
 *
 *   BUSINESS  the row that an owner made in Settings › Mail (`BusinessMail`) and started there with "Send a test to me". It needs no
 *             line on the server; NEXUS_ENABLE_OUTBOUND_EMAILS=0 stops it like every other mail.
 *   SERVER    the lines of the server, as before 29 December 2026: NEXUS_ENABLE_OUTBOUND_EMAILS=true, RESEND_API_KEY, NEXUS_EMAIL_FROM.
 *             They count for every business that did not start one of its own, and wherever no business is known.
 *
 * Read at each call, never kept: a key that was taken away sends nothing from the next mail on. The key is opened only when a mail goes.
 */
import prisma from '../../db.js'
import { decryptCredentials } from '../../lib/crypto.js'
import { withIngressWorkspace } from '../../lib/workspace-ingress.js'
import { workspaceContext } from '../../lib/workspace-context.js'
import { logger } from '../../utils/logger.js'
import { envEnabled } from '../../utils/env-flag.js'

/** Off only when the line says so: a line on the server may stop a thing, it is not needed to start it. */
export const lineStops = (name: string): boolean => (process.env[name] ?? '').trim() !== '' && !envEnabled(name)
const MAILS_LINE = 'NEXUS_ENABLE_OUTBOUND_EMAILS'
export const mailsStopped = (): boolean => lineStops(MAILS_LINE)
/** Dry run or real, by the server's own line. */
export const serverSends = (): boolean => process.env[MAILS_LINE] === 'true'

/** Whether a value can go in an HTTP header as is: printable ASCII only (fetch refuses anything above 255). */
export const isHeaderSafe = (value: string): boolean => /^[\x21-\x7e]+$/.test(value)
/** A key that the mail service can have given: not empty, not a shortened stand-in ("re_…"). */
export const keyLooksReal = (key = process.env.RESEND_API_KEY?.trim() ?? ''): boolean => key.length >= 10 && isHeaderSafe(key)

export interface MailService {
  owner: 'BUSINESS' | 'SERVER'
  /** Do the switches let a mail out? False = a dry run (server), or stopped. */
  real: boolean
  /** The switches and a key that works: a mail can really leave. */
  leaves: boolean
  /** Why no mail can leave, in words for a person; null = it can. */
  held: string | null
  /** The address mails leave from, with its name; '' = none is set. */
  from: string
  /** Every domain the mail service sends for. */
  domains: string[]
  /** The key, opened now. Never log it, never put it into an answer. */
  key: () => Promise<string | null>
}

const domainOf = (address: string): string => (/<([^<>\s]+)>/.exec(address)?.[1] ?? address).split('@')[1]?.trim().toLowerCase() ?? ''

/** The one address of this server that the mail service knows ("Nexus <mail@example.com>", NEXUS_EMAIL_FROM); '' while none is set. */
export function serverFrom(): string {
  const set = process.env.NEXUS_EMAIL_FROM?.trim() ?? ''
  return set && !set.includes('<') ? `Nexus <${set}>` : set
}

export const SWITCHED_OFF = 'Sending mails is switched off on this server.'
export const NOT_SET_UP = 'No mail can leave yet. An owner sets it up in Settings › Mail.'
const KEY_REFUSED = 'The mail service does not take our key any more, so no mail can leave. An owner puts it right in Settings › Mail.'

function serverService(): MailService {
  const real = serverSends(), good = keyLooksReal()
  return {
    owner: 'SERVER', real, leaves: real && good, held: !real ? (mailsStopped() ? SWITCHED_OFF : NOT_SET_UP) : good ? null : NOT_SET_UP, from: serverFrom(),
    domains: [domainOf(serverFrom()), ...(process.env.NEXUS_EMAIL_DOMAINS ?? '').split(',').map((d) => d.trim().toLowerCase())].filter(Boolean),
    key: async () => process.env.RESEND_API_KEY?.trim() || null,
  }
}

/** With several businesses a call may come from nowhere (somebody who forgot the password): then no business speaks. */
export const knowsBusiness = (): boolean => !!workspaceContext() || process.env.NEXUS_WORKSPACES_ENABLED !== '1'
const FIELDS = { id: true, credentials: true, keyRefusedAt: true, domain: true, senderName: true, startedAt: true, buyerMails: true, buyerMailsAt: true } as const
/** The row of this business, when an owner made one. */
export const ownRow = async () => (knowsBusiness() ? prisma.businessMail.findFirst({ select: FIELDS }) : null)

export const openKey = async (blob: string | null): Promise<string | null> => {
  if (!blob) return null
  const { apiKey } = await decryptCredentials(blob)
  return typeof apiKey === 'string' && apiKey ? apiKey : null
}

export async function mailService(): Promise<MailService> {
  const row = await ownRow()
  if (!row?.startedAt || !row.credentials || !row.domain) return serverService()
  const held = mailsStopped() ? SWITCHED_OFF : row.keyRefusedAt ? KEY_REFUSED : null
  return { owner: 'BUSINESS', real: !mailsStopped(), leaves: held === null, held, from: `Nexus <${row.senderName}@${row.domain}>`, domains: [row.domain], key: () => openKey(row.credentials) }
}

/** The mail service said no to the key of this business: from now on every page says so, and nothing is tried again and again. */
export async function ownKeyRefused(): Promise<void> {
  try {
    await prisma.businessMail.updateMany({ where: { startedAt: { not: null }, keyRefusedAt: null }, data: { keyRefusedAt: new Date() } })
  } catch (error) { logger.warn('[mail] could not note that the key was refused', { kind: error instanceof Error ? error.name : 'unknown' }) }
}

/**
 * The mails of a login (password, new address) belong to a person, not to a business. The server's own lines send them; when they cannot,
 * a business of that person does: its id. Null = the call goes on as it is (the server, or the one business there is).
 */
export async function businessThatMailsFor(userId: string): Promise<string | null> {
  if (process.env.NEXUS_WORKSPACES_ENABLED !== '1' || serverService().leaves) return null
  const mine = await prisma.workspaceMembership.findMany({ where: { userId, status: 'active', workspace: { status: 'active' } }, select: { workspaceId: true }, orderBy: { createdAt: 'asc' } })
  for (const { workspaceId } of mine) if (await withIngressWorkspace(workspaceId, async () => { const found = await mailService(); return found.owner === 'BUSINESS' && found.leaves })) return workspaceId
  return null
}
/** Can a mail of this person's login leave? */
export async function mailsLeaveFor(userId: string): Promise<boolean> {
  if ((await mailService()).leaves) return true
  return (await businessThatMailsFor(userId)) !== null
}
/** Can a mail of a login leave at all, whoever asks? It says nothing about an address, so nobody learns from it who has a login. */
export async function loginMailsLeave(): Promise<boolean> {
  if (serverService().leaves) return true
  if (mailsStopped()) return false
  if (process.env.NEXUS_WORKSPACES_ENABLED !== '1') return (await mailService()).leaves
  const all = await prisma.workspace.findMany({ where: { status: 'active' }, select: { id: true }, orderBy: { id: 'asc' } })
  for (const { id } of all) if (await withIngressWorkspace(id, async () => (await mailService()).leaves)) return true
  return false
}
