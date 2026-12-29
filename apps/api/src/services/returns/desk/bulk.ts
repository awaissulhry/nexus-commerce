/**
 * Returns — several at once. One question names every line with its own amount and says how many of the ticked ones it can do; then
 * each return goes through the same door as alone, one after the other, and gets its own answer. Never one sum for all.
 *
 * autoAnswers: "Say yes by itself" (Rules, off at the start). Only for a request that fits every line of `whyNotByItself`.
 */
import { canOf, type Money } from '@nexus/shared/returns'
import prisma from '../../../db.js'
import type { RouteLog } from '../../../lib/route-answer.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { logger } from '../../../utils/logger.js'
import { receiveReturn, type ReturnWho } from '../return-actions.service.js'
import { canTell, returnActionsOn, RETURN_SWITCH } from './channel-steps.js'
import { approve, approveHeld, askLabels, decline, declineHeld, labelHeld, labelPrices, labelsAreReal, no, NOT_HERE, type Answer } from './decide.js'
import { centsOf, priceFirst } from '../label-lock.js'
import { deskContext, readDesk, type Desk } from './facts.js'
import { namelessWords, NO_REFUND_RIGHT, payHeld, payReturn } from './pay.js'
import { whyNotByItself } from './rules.js'
import { swapMoves } from './swap.js'

/** A person can look at so many lines; more would be a sum nobody reads. */
export const BULK_MAX = 50
export type BulkAct = 'approve' | 'decline' | 'here' | 'pay'
export const BULK_ACTS: readonly BulkAct[] = ['approve', 'decline', 'here', 'pay']
export interface BulkLine { id: string; number: string; buyer: string | null; channelName: string; image: string | null; name: string; size: string | null; held: string | null; /** What a person must know of a line that can go. */ says: string | null; /** It can go, but it starts without its tick: a person says yes to this one. */ ask: boolean; amount: Money | null; /** Approve: a label can go with this yes, and what it usually costs. */ label: { cents: number | null; test: boolean; by: 'US' | 'BUYER' } | null }

const hereHeld = (d: Desk): string | null => (d.row.ships === 'AMAZON' ? 'Amazon does this return.' : d.facts.closed ? 'This return is closed.' : ['arrived', 'graded', 'in_stock', 'written_off'].includes(d.facts.goods) && d.ret.arrivalFrom !== 'CARRIER' && d.ret.arrivalFrom !== 'CHANNEL' ? 'It is here already.' : null)
function payLine(d: Desk): { held: string | null; says: string | null; amount: Money | null } {
  const held = payHeld(d) ?? (canOf(d.row.channel).pay !== true ? `Pay it in ${canOf(d.row.channel).page}.` : d.facts.pieces.some((p) => p.odd) ? 'Something was wrong in the box. Look at it alone.' : d.facts.money === 'failed' ? 'The first try failed. Look at it alone.' : d.step !== 'pay' ? 'It is not checked yet.' : null)
  const nameless = namelessWords(d)
  return { held: held ?? (d.facts.toPay ? null : d.amount.cents === null ? 'Nexus does not know the price.' : 'Nothing is left to pay after what is taken off.'), says: nameless && `${nameless} Is it the shipping? Then pay this one alone.`, amount: d.facts.toPay ?? (d.amount.cents === 0 ? { cents: 0, currency: d.row.paid?.currency ?? d.ret.currencyCode } : null) }
}

/** A yes or a no to many counts only where Nexus tells the channel itself: else ten returns would say "approved" here while no buyer heard it, and the clock of the channel runs on. */
function sayLine(act: 'approve' | 'decline', d: Desk): { held: string | null; says: string | null; ask: boolean } {
  const tell = canTell({ channel: d.row.channel, channelReturnId: d.ret.channelReturnId, orderKnown: !!d.row.order }, act === 'approve' ? 'YES' : 'NO')
  const size = act === 'approve' ? d.row.wants : null
  return { held: (act === 'approve' ? approveHeld(d) : declineHeld(d)) ?? (typeof tell === 'string' ? tell : null), says: [size && `Wants size ${size}. A yes here takes the return, and sends no ${size}`, tell === null && `Only noted here: ${d.row.channelName} does not know this return`].filter(Boolean).join('. ') || null, ask: !!size }
}

