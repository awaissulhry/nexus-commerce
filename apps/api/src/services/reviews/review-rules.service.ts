/**
 * Reviews › Requests › Rules and Timing: how a rule, the days by product type and the send hours are SAVED. The pages' doors
 * (routes/orders-reviews.routes.ts, routes/review-send-windows.routes.ts) and Claude's `set-review-requests` save through these, so a
 * number is cut and a text is checked the same way whoever asks. On / off / delete of many is `bulkReviewRules` (review-queue.service.ts).
 *
 * A rule does not decide WHETHER buyers are asked: an order that no rule covers is asked by the days of its product type. Only the pause
 * stops asking (review-mailer-state.service.ts).
 */
import type { Prisma } from '@prisma/client'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { readRuleEmailText, ruleEmailTextRefusal } from '@nexus/shared/review-request-text'
import { EBAY_RULE_WORDS, NOT_ASKED_RULE_WORDS } from './review-queue-words.js'
import { emailTextForSave } from './review-rule-text.js'
import { ruleAsksAnybody } from './review-scheduler.service.js'

/** A save that cannot be done, in words (the routes answer the status). */
export class RuleSaveError extends Error {
  constructor(message: string, readonly statusCode: 400 | 404 | 409 = 400) { super(message) }
}

type Body = Record<string, any>
const isTaken = (err: unknown) => (err as { code?: string })?.code === 'P2002'

/** RRT.4 — the timing fields of a rule, checked. `anchor` is advisory: the resolver counts from the delivery on Amazon. */
export function timingFieldsFromBody(body: Body): Body {
  const out: Body = {}
  if (Array.isArray(body.productTypes)) out.productTypes = body.productTypes.map((p: unknown) => String(p).trim()).filter(Boolean)
  if (body.sendDelayDays !== undefined) out.sendDelayDays = body.sendDelayDays == null ? null : Math.max(1, Math.min(60, Math.floor(Number(body.sendDelayDays))))
  if (body.anchor !== undefined) out.anchor = ['DELIVERY', 'SHIP', 'PURCHASE'].includes(body.anchor) ? body.anchor : 'DELIVERY'
  if (body.sendHourLocal !== undefined) out.sendHourLocal = body.sendHourLocal == null ? null : Math.max(0, Math.min(23, Math.floor(Number(body.sendHourLocal))))
  if (body.skipWeekends !== undefined) out.skipWeekends = body.skipWeekends === true
  if (body.shiftToBestDay !== undefined) out.shiftToBestDay = body.shiftToBestDay === true
  return out
}

/** The fields of a rule that say whether it can work at all. */
export interface RuleFacts { scope: string; marketplace: string | null; minDaysSinceDelivery: number; maxDaysSinceDelivery: number; sendDelayDays: number | null; emailText: unknown }
/** Why this rule would ask nobody or never go, in words, or null. The rule editor holds its Save by the same. */
export function ruleHeldWords(rule: RuleFacts): string | null {
  if (rule.scope === 'EBAY') return EBAY_RULE_WORDS
  if (!ruleAsksAnybody(rule)) return NOT_ASKED_RULE_WORDS
  if (rule.scope === 'AMAZON_PER_MARKETPLACE' && !rule.marketplace) return 'An Amazon rule for one market needs its market.'
  if (rule.minDaysSinceDelivery > rule.maxDaysSinceDelivery) return `The window’s first day (${rule.minDaysSinceDelivery}) is after its last day (${rule.maxDaysSinceDelivery}).`
  if (rule.scope !== 'SHOPIFY') {
    const first = rule.sendDelayDays
    return first != null && (first < rule.minDaysSinceDelivery || first > rule.maxDaysSinceDelivery)
      ? `The first try (day ${first}) is outside the window (day ${rule.minDaysSinceDelivery}–${rule.maxDaysSinceDelivery}): it would never go.` : null
  }
  return ruleEmailTextRefusal(readRuleEmailText(rule.emailText))
}

