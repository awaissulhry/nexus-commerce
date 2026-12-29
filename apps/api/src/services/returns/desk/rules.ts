/**
 * Returns — the rules, read once for any number of returns: what the page Rules shows is what every step here does.
 *
 *   channel          `ReturnPolicy` of the channel (no market, no type). An empty field = the rule Nexus starts with (START).
 *   old exceptions   `ReturnPolicy` with a market or a product type: the rows of the old page Policies go on.
 *   exceptions       `ReturnException`: who, what, when. They win over both. Of two that fit, the later days, the higher fee and the
 *                    more careful answer count.
 *   grades, words, texts, addresses   `ReturnSettings`, one row per business.
 *
 * What the channel or the law decides is no rule of ours and cannot be set (page Rules, `LOCKS`).
 * The Owner's picks of 24 December 2026: in a refund the BUYER pays the way back, a swap is free, and the new size leaves when the
 * old one is POSTED. What starts something by itself (yes, label, money, note) starts OFF.
 */
import { canOf, GRADES, PLACES, type GradeId, type GradeRule, type PlaceId, type ReasonId, OUR_FAULT, type SwapLeaves } from '@nexus/shared/returns'
import type { ReturnException, ReturnPolicy } from '@prisma/client'
import prisma from '../../../db.js'
import { normalizeMarketplaceCode } from '../../../utils/marketplace-code.js'
import { ruleAwake } from '../label-lock.js'

/** The law: a buyer has at least 14 days (Directive 2011/83/EU art. 9). */
export const LAW_DAYS = 14
export interface ChannelRule { windowDays: number; refundDays: number; whoPaysBack: 'US' | 'BUYER'; autoYes: boolean; autoLabel: boolean; keepItMaxCents: number; payAfterCheck: 'ASK' | 'SELF'; feePercent: number; noteOnArrival: boolean; swapFree: boolean; swapLeaves: SwapLeaves; highValueCents: number | null }
export const START: ChannelRule = { windowDays: LAW_DAYS, refundDays: LAW_DAYS, whoPaysBack: 'BUYER', autoYes: false, autoLabel: false, keepItMaxCents: 0, payAfterCheck: 'ASK', feePercent: 0, noteOnArrival: false, swapFree: true, swapLeaves: 'POSTED', highValueCents: null }
/** Amazon's own days for clothing (research of 24 December 2026; other groups on Amazon.de have 14). */
const AMAZON_DAYS = 30

export const START_GRADES: Record<GradeId, { place: PlaceId; offPercent: number }> = {
  NEW: { place: 'SELLABLE', offPercent: 0 }, LIKE_NEW: { place: 'SELLABLE', offPercent: 0 }, GOOD: { place: 'SECOND_QUALITY', offPercent: 20 }, DAMAGED: { place: 'REFURBISH', offPercent: 50 }, UNUSABLE: { place: 'SCRAP', offPercent: 50 },
}

/** What a rule needs to know about a return. */
export interface RuleFacts { channel: string; marketplace: string | null; country: string | null; productTypes: readonly string[]; boughtAt: Date | null; company: boolean }
export interface AppliedRule extends ChannelRule { /** Back until this day, when an exception says so. */ backUntil: Date | null; askFirst: boolean; notTaken: boolean; exceptions: string[] }

/** Does this channel allow a fee at all? Where it does not, none is ever taken: not from the table, an exception, or a row of the old page. */
export const feeAllowed = (channel: string): boolean => canOf(channel).fee === true
export function channelRule(channel: string, row: Partial<ReturnPolicy> | null | undefined): ChannelRule {
  const start = channel === 'AMAZON' ? { ...START, windowDays: AMAZON_DAYS } : START
  if (!row) return start
  const one = <T,>(value: T | null | undefined, other: T): T => value ?? other
  return {
    windowDays: channel === 'AMAZON' ? AMAZON_DAYS : one(row.windowDays, start.windowDays), refundDays: one(row.refundDeadlineDays, start.refundDays),
    whoPaysBack: row.whoPaysBack === 'US' || row.whoPaysBack === 'BUYER' ? row.whoPaysBack : start.whoPaysBack,
    autoYes: one(row.autoYes, false), autoLabel: ruleAwake(row), keepItMaxCents: one(row.keepItMaxCents, 0), payAfterCheck: row.payAfterCheck === 'SELF' ? 'SELF' : 'ASK',
    feePercent: row.restockingFeePct == null || !feeAllowed(channel) ? 0 : Number(row.restockingFeePct), noteOnArrival: one(row.noteOnArrival, false), swapFree: one(row.swapFree, true),
    swapLeaves: row.swapLeaves === 'NOW' || row.swapLeaves === 'HERE' ? row.swapLeaves : 'POSTED', highValueCents: row.highValueThresholdCents ?? null,
  }
}