/** The question: every ticked return, what it gets, and why some cannot. */
export async function bulkQuestion(act: BulkAct, ids: readonly string[], viewer: Viewer): Promise<{ act: BulkAct; can: number; lines: BulkLine[]; totals: Money[]; max: number }> {
  const { desks } = await readDesk({ id: { in: ids.slice(0, 200) } })
  const right = viewer.can(act === 'pay' ? 'orders.refund' : 'returns.process') ? null : act === 'pay' ? NO_REFUND_RIGHT : 'You need the right: work on returns.'
  const byId = new Map(desks.map((d) => [d.row.id, d]))
  const can = act === 'approve' && !right ? desks.filter((d) => labelHeld(d) === null && !sayLine('approve', d).held).slice(0, BULK_MAX) : []
  const [priceOf, quotes] = can.length ? await Promise.all([labelPrices(), askLabels(can)]) : [null, null]
  const lines = ids.flatMap((id): BulkLine[] => {
    const d = byId.get(id)
    if (!d) return []
    const pay = act === 'pay' ? payLine(d) : null
    const say = act === 'approve' || act === 'decline' ? sayLine(act, d) : null
    const p = d.row.pieces[0]
    const quote = quotes?.get(id)
    const label = priceOf && quote && !quote.no ? { cents: quote.cents ?? priceOf(d), test: !labelsAreReal(), by: d.start.wayBack } : null
    return [{ id, number: d.row.number, buyer: d.row.buyer, channelName: d.row.channelName, image: p?.image ?? null, name: p?.name ?? '', size: p?.size ?? null, held: right ?? (pay ? pay.held : say ? say.held : hereHeld(d)), says: say?.says ?? pay?.says ?? null, ask: say?.ask ?? false, amount: pay ? pay.amount : d.row.paid, label }]
  })
  const totals = new Map<string, number>()
  for (const l of lines) if (!l.held && l.amount) totals.set(l.amount.currency, (totals.get(l.amount.currency) ?? 0) + l.amount.cents)
  return { act, can: lines.filter((l) => !l.held).length, lines, totals: [...totals].map(([currency, cents]) => ({ cents, currency })), max: BULK_MAX }
}

/** The parcel is in our hands: nobody has to look for it any more. The check comes later. */
export async function markHere(id: string, who: ReturnWho, log: RouteLog): Promise<Answer> {
  const { desks } = await readDesk({ id })
  if (!desks[0]) return NOT_HERE
  const held = hereHeld(desks[0])
  if (held) return no('HELD', held)
  const answer = await receiveReturn(id, {}, who, log)
  if (!answer.ok) return no((answer.body as { code?: string }).code ?? 'CHANGED', (answer.body as { error?: string }).error ?? 'It could not be noted.', answer.status)
  await prisma.return.update({ where: { id }, data: { arrivalFrom: 'US' } })
  await swapMoves(id, who.userId)
  return { ok: true, body: { id } }
}

