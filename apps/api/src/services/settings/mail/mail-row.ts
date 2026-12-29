/**
 * Settings › Mail — what the two halves of the page share: the row of the business, its key, and how a no of the mail service is said.
 * mail-setup.service.ts sends, mailbox.service.ts takes the mails of the chats in.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { writeSettingsAudit } from '../../../utils/settings-audit.js'
import { openKey } from '../../email/mail-service.js'
import { AccountError, connectLink, type DnsLine } from '../../email/resend-account.js'
import { organisationOf } from '../../messages/sources/mail/sender-check.js'

const DAY = 24 * 3600_000
/** So long Nexus asks again by itself after a press. Most lines are seen within hours, the mail service gives them 72 hours. */
export const LOOKS_FOR_MS = 14 * DAY

export type Actor = { id: string | null; email: string | null }
export class MailSetupError extends Error {
  constructor(readonly code: string, message: string, readonly statusCode: 400 | 404 | 409 | 502 = 409) { super(message); this.name = 'MailSetupError' }
}
export const stop = (code: string, message: string, status: 400 | 404 | 409 | 502 = 409): never => { throw new MailSetupError(code, message, status) }
/** What the mail service answered, as a sentence for the person who pressed. */
export function asSaid<T>(error: unknown): T {
  if (error instanceof MailSetupError) throw error
  if (!(error instanceof AccountError)) throw error
  if (error.problem === 'refused') return stop('REFUSED', `Resend said no${error.said ? `: “${error.said}”` : '.'} Nothing was changed here.`, 502)
  return stop(error.problem === 'key' ? 'KEY_WRONG' : error.problem === 'only-sends' ? 'KEY_ONLY_SENDS' : 'NO_ANSWER', error.message, error.problem === 'none' || error.problem === 'busy' ? 502 : 409)
}

export type Row = NonNullable<Awaited<ReturnType<typeof prisma.businessMail.findFirst>>>
export const theRow = () => prisma.businessMail.findFirst()
export async function ensureRow(actor: Actor): Promise<Row> {
  await prisma.businessMail.createMany({ data: [{ createdBy: actor.id }], skipDuplicates: true })
  return prisma.businessMail.findFirstOrThrow()
}
export async function keyOf(row: Pick<Row, 'credentials'> | null): Promise<string> {
  let key: string | null = null
  try { key = await openKey(row?.credentials ?? null) } catch { return stop('KEY_CLOSED', 'Nexus cannot open the saved key. Paste it again.') }
  return key ?? stop('NO_KEY', 'Paste the key of Resend first.')
}
/** What a person sees in the history: that it changed, never the key. */
export const note = (before: Record<string, unknown> | null, after: Record<string, unknown> | null) => writeSettingsAudit({ key: 'mail', action: 'update', before, after })

/** The mail service gave up on the lines, or lost what it knew. */
export const FAILED = ['failed', 'partially_failed', 'temporary_failure']
export interface LineView extends DnsLine { /** The whole name, for a company that wants it whole. */ whole: string }
export const linesOf = (value: unknown, domain: string | null): LineView[] => (Array.isArray(value) ? (value as DnsLine[]) : []).map((line) => ({ ...line, whole: wholeName(line.name, domain ?? '') }))
/**
 * "send" + "example.com" → "send.example.com"; "send.post" + "post.example.com" → "send.post.example.com". Resend gives the name without
 * the end of the domain; some companies want it with the end.
 */
export function wholeName(name: string, domain: string): string {
  const bare = name.replace(/\.$/, '').toLowerCase(), root = organisationOf(domain)
  if (!bare || bare === '@') return domain
  if (bare === root || bare.endsWith(`.${root}`)) return bare
  const sub = domain === root ? '' : domain.slice(0, -root.length - 1)
  return !sub || bare === sub || bare.endsWith(`.${sub}`) ? `${bare}.${root}` : `${bare}.${domain}`
}

/** Nice to have, never in the way: without it the lines are copied by hand. */
export const linkOf = async (key: string, domainId: string): Promise<Prisma.InputJsonValue | typeof Prisma.DbNull> => ((await connectLink(key, domainId).catch(() => null)) as Prisma.InputJsonValue | null) ?? Prisma.DbNull