const country = (code: string | null | undefined) => (code === 'GB' ? 'UK' : code ?? null)
export function exceptionFits(e: Pick<ReturnException, 'isActive' | 'channels' | 'countries' | 'productTypes' | 'boughtFrom' | 'boughtTo' | 'companies'>, f: RuleFacts): boolean {
  const inList = (list: readonly string[], value: string | null) => !list.length || (!!value && list.includes(value))
  if (!e.isActive || !inList(e.channels, f.channel) || !inList(e.countries, country(f.country))) return false
  if (e.productTypes.length && !f.productTypes.some((t) => e.productTypes.includes(t))) return false
  if (e.companies && !f.company) return false
  if ((e.boughtFrom || e.boughtTo) && !f.boughtAt) return false
  // Both days count whole.
  return (!e.boughtFrom || f.boughtAt! >= e.boughtFrom) && (!e.boughtTo || f.boughtAt!.getTime() < e.boughtTo.getTime() + 86_400_000)
}

export interface RuleBook {
  for: (facts: RuleFacts) => AppliedRule
  base: (channel: string) => ChannelRule
  grade: (id: GradeId) => { place: PlaceId; offPercent: number }
  grades: GradeRule[]
  reasonWords: Record<string, string>
  texts: Record<string, Record<string, string>>
  addresses: unknown[]
  exceptions: ReturnException[]
  /** Rows of the old page Policies with a market or a type. */
  old: ReturnPolicy[]
  /** The row of a whole channel that a person switched off on the old page: the start rules count in its place. */
  off: ReturnPolicy[]
  /** A fee in the row of a channel that allows none, by channel: kept in the row, never taken. The page says so. */
  unusedFees: Record<string, number>
  /** Channels whose rule "Label by itself" was saved before labels opened: it sleeps until somebody saves it again (label-lock.ts). */
  sleeping: string[]
  version: number
}

const bag = (value: unknown): Record<string, never> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, never> : {})
export function gradeRules(stored: unknown): GradeRule[] {
  return GRADES.map(({ id }) => {
    const own = bag(bag(stored)[id]) as { place?: unknown; offPercent?: unknown }
    return { grade: id, place: PLACES.find((p) => p.id === own.place)?.id ?? START_GRADES[id].place, offPercent: typeof own.offPercent === 'number' ? own.offPercent : START_GRADES[id].offPercent }
  })
}

