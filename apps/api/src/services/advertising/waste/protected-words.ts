/**
 * The protected words of the page Negative targeting (window "Protected words"), read in one answer: every word that no
 * rule, no Brain and no Claude may block or pause, with who set it and where it holds; the old rows that no engine ever
 * read ("always block"); and what was added and removed, newest first. Read only: a word is set and removed through
 * /advertising/keyword-protections (ads-guardrail.service.ts), whose audit rows are the history here.
 */
import prisma from '../../../db.js'
import { protectionMatchType } from '../ads-negation-policy.js'
import { actorNames } from './hold.js'
import { ownerOfActor, type OwnerNames } from './owner.js'
import { campaignHref, type Owner, type Ref } from './pure.js'
import { marketCode } from './read.js'

export interface ProtectedWord {
  id: string
  term: string
  match: 'EXACT' | 'PREFIX' | 'CONTAINS'
  /** null: every market. */
  market: string | null
  /** null: every campaign. */
  campaign: Ref | null
  reason: string | null
  by: Owner
  at: string
}
export interface ProtectedChange extends Omit<ProtectedWord, 'id'> {
  id: string
  what: 'added' | 'removed'
  /** The word it was about: still protected now (`wordId`), so "Take back" can remove it, or gone. */
  wordId: string | null
}
export interface ProtectedWords { words: ProtectedWord[]; old: Array<{ id: string; term: string; by: Owner; at: string }>; history: ProtectedChange[] }

const MAX_WORDS = 1000, MAX_HISTORY = 100
const ADDED = 'add_keyword_protection', REMOVED = 'remove_keyword_protection'
type Stored = { term: string; matchType: string | null; isPrefix: boolean; marketplace: string | null; campaignId: string | null; reason: string | null }
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
/** An audit row's payload as the stored word; null when it is not one (an older or a foreign shape). Pure. */
export function storedOf(payload: unknown): (Stored & { mode: string }) | null {
  const p = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : null, term = text(p?.term)
  return p && term ? { mode: text(p.mode) ?? 'WHITELIST', term, matchType: text(p.matchType), isPrefix: p.isPrefix === true, marketplace: text(p.marketplace), campaignId: text(p.campaignId), reason: text(p.reason) } : null
}

export async function readProtectedWords(): Promise<ProtectedWords> {
  const [rows, log] = await Promise.all([
    prisma.adKeywordProtection.findMany({ orderBy: [{ term: 'asc' }, { createdAt: 'asc' }], take: MAX_WORDS }),
    prisma.advertisingActionLog.findMany({
      where: { entityType: 'KEYWORD_PROTECTION', actionType: { in: [ADDED, REMOVED] } }, orderBy: { createdAt: 'desc' }, take: MAX_HISTORY,
      select: { id: true, createdAt: true, userId: true, actionType: true, entityId: true, payloadBefore: true, payloadAfter: true },
    }),
  ])
  const changes = log.flatMap((l) => { const p = storedOf(l.actionType === ADDED ? l.payloadAfter : l.payloadBefore); return p && p.mode === 'WHITELIST' ? [{ l, p }] : [] })
  const actors = [...rows.map((r) => r.createdBy), ...changes.map((c) => c.l.userId)], campaignIds = [...new Set([...rows.map((r) => r.campaignId), ...changes.map((c) => c.p.campaignId)].filter((x): x is string => !!x))]
  const [named, campaigns] = await Promise.all([
    actorNames(actors),
    campaignIds.length ? prisma.campaign.findMany({ where: { id: { in: campaignIds } }, select: { id: true, name: true } }) : Promise.resolve([] as Array<{ id: string; name: string }>),
  ])
  const names: OwnerNames = { rules: new Map([...named].flatMap(([k, v]) => (k.startsWith('automation:') ? [[k.slice(11), v] as const] : []))), people: named, claudeChangeSets: new Set() }
  const campaignOf = new Map(campaigns.map((c) => [c.id, c.name])), place = (s: Pick<Stored, 'marketplace' | 'campaignId'>) => ({
    market: marketCode(s.marketplace), campaign: s.campaignId ? { id: s.campaignId, name: campaignOf.get(s.campaignId) ?? 'A campaign that is gone', ...(campaignOf.has(s.campaignId) ? { href: campaignHref(s.campaignId) } : {}) } : null,
  })
  const words = rows.filter((r) => r.mode === 'WHITELIST'), now = new Set(words.map((r) => r.id))
  return {
    words: words.map((r) => ({ id: r.id, term: r.term, match: protectionMatchType(r), ...place(r), reason: r.reason, by: ownerOfActor(r.createdBy, names), at: r.createdAt.toISOString() })),
    old: rows.filter((r) => r.mode !== 'WHITELIST').map((r) => ({ id: r.id, term: r.term, by: ownerOfActor(r.createdBy, names), at: r.createdAt.toISOString() })),
    history: changes.map(({ l, p }) => ({
      id: l.id, what: l.actionType === ADDED ? 'added' as const : 'removed' as const, term: p.term, match: protectionMatchType(p), ...place(p), reason: p.reason,
      by: ownerOfActor(l.userId, names), at: l.createdAt.toISOString(), wordId: now.has(l.entityId) ? l.entityId : null,
    })),
  }
}
