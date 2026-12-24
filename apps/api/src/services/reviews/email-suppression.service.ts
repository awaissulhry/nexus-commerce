import { createHmac, timingSafeEqual } from 'node:crypto'
import { scopePublicToken, publicLinkSalt } from '../../lib/workspace-public-links.js'
import { workspaceKey } from '@nexus/database/workspace-context'
/**
 * RV.9.5 — Email suppression service.
 *
 * Single source of truth for "is this address allowed to receive
 * transactional review email?". Used by:
 *   - sendReviewRequestEmail (eBay/Shopify reviewer outreach)
 *   - sendSentimentCheckEmail (RV.6.3 diversion email)
 *   - public unsubscribe routes /api/email/unsubscribe/*
 *
 * The suppression table is keyed by (email, channel) where channel=null
 * means global suppression. A single check covers both cases:
 *
 *   isSuppressed('a@b.com', 'review-sentiment-check') →
 *     finds either { email, channel: 'review-sentiment-check' }
 *           OR     { email, channel: null }
 *
 * Note on legal posture: under EU GDPR (Art 21) + IT D.Lgs 196/2003 +
 * CAN-SPAM Section 5(a)(5), unsubscribe must be honored within 10
 * business days. By suppressing AT SEND TIME (not at unsubscribe time),
 * we honor instantly — no race window between a click and the next
 * cron tick.
 */

import type { Prisma } from '@prisma/client'
import { requestTextLanguageFor } from '@nexus/shared/review-request-text'
import prisma from '../../db.js'
import { shipToCountryOf } from '../orders/ship-to.js'
import { buyerLanguageOf } from '../outside/buyer-language.js'

export type SuppressionSource =
  | 'UNSUBSCRIBE_LINK'
  | 'BOUNCE_HARD'
  | 'COMPLAINT'
  | 'MANUAL'
  | 'GDPR_REQUEST'

/**
 * Our two review mails ("How was it?" and the review request). To a buyer they are one thing: the page after the link says "no more
 * review mails", so stopping one stops both. (Before 24 December 2026 a buyer who stopped "How was it?" got the request 5 days later.)
 */
const REVIEW_MAILS: readonly string[] = ['review-sentiment-check', 'review-request']
const listsOf = (channel: string): Prisma.EmailSuppressionWhereInput[] => [...(REVIEW_MAILS.includes(channel) ? REVIEW_MAILS : [channel]).map((c) => ({ channel: c })), { channel: null }]

export async function isEmailSuppressed(
  email: string,
  channel: string,
): Promise<{ suppressed: boolean; source?: string; reason?: string | null }> {
  const lower = email.trim().toLowerCase()
  if (!lower) return { suppressed: false }
  const row = await prisma.emailSuppression.findFirst({
    where: {
      email: lower,
      OR: listsOf(channel),
    },
    select: { source: true, reason: true, channel: true },
  })
  if (!row) return { suppressed: false }
  return { suppressed: true, source: row.source, reason: row.reason }
}

export async function addSuppression(opts: {
  email: string
  channel?: string | null
  source: SuppressionSource
  reason?: string | null
  ipAddress?: string | null
  userAgent?: string | null
}): Promise<{ created: boolean; id: string | null }> {
  const lower = opts.email.trim().toLowerCase()
  if (!lower) throw new Error('email is required')
  // Upsert against the (email, channel) unique. Postgres treats NULL as
  // distinct in unique constraints, so for channel=null we need a manual
  // existence check first.
  if (opts.channel == null) {
    const existing = await prisma.emailSuppression.findFirst({
      where: { email: lower, channel: null },
    })
    if (existing) return { created: false, id: existing.id }
    const added = await prisma.emailSuppression.create({
      data: {
        email: lower,
        channel: null,
        source: opts.source,
        reason: opts.reason ?? null,
        ipAddress: opts.ipAddress ?? null,
        userAgent: opts.userAgent ?? null,
      },
    })
    return { created: true, id: added?.id ?? null }
  }
  const row = await prisma.emailSuppression.upsert({
    where: { email_channel: workspaceKey({ email: lower, channel: opts.channel }) },
    update: {
      source: opts.source,
      reason: opts.reason ?? null,
      ipAddress: opts.ipAddress ?? null,
      userAgent: opts.userAgent ?? null,
    },
    create: {
      email: lower,
      channel: opts.channel,
      source: opts.source,
      reason: opts.reason ?? null,
      ipAddress: opts.ipAddress ?? null,
      userAgent: opts.userAgent ?? null,
    },
  })
  return { created: true, id: row?.id ?? null }
}

/**
 * Reviews Settings (2026-10-26): an address the BUYER put on the list — the unsubscribe link, a spam complaint, a privacy
 * request — stays there: only the buyer can undo that, and Nexus never takes it off by hand. Bounced and hand-added
 * addresses can be removed.
 */
