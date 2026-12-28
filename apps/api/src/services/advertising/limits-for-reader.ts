/**
 * The answer of a change for a person who may not see ad spend. A change that goes past a limit is asked about ("bid 142¢ exceeds the 70¢ ceiling"), and
 * the sentence is made of the very amounts that this person does not get anywhere else. They still have to know what they say yes to: which limit it is.
 */
import type { FastifyReply, FastifyRequest } from 'fastify'
import { seesRight } from '../../lib/auth/sees-money.js'
import { FIELDS } from '@nexus/shared/permissions'
import { OWN_LIMIT_LABEL, type OwnLimitKind } from './ads-write-gate.js'
import { withoutAmounts } from './one/history.js'

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype
const labelOf = (limit: unknown): string => OWN_LIMIT_LABEL[limit as OwnLimitKind] ?? 'a limit of yours'
type Line = { limit?: unknown; reason?: unknown }
/** The limits of an answer: `{ limits }`, or a list of these, one for each keyword of a press. */
const limitsIn = (asks: unknown): Line[] => (Array.isArray(asks) ? asks.flatMap(limitsIn) : isPlain(asks) && Array.isArray(asks.limits) ? (asks.limits as Line[]) : [])
const SENTENCES = new Set(['error', 'reason', 'message', 'words', 'summary'])
/** Limits that are no money: which product the ads strategy protects. Who may add a block has to know it, whatever they may see. */
const NO_MONEY: ReadonlySet<unknown> = new Set<OwnLimitKind>(['product_protected'])
/** Amazon's own lowest budget is the same for everybody, and says nothing about ours. */
const AMAZONS_FLOOR = /^\w+ must be ≥ 100 cents \(Amazon's own floor is €1\) or null$/

/** Pure. `limit` names what it goes past; each sentence beside it says the same, and every other refusal loses its amounts. What is no money is said whole. */
export function limitsWithoutAmounts(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(limitsWithoutAmounts)
  if (!isPlain(v)) return v
  const lines = limitsIn(v.needsConfirmation), open = !Array.isArray(v.needsConfirmation) && lines.length > 0 && lines.every((l) => NO_MONEY.has(l.limit)), past = [...new Set(lines.map((l) => labelOf(l.limit)))]
  return Object.fromEntries(Object.entries(v).map(([key, x]) => {
    if (key === 'limits' && Array.isArray(x) && x.every((l) => isPlain(l) && 'limit' in l && 'reason' in l)) return [key, [...new Map((x as Line[]).map((l) => (NO_MONEY.has(l.limit) ? [l.reason, l] as const : [l.limit, { limit: l.limit, reason: `It is past ${labelOf(l.limit)}` }] as const))).values()]]
    // The normal bid that a "Take back" put back (rollback.service.ts normalBack).
    if (key === 'normalBidCents') return [key, null]
    // The lines of a press of budgets name their limits as plain sentences.
    if (key === 'asks' && Array.isArray(x) && x.length && x.every((a) => typeof a === 'string')) return [key, ['It is past a limit of yours']]
    if (typeof x === 'string' && SENTENCES.has(key)) return [key, open || AMAZONS_FLOOR.test(x) ? x : past.length && !Array.isArray(v.needsConfirmation) ? `This goes past ${past.join(' and ')}. It is your own limit, so you can send it anyway.` : withoutAmounts(x)]
    return [key, limitsWithoutAmounts(x)]
  }))
}
/** For the plugins whose routes change something. */
export const limitsForReader = async (request: FastifyRequest, _reply: FastifyReply, body: unknown): Promise<unknown> => (request.method === 'GET' || seesRight(request)(FIELDS.financialsAdspendView) ? body : limitsWithoutAmounts(body))
