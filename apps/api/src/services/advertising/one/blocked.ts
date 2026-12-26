/**
 * GET /advertising/one/blocked — every word and product a campaign, an ad group or none of them shows for: where it holds,
 * who blocked it, did the shop take it, and what it cost in the 90 days before.
 */
import type { AdsOneBlocked, AdsOneBlockedAnswer } from '@nexus/shared/ads-one'
import prisma from '../../../db.js'
import { negativeOriginsOf, type NegativeOrigin } from '../ads-negative-kw.service.js'
import { read } from '../manager/run.js'
import { campaignAt, groupAt, type OneAt } from './where.js'

const MOST = 2000
const BY: Record<NegativeOrigin, AdsOneBlocked['by']> = { HARVEST: 'rule', RULE: 'rule', PLAYBOOK: 'engine', BRAIN: 'brain', BRAIN_FUNNEL: 'brain', CLAUDE: 'claude', PERSON: 'person' }
const matchOf = (type: string, kind: string) => (kind !== 'KEYWORD' ? 'product' : /PHRASE/.test(type) ? 'phrase' : 'exact')
const NEVER = 'The shop never took it, so it blocks nothing.'

/** What buyers did with it before: an exact word is the search itself, a phrase stands inside the search, a product is its number. */
async function before(at: OneAt, rows: Array<{ id: string; word: string; match: string; group: string | null; since: Date }>): Promise<Map<string, { clicks: number; spendCents: number }>> {
  if (at.channel !== 'AMAZON' || !at.shopId || !rows.length) return new Map()
  const found = await read<{ id: string; clicks: number; cost: number }>(`
    SELECT b.id, SUM(p.clicks)::float8 AS clicks, SUM(p."costMicros")::float8 / 10000 AS cost
      FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::date[]) AS b(id, word, match, gext, since)
      JOIN "AmazonAdsSearchTerm" p ON p."campaignId" = $1 AND p.date < b.since AND p.date >= b.since - 90 AND (b.gext IS NULL OR p."adGroupId" = b.gext)
       AND CASE WHEN b.match = 'phrase' THEN POSITION(' ' || b.word || ' ' IN ' ' || LOWER(p.query) || ' ') > 0 ELSE LOWER(p.query) = b.word END
     GROUP BY 1`, [at.shopId, rows.map((r) => r.id), rows.map((r) => r.word.trim().toLowerCase()), rows.map((r) => r.match), rows.map((r) => r.group), rows.map((r) => r.since)])
  return new Map(found.map((r) => [r.id, { clicks: r.clicks, spendCents: Math.round(r.cost) }]))
}

export async function blockedOf(q: { campaign?: string; group?: string }): Promise<AdsOneBlockedAnswer | null> {
  const at = q.group ? await groupAt(q.group) : q.campaign ? await campaignAt(q.campaign) : null
  if (!at) return null
  if (at.channel === 'EBAY') {
    const where = { campaignId: at.campaignId, ...(at.groupId ? { adGroupId: at.groupId } : {}) }
    const [rows, groups, campaign, total] = await Promise.all([
      prisma.ebayNegativeKeyword.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: MOST }), prisma.ebayAdGroup.findMany({ where: { campaignId: at.campaignId }, select: { id: true, name: true } }),
      prisma.ebayCampaign.findUnique({ where: { id: at.campaignId }, select: { name: true, budgetCurrency: true } }), prisma.ebayNegativeKeyword.count({ where }),
    ])
    const names = new Map(groups.map((g) => [g.id, g.name]))
    return { total, currency: campaign?.budgetCurrency ?? null, lines: rows.map((r): AdsOneBlocked => ({
      id: r.id, channel: 'EBAY', word: r.text, match: r.matchType.toLowerCase(), where: r.adGroupId ? { kind: 'group', id: r.adGroupId, name: names.get(r.adGroupId) ?? 'Ad group' } : { kind: 'campaign', id: at.campaignId, name: campaign?.name ?? '' },
      status: /ARCHIV|DELET/.test(r.status) ? 'archived' : /PAUS/.test(r.status) ? 'paused' : 'on', by: null, since: r.createdAt.toISOString(), shop: 'arrived', why: null, before: null,
    })) }
  }
  const where = { isNegative: true, adGroup: { campaignId: at.campaignId, ...(at.groupId ? { id: at.groupId } : {}) }, ...(at.groupId ? { NOT: { negativeLevel: 'CAMPAIGN' } } : {}) }
  const [rows, total] = await Promise.all([
    prisma.adTarget.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: MOST, select: { id: true, kind: true, expressionType: true, expressionValue: true, status: true, negativeLevel: true, externalTargetId: true, lastSyncError: true, createdAt: true, adGroup: { select: { id: true, name: true, externalAdGroupId: true, campaign: { select: { id: true, name: true, dailyBudgetCurrency: true } } } } } }),
    prisma.adTarget.count({ where }),
  ])
  const whole = (r: (typeof rows)[number]) => r.negativeLevel === 'CAMPAIGN'
  const [origins, cost] = await Promise.all([
    negativeOriginsOf(rows.map((r) => r.id)),
    before(at, rows.map((r) => ({ id: r.id, word: r.expressionValue, match: matchOf(r.expressionType, r.kind), group: whole(r) ? null : r.adGroup.externalAdGroupId, since: r.createdAt }))),
  ])
  return { total, currency: rows[0]?.adGroup.campaign.dailyBudgetCurrency ?? null, lines: rows.map((r): AdsOneBlocked => {
    const by = origins.get(r.id)
    return {
      id: r.id, channel: 'AMAZON', word: r.expressionValue, match: matchOf(r.expressionType, r.kind), where: whole(r) ? { kind: 'campaign', id: r.adGroup.campaign.id, name: r.adGroup.campaign.name } : { kind: 'group', id: r.adGroup.id, name: r.adGroup.name },
      status: r.status === 'ARCHIVED' ? 'archived' : r.status === 'PAUSED' ? 'paused' : 'on', by: by ? BY[by] : null, since: r.createdAt.toISOString(), shop: r.externalTargetId ? 'arrived' : 'refused', why: r.externalTargetId ? null : r.lastSyncError ?? NEVER,
      before: cost.get(r.id) ?? (at.shopId ? { clicks: 0, spendCents: 0 } : null),
    }
  }) }
}