/** A new rule. The unique name in its channel and market, and the e-mail text, are refused in words. */
export async function createReviewRule(body: Body | undefined, createdBy: string | null) {
  if (!body?.name?.trim() || !body?.scope) throw new RuleSaveError('name + scope required')
  if (body.scope === 'AMAZON_PER_MARKETPLACE' && !body.marketplace) throw new RuleSaveError('marketplace required for AMAZON_PER_MARKETPLACE scope')
  // N3 — the rule's own e-mail text, checked (refused in words, nothing saved).
  const emailText = emailTextForSave(body.emailText)
  try {
    return await prisma.reviewRule.create({
      data: {
        name: body.name.trim(),
        scope: body.scope,
        marketplace: body.marketplace ?? null,
        isActive: body.isActive ?? true,
        minDaysSinceDelivery: Math.max(4, Math.floor(body.minDaysSinceDelivery ?? 7)),
        maxDaysSinceDelivery: Math.min(30, Math.floor(body.maxDaysSinceDelivery ?? 25)),
        exclusions: Array.isArray(body.exclusions) ? body.exclusions : [],
        minOrderTotalCents: body.minOrderTotalCents ?? null,
        notes: body.notes ?? null,
        useSentimentDiversion: body.useSentimentDiversion === true,
        fallbackOnNoResponse: body.fallbackOnNoResponse !== false,
        ...timingFieldsFromBody(body),
        ...(emailText !== undefined ? { emailText } : {}),
        createdBy,
      },
    })
  } catch (err) {
    if (isTaken(err)) throw new RuleSaveError('A rule with this name and scope already exists', 409)
    throw err
  }
}

/** A change of one rule: only the fields that are sent. */
export async function changeReviewRule(id: string, body: Body) {
  const data: Prisma.ReviewRuleUncheckedUpdateInput = {}
  if (body.name != null) data.name = body.name
  // RV.9.1 follow-up — scope was missing from the allowlist, so flipping AMAZON_PER_MARKETPLACE → AMAZON_GLOBAL silently
  // no-op'd and left the rule broken (scope unchanged, marketplace cleared). Another scope never carries a market.
  if (body.scope != null) {
    data.scope = body.scope
    if (body.scope !== 'AMAZON_PER_MARKETPLACE') data.marketplace = null
  }
  if (body.isActive != null) data.isActive = body.isActive
  if (body.minDaysSinceDelivery != null) data.minDaysSinceDelivery = Math.max(4, Math.floor(body.minDaysSinceDelivery))
  if (body.maxDaysSinceDelivery != null) data.maxDaysSinceDelivery = Math.min(30, Math.floor(body.maxDaysSinceDelivery))
  if (Array.isArray(body.exclusions)) data.exclusions = body.exclusions
  if (body.minOrderTotalCents !== undefined) data.minOrderTotalCents = body.minOrderTotalCents
  if (body.notes !== undefined) data.notes = body.notes
  // Only a rule of one market takes a market (the scope above cleared it for the others; this is the case where only the market is sent).
  if (body.marketplace !== undefined && data.marketplace === undefined) {
    data.marketplace = body.scope === 'AMAZON_PER_MARKETPLACE' || body.scope == null ? body.marketplace : null
  }
  if (body.useSentimentDiversion !== undefined) data.useSentimentDiversion = body.useSentimentDiversion === true
  if (body.fallbackOnNoResponse !== undefined) data.fallbackOnNoResponse = body.fallbackOnNoResponse === true
  Object.assign(data, timingFieldsFromBody(body))
  // N3 — the rule's own e-mail text per language: checked by the editor's own check; a refusal is a 400 in words.
  const emailText = emailTextForSave(body.emailText)
  if (emailText !== undefined) data.emailText = emailText
  try {
    return await prisma.reviewRule.update({ where: { id }, data })
  } catch (err) {
    if (isTaken(err)) throw new RuleSaveError('Another rule with this name and scope already exists', 409)
    throw err
  }
}