export interface BulkResult { id: string; ok: boolean; words: string; undoUntil?: string | null; stepId?: string | null; code?: string }
/** POST /api/returns/desk/bulk. `pay` needs `expect` for each return: the amount of its own line in the question. A label costs money: it goes with a yes only when the person said so (`label: true`), at the price of its own line. */
export async function runBulk(act: BulkAct, items: ReadonlyArray<{ id: string; expect?: number; labelCents?: number | null }>, body: { reason?: string; label?: unknown }, who: ReturnWho, log: RouteLog): Promise<{ results: BulkResult[]; ok: number }> {
  const results: BulkResult[] = []
  for (const item of items) {
    try {
      if (act === 'pay') {
        const answer = await payReturn(item.id, { expect: item.expect ?? 0 }, who, log)
        const out = answer.body as { channelOutcome?: string; error?: string; code?: string }
        const paid = answer.ok && out.channelOutcome === 'OK'
        results.push({ id: item.id, ok: paid, words: paid ? 'Paid back.' : out.channelOutcome === 'DRY_RUN' ? 'Test only: no money left.' : out.error ?? 'No money was sent.', ...(out.code ? { code: out.code } : {}) })
        continue
      }
      if (act !== 'here') {
        const { desks } = await readDesk({ id: item.id })
        const held = desks[0] ? sayLine(act, desks[0]).held : null
        if (held) { results.push({ id: item.id, ok: false, words: held, code: 'HELD' }); continue }
      }
      const answer = act === 'approve' ? await approve(item.id, { label: body.label === true && (!priceFirst() || !!item.labelCents), ...(item.labelCents ? { labelCents: item.labelCents } : {}) }, who) : act === 'decline' ? await decline(item.id, { reason: body.reason }, who) : await markHere(item.id, who, log)
      results.push(answer.ok === false ? { id: item.id, ok: false, words: answer.error, code: answer.code } : { id: item.id, ok: true, words: act === 'approve' ? 'Agreed.' : act === 'decline' ? 'Not taken back.' : 'It is here.', undoUntil: (answer.body.undoUntil as string | undefined) ?? null, stepId: (answer.body.stepId as string | undefined) ?? null })
    } catch (error) { log.error({ err: error, returnId: item.id }, '[returns bulk] one return failed'); results.push({ id: item.id, ok: false, words: 'It did not work. Look at this return alone.', code: 'FAILED' }) }
  }
  return { results, ok: results.filter((r) => r.ok).length }
}
export const linesOf = (value: unknown): Array<{ id: string; expect?: number; labelCents?: number | null }> => (Array.isArray(value) ? value : []).flatMap((v) => (typeof v === 'string' ? [{ id: v }] : v && typeof (v as { id?: unknown }).id === 'string' ? [{ id: (v as { id: string }).id, expect: (v as { expect?: number }).expect, labelCents: centsOf((v as { labelCents?: unknown }).labelCents) }] : []))

/** "Say yes by itself": new requests that fit the rule. Nothing happens while the switch of the channel, or the rule, is off. */
export async function autoAnswers(now = new Date()): Promise<{ yes: number }> {
  const channels = Object.keys(RETURN_SWITCH).filter(returnActionsOn)
  if (!channels.length) return { yes: 0 }
  const context = await deskContext(now)
  if (!channels.some((c) => context.book.base(c).autoYes)) return { yes: 0 }
  // Only fresh ones: a request that waited since before the rule was switched on stays a person's.
  const { desks } = await readDesk({ status: 'REQUESTED', authorizedAt: null, closedAt: null, isFbaReturn: false, channel: { in: channels }, channelReturnId: { not: null }, createdAt: { gte: new Date(now.getTime() - 2 * 86_400_000) } }, { context, take: 100, orderBy: [{ createdAt: 'asc' }] })
  let yes = 0
  for (const d of desks) {
    if (approveHeld(d) || d.row.wants) continue
    const tell = canTell({ channel: d.row.channel, channelReturnId: d.ret.channelReturnId, orderKnown: !!d.row.order }, 'YES')
    if (whyNotByItself({ rule: d.rule, days: d.days, reason: d.reason, paidCents: d.row.paid?.cents ?? null, canTell: tell ?? true })) continue
    try { if ((await approve(d.row.id, { label: d.rule.autoLabel }, { userId: null, ip: null }, { context, by: 'RULE' })).ok) yes++ } catch (error) { logger.error('returns: a rule could not say yes', { returnId: d.row.id, error: error instanceof Error ? error.message : String(error) }) }
  }
  return { yes }
}