export const BUYER_SUPPRESSION_SOURCES: ReadonlySet<string> = new Set(['UNSUBSCRIBE_LINK', 'COMPLAINT', 'GDPR_REQUEST'])

export function canRemoveSuppression(source: string | null | undefined): boolean {
  return !BUYER_SUPPRESSION_SOURCES.has((source ?? '').toUpperCase())
}

async function removeRows(where: Prisma.EmailSuppressionWhereInput): Promise<{ removed: number; kept: number }> {
  const rows = await prisma.emailSuppression.findMany({ where, select: { id: true, source: true } })
  const removable = rows.filter((r) => canRemoveSuppression(r.source)).map((r) => r.id)
  const res = removable.length ? await prisma.emailSuppression.deleteMany({ where: { id: { in: removable } } }) : { count: 0 }
  return { removed: res.count, kept: rows.length - removable.length }
}

export async function removeSuppression(opts: {
  email: string
  channel?: string | null
}): Promise<{ removed: number; kept: number }> {
  const lower = opts.email.trim().toLowerCase()
  if (!lower) return { removed: 0, kept: 0 }
  return removeRows({ email: lower, channel: opts.channel ?? null })
}

/** Removes the ticked rows a person may remove (bounced, added by hand); the buyer's own stay and are counted. */
export async function removeSuppressionsById(ids: readonly string[]): Promise<{ removed: number; kept: number }> {
  const clean = [...new Set(ids.filter((id) => typeof id === 'string' && id.trim()))].slice(0, 500)
  if (clean.length === 0) return { removed: 0, kept: 0 }
  return removeRows({ id: { in: clean } })
}

/**
 * The language of the review e-mail this buyer last got, chosen as its sender chose it (by the order's market): the page
 * after the unsubscribe link speaks it. Null when no such e-mail is known.
 */
export async function languageOfLastMail(email: string, channel: string | null): Promise<string | null> {
  const order = { customerEmail: { equals: email.trim(), mode: 'insensitive' as const } }
  const select = { order: { select: { marketplace: true, shippingAddress: true, shippingAddressOverride: true } } } as const
  if (channel === 'review-sentiment-check') {
    const sent = await prisma.reviewSentimentCheck.findFirst({ where: { order, sentimentEmailSentAt: { not: null } }, orderBy: { sentimentEmailSentAt: 'desc' }, select })
    return sent ? buyerLanguageOf(sent.order) : null
  }
  const sent = await prisma.reviewRequest.findFirst({ where: { order, sentAt: { not: null } }, orderBy: { sentAt: 'desc' }, select })
  return sent ? requestTextLanguageFor(sent.order.marketplace ?? shipToCountryOf(sent.order)) : null
}

/**
 * New links authenticate the email and business. Previously issued links
 * continue to opt out only from the original business.
 */
export function unsubscribeTokenFor(email: string): string {
  const secret = process.env.NEXUS_UNSUBSCRIBE_SECRET
  if (!secret && !publicLinkSalt()) return legacyUnsubscribeToken(email)
  if (!secret) throw new Error('Configure the unsubscribe signing secret before sending review email.')
  return scopePublicToken(createHmac('sha256', secret).update(`${publicLinkSalt()}${email.trim().toLowerCase()}`).digest('base64url'))
}

function legacyUnsubscribeToken(email: string): string {
  return Buffer.from(`${email.trim().toLowerCase()}|${process.env.NEXUS_UNSUBSCRIBE_SECRET ?? 'xavia-default-secret'}`).toString('base64url').slice(0, 32)
}
export function verifyUnsubscribeToken(email: string, token: string): boolean {
  const equals = (expected: string) => token.length === expected.length && timingSafeEqual(Buffer.from(token), Buffer.from(expected))
  if (!publicLinkSalt() && equals(legacyUnsubscribeToken(email))) return true
  try { return equals(unsubscribeTokenFor(email)) } catch { return false }
}

/**
 * Did we make this link with the key? The old kind is the start of `address|key` in plain base64: a long address fills it alone, so
 * anybody can write one. It still stops the mails (it stands in mails that were sent), but it proves nobody, so it gives no way back.
 */
export function unsubscribeTokenIsKeyed(email: string, token: string): boolean {
  return !!process.env.NEXUS_UNSUBSCRIBE_SECRET && token !== legacyUnsubscribeToken(email) && verifyUnsubscribeToken(email, token)
}

export function emailFromUnsubscribeToken(token: string, candidates: string[]): string | null {
  // Token isn't directly reversible — caller must give us candidate
  // emails (recent recipients) to match against. In practice the
  // unsubscribe route accepts both ?token=X and ?email=foo@bar.com and
  // re-verifies the email vs token before suppressing.
  for (const email of candidates) {
    if (verifyUnsubscribeToken(email, token)) return email
  }
  return null
}
