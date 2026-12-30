/**
 * Buying — does this order need a second yes before it goes out?
 *
 * Settings › Company holds the rule: always, or above a limit. The limit is in euro, so an order in another currency is
 * turned into euro first, with the rate of `po-spend.ts`. No stored rate: nobody can say that it is below the limit, so
 * it needs a yes. (Until 2026-12-24 the cents were compared as they stood: $9,000 passed a limit of €9,000 as if it
 * were €9,000, and 60,000 yen needed a yes above €500.) The same with a price that is not known: `totalCents` is null then, never 0.
 */
import type { PrismaClient } from '@prisma/client'
import prisma from '../../db.js'
import { likeEscaped } from '../../lib/like-pattern.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { storedFxRate } from '../fx-rate.service.js'

export type YesReason = 'ALWAYS' | 'LIMIT' | 'NO_RATE' | 'NO_PRICE'
export interface YesCheck {
  needsYes: boolean
  reason: YesReason | null
  /** In euro cents; null: no limit is set. */
  limitCents: number | null
  /** The order in euro cents; null: no rate is stored for its currency. */
  euroCents: number | null
}
export interface YesRule { always: boolean; limitCents: number | null }

/** Pure. `totalCents` null: a price is not known. `rate`: how many units of the currency one euro buys; null = none is stored. */
export function yesCheck(rule: YesRule, totalCents: number | null, rate: number | null): YesCheck {
  const euroCents = totalCents != null && rate && rate > 0 ? Math.round(totalCents / rate) : null
  const reason: YesReason | null = rule.always ? 'ALWAYS'
    : rule.limitCents == null ? null
      : totalCents == null ? 'NO_PRICE'
      : euroCents == null ? 'NO_RATE'
        : euroCents > rule.limitCents ? 'LIMIT' : null
  return { needsYes: reason !== null, reason, limitCents: rule.limitCents, euroCents }
}

type Db = Pick<PrismaClient, 'brandSettings' | 'fxRate'>

/** An amount in euro cents, or null when no rate is stored for its currency: never 1:1. */
export async function euroCentsOf(db: Pick<PrismaClient, 'fxRate'>, cents: number, currencyCode: string | null): Promise<number | null> {
  const rate = await storedFxRate(db as PrismaClient, 'EUR', (currencyCode || 'EUR').toUpperCase())
  return rate && rate > 0 ? Math.round(cents / rate) : null
}

export async function readYesRule(db: Db): Promise<YesRule> {
  const settings = await db.brandSettings.findFirst({ select: { requireApprovalForPo: true, poApprovalThresholdCents: true } })
  return { always: settings?.requireApprovalForPo ?? false, limitCents: settings?.poApprovalThresholdCents ?? null }
}

/** Who says yes (Settings › Company): the address, and how we call them. Their name only when they work in this business. */
export async function readApprover(): Promise<{ email: string; name: string } | null> {
  const email = (await prisma.brandSettings.findFirst({ select: { poApprovalApproverEmail: true } }))?.poApprovalApproverEmail?.trim()
  if (!email) return null
  const person = await prisma.userProfile.findFirst({ where: { email: { equals: likeEscaped(email), mode: 'insensitive' }, workspaceMemberships: { some: { workspaceId: workspaceIdForQuery() } } }, select: { displayName: true } })
  return { email, name: person?.displayName?.trim() || email }
}

export async function readYesCheck(db: Db, order: { totalCents: number | null; currencyCode: string | null }, rule?: YesRule): Promise<YesCheck> {
  const code = (order.currencyCode || 'EUR').toUpperCase()
  const [known, rate] = await Promise.all([rule ?? readYesRule(db), storedFxRate(db as PrismaClient, 'EUR', code)])
  return yesCheck(known, order.totalCents, rate)
}