export async function ruleBook(): Promise<RuleBook> {
  const [policies, exceptions, settings] = await Promise.all([
    // The oldest first: when two rows say "all markets" for one channel, always the same one counts (repaired on Rules).
    prisma.returnPolicy.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }), prisma.returnException.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }), prisma.returnSettings.findFirst(),
  ])
  const isBase = (p: ReturnPolicy) => p.marketplace === null && p.productType === null
  const bases = new Map<string, ReturnPolicy>()
  for (const p of policies) if (isBase(p) && p.isActive && !bases.has(p.channel)) bases.set(p.channel, p)
  const old = policies.filter((p) => !isBase(p))
  const off = policies.filter((p) => isBase(p) && !bases.has(p.channel))
  const base = (channel: string) => channelRule(channel.toUpperCase(), bases.get(channel.toUpperCase()))
  const grades = gradeRules(settings?.grades)
  return {
    base, grades, exceptions, old, off, unusedFees: Object.fromEntries([...bases].flatMap(([channel, p]) => (Number(p.restockingFeePct) && !feeAllowed(channel) ? [[channel, Number(p.restockingFeePct)]] : []))), version: settings?.version ?? 0, sleeping: [...bases].filter(([, p]) => p.autoLabel && !ruleAwake(p)).map(([channel]) => channel),
    grade: (id) => { const rule = grades.find((g) => g.grade === id)!; return { place: rule.place, offPercent: rule.offPercent } },
    reasonWords: bag(settings?.reasonWords) as Record<string, string>, texts: bag(settings?.texts) as Record<string, Record<string, string>>, addresses: Array.isArray(settings?.addresses) ? settings.addresses : [],
    for(facts) {
      const channel = facts.channel.toUpperCase()
      const market = facts.marketplace ? normalizeMarketplaceCode(facts.marketplace, facts.marketplace) : null
      // The most exact old row: market and type, then market, then type.
      const exact = old.filter((p) => p.isActive && p.channel === channel && (p.marketplace === null || p.marketplace === market) && (p.productType === null || facts.productTypes.includes(p.productType)))
        .sort((a, b) => (b.marketplace ? 2 : 0) + (b.productType ? 1 : 0) - (a.marketplace ? 2 : 0) - (a.productType ? 1 : 0))[0]
      const rule: AppliedRule = { ...(exact ? channelRule(channel, exact) : base(channel)), backUntil: null, askFirst: false, notTaken: false, exceptions: exact ? [`${exact.marketplace ?? ''} ${exact.productType ?? ''}`.trim()] : [] }
      if (channel === 'AMAZON') return rule
      const fits = exceptions.filter((e) => exceptionFits(e, facts))
      const days = fits.flatMap((e) => e.windowDays ?? [])
      if (days.length) rule.windowDays = Math.max(...days)
      const untils = fits.flatMap((e) => e.backUntil?.getTime() ?? [])
      if (untils.length) rule.backUntil = new Date(Math.max(...untils))
      const fees = feeAllowed(channel) ? fits.flatMap((e) => e.feePercent ?? []) : []
      if (fees.length) rule.feePercent = Math.max(...fees)
      rule.askFirst = fits.some((e) => e.askFirst)
      rule.notTaken = fits.some((e) => e.notTaken)
      rule.exceptions.push(...fits.map((e) => e.name))
      return rule
    },
  }
}

const DAY = 86_400_000
/** Asked in time? Counted from the delivery to the day the buyer asked. null = no day of delivery is known. */
export function daysOfRequest(input: { deliveredAt: Date | null; askedAt: Date; rule: Pick<AppliedRule, 'windowDays' | 'backUntil'> }): { day: number; inTime: boolean; inLaw: boolean } | null {
  if (!input.deliveredAt) return null
  const day = Math.max(0, Math.floor((input.askedAt.getTime() - input.deliveredAt.getTime()) / DAY))
  return { day, inLaw: day <= LAW_DAYS, inTime: day <= input.rule.windowDays || (!!input.rule.backUntil && input.askedAt.getTime() < input.rule.backUntil.getTime() + DAY) }
}
/** The fee of a rule is allowed only after the 14 days of the law. A company has no such right, so its fee always counts. */
export const feeOf = (rule: Pick<AppliedRule, 'feePercent'>, days: ReturnType<typeof daysOfRequest>, company: boolean): number => (company || (days && !days.inLaw) ? rule.feePercent : 0)

/** Why Nexus does not say yes by itself, in words; null = it does. */
export function whyNotByItself(input: { rule: AppliedRule; days: ReturnType<typeof daysOfRequest>; reason: ReasonId; paidCents: number | null; canTell: true | string }): string | null {
  const { rule, days } = input
  if (input.canTell !== true) return input.canTell
  if (rule.notTaken) return 'An exception says: not taken back. Look at it yourself.'
  if (rule.askFirst) return 'An exception says: a person looks first.'
  if (!rule.autoYes) return '“Say yes by itself” is off for this channel.'
  if (OUR_FAULT.includes(input.reason)) return 'The goods were not right: look at it yourself.'
  if (!days) return 'Nexus does not know when the parcel arrived.'
  if (!days.inTime) return `Day ${days.day}: later than the ${rule.windowDays} days.`
  if (rule.highValueCents !== null && (input.paidCents ?? Infinity) >= rule.highValueCents) return 'It is worth a lot: look at it yourself.'
  return null
}
