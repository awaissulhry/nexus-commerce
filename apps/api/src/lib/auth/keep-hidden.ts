/**
 * A save by a person who did not get every value of what they save.
 *
 * The filter of the answers (field-filter.ts) takes the money out for a person who may not see it. Some settings are read as one piece
 * and saved as one piece: the values of an hourly plan, the campaigns of a budget schedule, the actions of a rule. What such a person
 * sends back is then without the amounts, and a save that writes it as it came would delete them without a word.
 *
 * The rule: a value that this person may not see and that they do not send stays as it is stored. Everything else is as they send it:
 *
 *   sent               wins, also for a value they may not see (they typed it)
 *   not sent, or null  what is stored stays, when they may not see it. A page makes a null of what it did not get, so null says nothing
 *   a part taken out   goes with all that they saw of it; what they could not see of it stays
 *   a line of a list   is found again by its id, then by what the person saw of it, then by its place in a list that is as long as
 *                      before. A line that was taken out stays out
 *   another kind       ({ type } or { metric } changed): it is a new thing, nothing of the old one goes into it
 *   a sentence         that comes back exactly as it was shown, without its amounts (`words`), stays as it is stored
 *
 * For a person who sees all of it the body comes back untouched.
 */
import { isDeepStrictEqual } from 'node:util'
import type { FastifyRequest } from 'fastify'
import { hiddenKeys, type MoneyKeys } from './field-filter.js'

type Fields = Record<string, unknown>
const isFields = (v: unknown): v is Fields => v !== null && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v) as null)
/** What a line of a list is known by. */
const idOf = (v: unknown): unknown => (isFields(v) ? v.id ?? v.key ?? v.campaignId ?? v.placement : undefined)
const KIND = ['type', 'metric'] as const

export interface KeepOptions {
  /** The money keys of this route that the shared list does not name. */
  extra?: MoneyKeys
  /** How this route takes the amounts out of its sentences. */
  words?: (text: string) => string
}

/** `stored`: the row as it is now, with the keys that `body` may set. Only what `body` sends is looked at: a key it leaves out is no change. */
export function keepHidden<B extends object>(request: FastifyRequest, stored: object | null | undefined, body: B, { extra, words }: KeepOptions = {}): B {
  const hides = hiddenKeys(request, extra)
  if (!hides || !stored || !isFields(body)) return body

  /** What the person saw of a value. */
  const seen = (v: unknown): unknown =>
    typeof v === 'string' ? (words ? words(v) : v)
      : Array.isArray(v) ? v.map(seen)
        : isFields(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !hides(k)).map(([k, x]) => [k, seen(x)]))
          : v
  /** Only what the person did not see of it; undefined: they saw all of it. */
  const unseen = (v: unknown): Fields | undefined => {
    if (!isFields(v)) return undefined
    const left = Object.entries(v).flatMap(([k, x]): Array<[string, unknown]> => { const part = hides(k) ? x ?? undefined : unseen(x); return part === undefined ? [] : [[k, part]] })
    return left.length ? Object.fromEntries(left) : undefined
  }
  const merge = (was: unknown, sent: unknown): unknown => {
    if (typeof was === 'string') return typeof sent === 'string' && sent !== was && words?.(was) === sent ? was : sent
    if (Array.isArray(was)) return Array.isArray(sent) ? lines(was, sent) : sent
    return isFields(was) && isFields(sent) ? fields(was, sent) : sent
  }
  const fields = (was: Fields, sent: Fields): Fields => {
    if (KIND.some((k) => was[k] !== undefined && sent[k] !== undefined && was[k] !== sent[k])) return sent
    const out = { ...sent }
    for (const [k, v] of Object.entries(was)) {
      if (hides(k)) { if (v != null && out[k] == null) out[k] = v; continue }
      const now = out[k] === undefined ? unseen(v) : merge(v, out[k])
      if (now !== undefined) out[k] = now
    }
    return out
  }
  const lines = (was: unknown[], sent: unknown[]): unknown[] => {
    const left = new Set(was.keys()), of = new Map<number, number>()
    const pair = (i: number, j: number | undefined) => { if (j !== undefined && !of.has(i)) { of.set(i, j); left.delete(j) } }
    sent.forEach((x, i) => { const id = idOf(x); if (id != null) pair(i, [...left].find((j) => idOf(was[j]) === id)) })
    sent.forEach((x, i) => { if (!of.has(i)) pair(i, [...left].find((j) => isDeepStrictEqual(seen(was[j]), x))) })
    if (was.length === sent.length) sent.forEach((x, i) => { if (left.has(i) && idOf(x) == null && idOf(was[i]) == null) pair(i, i) })
    return sent.map((x, i) => { const j = of.get(i); return j === undefined ? x : merge(was[j], x) })
  }

  const out: Fields = { ...body }
  for (const [k, v] of Object.entries(body)) {
    const was = (stored as Fields)[k]
    if (was === undefined || v === undefined) continue
    if (!hides(k)) out[k] = merge(was, v)
    else if (v === null && was !== null) delete out[k]
  }
  return out as B
}