// ── The days by product type (ReviewTimingDefault) ──────────────────────────────────────────────────────────────

export interface TypeDays { pattern: string; label: string; delayDays: number; sortOrder: number; isActive: boolean }
const DAYS_ORDER = { orderBy: { sortOrder: 'asc' } } as const
export const readTypeDays = () => prisma.reviewTimingDefault.findMany(DAYS_ORDER)

/**
 * The whole list, as the page saves it: what is not in it goes. An empty list is allowed (the resolver then takes its built-in days);
 * days 1–60; one row per word, in small letters.
 */
export async function saveTypeDays(items: ReadonlyArray<Partial<TypeDays>> | undefined) {
  const clean = (Array.isArray(items) ? items : []).map((it) => ({
    pattern: String(it.pattern ?? '').trim().toLowerCase(),
    label: String(it.label ?? '').trim(),
    delayDays: Math.max(1, Math.min(60, Math.floor(Number(it.delayDays) || 1))),
    sortOrder: Math.floor(Number(it.sortOrder) || 0),
    isActive: it.isActive !== false,
  })).filter((it) => it.pattern && it.label)
  const final = [...new Map(clean.map((it) => [it.pattern, it])).values()]
  const patterns = final.map((f) => f.pattern)
  await prisma.$transaction([
    patterns.length ? prisma.reviewTimingDefault.deleteMany({ where: { pattern: { notIn: patterns } } }) : prisma.reviewTimingDefault.deleteMany({}),
    ...final.map((f) => prisma.reviewTimingDefault.upsert({
      where: { workspace_pattern: workspaceKey({ pattern: f.pattern }) },
      create: f,
      update: { label: f.label, delayDays: f.delayDays, sortOrder: f.sortOrder, isActive: f.isActive },
    })),
  ])
  return readTypeDays()
}

// ── The send hours by weekday (ReviewSendWindow) ────────────────────────────────────────────────────────────────

export interface DayHour { dayOfWeek: number; hourLocal: number; dayRank?: number; isActive?: boolean }
/** '*' = every market without hours of its own. */
export const EVERY_MARKET = '*'
export const marketKey = (v: unknown): string => {
  const s = (v ?? EVERY_MARKET).toString().trim()
  return s === EVERY_MARKET ? EVERY_MARKET : s.toUpperCase()
}
const whole = (v: unknown, lo: number, hi: number, other: number): number => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : other
}
export const readSendHours = (marketplace?: string) => prisma.reviewSendWindow.findMany({
  where: marketplace ? { marketplace: marketKey(marketplace) } : {},
  orderBy: [{ marketplace: 'asc' }, { dayOfWeek: 'asc' }],
})

/** One market's days. An empty list for a market takes its own hours away: it follows the hours for every market again. */
export async function saveSendHours(market: unknown, windows: ReadonlyArray<DayHour>) {
  const marketplace = marketKey(market)
  if (windows.length === 0 && marketplace !== EVERY_MARKET) {
    await prisma.reviewSendWindow.deleteMany({ where: { marketplace } })
    return { marketplace, deleted: true as const }
  }
  for (const w of windows) {
    const dayOfWeek = whole(w.dayOfWeek, 0, 6, -1)
    if (dayOfWeek < 0) continue
    const data = { hourLocal: whole(w.hourLocal, 0, 23, 11), dayRank: whole(w.dayRank ?? 0, 0, 99, 0), isActive: w.isActive !== false }
    await prisma.reviewSendWindow.upsert({
      where: { marketplace_dayOfWeek: workspaceKey({ marketplace, dayOfWeek }) },
      update: data,
      create: { marketplace, dayOfWeek, ...data },
    })
  }
  return { marketplace, windows: await readSendHours(marketplace) }
}
