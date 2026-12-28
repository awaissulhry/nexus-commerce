/**
 * "No more review mails": the link in our review mails, and the page after it.
 *
 *   stopReviewMails   the link was pressed (or the mail program's own "Unsubscribe"): recorded at once.
 *   readReviewMails   what the page may show with its ticket: the address, half hidden, and whether the mails are off.
 *   sendThemAgain     "That was a mistake": takes back what that one press recorded, nothing else.
 *
 * The ticket in the page's address is not the token of the mail: it names one record of the list and ends after 30 days. A
 * bounced address, a complaint or a privacy request is never taken back with it.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publicTokenBody, scopePublicToken } from '../../lib/workspace-public-links.js'
import { buyerContact } from '../business-identity.service.js'
import { addSuppression, emailFromUnsubscribeToken, languageOfLastMail, unsubscribeTokenIsKeyed, verifyUnsubscribeToken } from '../reviews/email-suppression.service.js'
import { askedLanguage } from './buyer-language.js'
import { proofOf, proves } from './public-proof.js'

const TICKET_DAYS = 30
const PAGE = 5000

export function ticketOf(recordId: string, now = Date.now()): string | null {
  const until = Math.floor(now / 1000) + TICKET_DAYS * 86_400
  const proof = proofOf('review-mails', `${recordId}.${until}`)
  return proof ? scopePublicToken(`${recordId}.${until}.${proof}`) : null
}
export function recordOfTicket(ticket: string, now = Date.now()): string | null {
  const [, id, until, proof] = /^([\w-]{8,60})\.(\d{9,11})\.([\w-]+)$/.exec(publicTokenBody(ticket)) ?? []
  return id && Number(until) * 1000 > now && proves('review-mails', `${id}.${until}`, proof) ? id : null
}

/** "e•••a@mail.example": the person knows it again, a stranger does not learn it. */
export function halfHidden(email: string): string {
  const [name, place] = email.split('@')
  return !place ? '•••' : `${name[0] ?? ''}•••${name.length > 2 ? name[name.length - 1] : ''}@${place}`
}

/** Whose link it is: first everybody who ever got one of these mails, then the newest buyers (a link older than its record). */
async function addressOf(token: string): Promise<string | null> {
  const mailed: Prisma.OrderWhereInput = { OR: [{ reviewRequests: { some: { sentAt: { not: null } } } }, { reviewSentimentChecks: { some: { sentimentEmailSentAt: { not: null } } } }] }
  const read = (where: Prisma.OrderWhereInput, take: number, skip: number) => prisma.order.findMany({ where: { customerEmail: { not: '' }, ...where }, select: { customerEmail: true }, distinct: ['customerEmail'], orderBy: { createdAt: 'desc' }, take, skip })
  for (let skip = 0; skip < 200_000; skip += PAGE) {
    const rows = await read(mailed, PAGE, skip)
    const hit = emailFromUnsubscribeToken(token, rows.flatMap((row) => row.customerEmail || []))
    if (hit) return hit
    if (rows.length < PAGE) break
  }
  return emailFromUnsubscribeToken(token, (await read({}, 1000, 0)).flatMap((row) => row.customerEmail || []))
}

export interface StopInput { token?: unknown; email?: unknown; channel?: unknown; lang?: unknown; ip: string | null; userAgent: string | null }
/** Null: this link names nobody we know. */
export async function stopReviewMails(input: StopInput): Promise<{ channel: string | null; language: string | null; ticket: string | null } | null> {
  const token = typeof input.token === 'string' ? input.token : ''
  if (!token) return null
  const given = typeof input.email === 'string' && input.email.trim() ? input.email.trim().toLowerCase() : null
  const email = given ? (verifyUnsubscribeToken(given, token) ? given : null) : await addressOf(token)
  if (!email) return null
  const channel = typeof input.channel === 'string' && input.channel ? input.channel : null
  const { id } = await addSuppression({ email, channel, source: 'UNSUBSCRIBE_LINK', ipAddress: input.ip, userAgent: input.userAgent })
  const language = askedLanguage(input.lang) ?? await languageOfLastMail(email, channel).catch(() => null)
  return { channel, language, ticket: id && unsubscribeTokenIsKeyed(email, token) ? ticketOf(id) : null }
}

/** The page after the link, on our web: in the language of the mail, with the business of the mail. */
export function reviewMailsPage(stopped: Awaited<ReturnType<typeof stopReviewMails>>, language: unknown): string {
  const web = (process.env.NEXUS_WEB_URL ?? 'https://nexus-commerce-web.up.railway.app').replace(/\/$/, '')
  const from = scopePublicToken('seller')
  const lang = stopped?.language ?? askedLanguage(language)
  const query = stopped ? { channel: stopped.channel ?? 'all', from, ...(lang ? { lang } : {}), ...(stopped.ticket ? { t: stopped.ticket } : {}) } : { failed: '1', from, ...(lang ? { lang } : {}) }
  return `${web}/unsubscribed?${new URLSearchParams(query)}`
}

export interface ReviewMailsPage { seller: { name: string; email: string } | null; address: string | null; off: boolean }

export async function readReviewMails(ticket: string): Promise<ReviewMailsPage | null> {
  const id = recordOfTicket(ticket)
  if (!id) return null
  const record = await prisma.emailSuppression.findUnique({ where: { id }, select: { email: true, source: true } })
  return { seller: await buyerContact(), address: record ? halfHidden(record.email) : null, off: record !== null }
}

export async function sendThemAgain(ticket: string): Promise<boolean> {
  const id = recordOfTicket(ticket)
  if (!id) return false
  const { count } = await prisma.emailSuppression.deleteMany({ where: { id, source: 'UNSUBSCRIBE_LINK' } })
  // Pressed twice: it is so already.
  return count > 0 || !(await prisma.emailSuppression.findUnique({ where: { id }, select: { id: true } }))
}
