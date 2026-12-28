/**
 * "Take back" to an old value that is past a limit of the person's own today (a highest bid that was set since, a cap on one change). It always goes,
 * but not without a word: the page asks once, before anything of the press is written, and the same undo with the yes puts back exactly what stood there.
 *
 * The question is the one of every edit of a person (ads-mutation.service.ts boundsRefused, then the write gate as gateRefusedNow asks it). It only reads.
 */
import prisma from '../../db.js'
import { isPersonEdit, type AdsActor } from './ads-mutation.service.js'
import { checkAdsWriteGate, entityBoundsDenial, type OwnLimit, type OwnLimitKind } from './ads-write-gate.js'

/** One old value that would go back. */
export interface OldValue { entityType: string; entityId: string; field: 'bid' | 'defaultBid' | 'dailyBudget'; cents: number }
/** Every limit once, how many places it is about, and their money when it is the same one for all. */
export interface AsksFirst { limits: OwnLimit[]; changes: number; currency: string | null }

type Payload = Record<string, unknown>
/** The bid or the budget that the undo of a change puts back; null: it is about something else (a place, a state, a name). Pure. */
export function oldValueOf(log: { entityType: string; entityId: string; actionType: string; payloadBefore: unknown; payloadAfter: unknown }): OldValue | null {
  const before = (log.payloadBefore ?? {}) as Payload, after = (log.payloadAfter ?? {}) as Payload
  const at = (key: string, field: OldValue['field'], times = 1): OldValue | null => { const n = before[key] == null ? NaN : Number(before[key]); return Number.isFinite(n) && before[key] !== after[key] ? { entityType: log.entityType, entityId: log.entityId, field, cents: Math.round(n * times) } : null }
  if (log.actionType === 'update_placement_bidding') return null
  return log.entityType === 'AD_TARGET' ? at('bidCents', 'bid') : log.entityType === 'AD_GROUP' ? at('defaultBidCents', 'defaultBid') : log.entityType === 'CAMPAIGN' ? at('dailyBudget', 'dailyBudget', 100) : null
}

const CAMPAIGN = { id: true, marketplace: true, portfolioId: true, minBidCents: true, maxBidCents: true, minBudgetCents: true, maxBudgetCents: true, dailyBudget: true, dailyBudgetCurrency: true } as const
type Campaign = { id: string; marketplace: string | null; portfolioId: string | null; minBidCents: number | null; maxBidCents: number | null; minBudgetCents: number | null; maxBudgetCents: number | null; dailyBudget: unknown; dailyBudgetCurrency: string | null }

async function limitsOf(v: OldValue, at: { campaign: Campaign; adGroupId: string | null }, actor: AdsActor): Promise<OwnLimit[]> {
  const { campaign, adGroupId } = at
  const gate = await checkAdsWriteGate({
    marketplace: campaign.marketplace, campaignId: campaign.id, adGroupId, field: v.field, fields: [v.field], payloadValueCents: v.cents, intendedValueCents: v.cents,
    previousValueCents: v.field === 'dailyBudget' ? Math.round(Number(campaign.dailyBudget) * 100) : null, isSuppression: false, queueId: null, actor, manual: true,
  })
  // Another refusal (no account, not a kind of ads that Nexus writes) is said by the write itself.
  if (gate.allowed === false && gate.deniedAt === 'needs_confirmation' && gate.ownLimits?.length) return gate.ownLimits
  // The bounds hold also where the gate has nothing to say, before a business is live.
  const bound = await entityBoundsDenial({ campaignId: campaign.id, campaign, field: v.field, intendedValueCents: v.cents, adGroupId })
  return bound ? [{ limit: bound.deniedAt as OwnLimitKind, reason: bound.reason }] : []
}

/** What these old values go past; null: nothing, or nobody is there to ask (an engine, a rule). */
export async function asksFirst(values: readonly OldValue[], actor: AdsActor): Promise<AsksFirst | null> {
  if (!values.length || !isPersonEdit(true, actor)) return null
  const of = (type: string) => values.filter((v) => v.entityType === type).map((v) => v.entityId)
  const [targets, groups, campaigns] = await Promise.all([
    of('AD_TARGET').length ? prisma.adTarget.findMany({ where: { id: { in: of('AD_TARGET') } }, select: { id: true, adGroupId: true, adGroup: { select: { campaign: { select: CAMPAIGN } } } } }) : [],
    of('AD_GROUP').length ? prisma.adGroup.findMany({ where: { id: { in: of('AD_GROUP') } }, select: { id: true, campaign: { select: CAMPAIGN } } }) : [],
    of('CAMPAIGN').length ? prisma.campaign.findMany({ where: { id: { in: of('CAMPAIGN') } }, select: CAMPAIGN }) : [],
  ])
  const at = new Map<string, { campaign: Campaign; adGroupId: string | null }>([
    ...targets.map((t) => [`AD_TARGET:${t.id}`, { campaign: t.adGroup.campaign, adGroupId: t.adGroupId }] as const), ...groups.map((g) => [`AD_GROUP:${g.id}`, { campaign: g.campaign, adGroupId: g.id }] as const), ...campaigns.map((c) => [`CAMPAIGN:${c.id}`, { campaign: c, adGroupId: null }] as const),
  ])
  const limits = new Map<string, OwnLimit>(), places = new Set<string>(), money = new Set<string | null>()
  // A few at a time: a file can put thousands of values back.
  for (let i = 0; i < values.length; i += 8) {
    await Promise.all(values.slice(i, i + 8).map(async (v) => {
      const key = `${v.entityType}:${v.entityId}`, x = at.get(key), past = x ? await limitsOf(v, x, actor) : []
      if (!past.length) return
      places.add(key); money.add(x!.campaign.dailyBudgetCurrency); for (const l of past) limits.set(l.reason, l)
    }))
  }
  return places.size ? { limits: [...limits.values()], changes: places.size, currency: money.size === 1 ? [...money][0]! : null } : null
}
