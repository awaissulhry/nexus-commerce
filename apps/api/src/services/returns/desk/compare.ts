/**
 * Returns — "Did eBay pay?" Our request beside the channel's own list, so that nobody pays two times. The list is read now, at the
 * channel (refunds/channel-refunds-read.service.ts); nothing is sent by looking.
 *
 *   PAID       the channel shows this payment → "Yes, it is paid. Close it"; "Pay again" is grey
 *   TOO_SOON   not there yet, and it was asked a few minutes ago → wait
 *   NOT_PAID   not there → it may be paid again (retry.service.ts looks once more before it sends)
 *   NOT_READ   the channel could not be read → do nothing
 */
import type { CompareView } from '@nexus/shared/returns'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { AnswerReply, type RouteAnswer, type RouteLog } from '../../../lib/route-answer.js'
import prisma from '../../../db.js'
import { findRefund, NOT_THERE_YET_MINUTES, readChannelRefunds, type SeenRefund } from '../../refunds/channel-refunds-read.service.js'
import { checkRefund, retryRefund } from '../../refunds/retry.service.js'
import type { ReturnWho } from '../return-actions.service.js'
import { deskById, type Desk } from './facts.js'
import { NO_REFUND_RIGHT } from './pay.js'
import { cash, dayWords } from './steps.js'

const READABLE = ['EBAY', 'SHOPIFY']
interface Try { at: Date; refundId: string; cents: number; currency: string; outcome: string; clearNo: boolean; words: string | null }

function triesOf(desk: Desk): Try[] {
  return desk.ret.refunds.filter((r) => ['UNKNOWN', 'FAILED', 'PENDING'].includes(r.channelStatus)).map((r) => {
    const first = r.attempts.at(-1)
    return { at: first?.attemptedAt ?? r.createdAt, refundId: r.id, cents: r.amountCents, currency: r.currencyCode, outcome: r.channelStatus, clearNo: r.attempts.some((a) => (a.rawResponse as { clearNo?: boolean } | null)?.clearNo === true), words: r.channelError }
  }).sort((a, b) => a.at.getTime() - b.at.getTime())
}

export async function compareView(id: string, viewer: Viewer, now = new Date()): Promise<CompareView | null> {
  const read = await deskById(id)
  if (!read) return null
  const { desk, context } = read
  const { timeZone } = context.ctx.place
  const name = desk.row.channelName
  const time = (at: Date) => `${dayWords(at, timeZone)} ${new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(at)}`
  const tries = triesOf(desk)
  const last = tries.at(-1)
  const ours: CompareView['ours'] = tries.flatMap((t) => [
    { at: t.at.toISOString(), words: `${time(t.at)} · asked ${name} to pay ${cash({ cents: t.cents, currency: t.currency })}` },
    { at: null, words: t.clearNo ? `${name} said no: ${(t.words ?? '').replace(/^eBay rejected refund: /, '').slice(0, 200)}` : t.outcome === 'PENDING' ? 'The answer is not there yet.' : 'No clear answer came.' },
  ])
  ours.push({ at: null, words: tries.length ? 'Since then: nothing was sent again.' : 'Nexus asked for no payment.' })

  const answer = desk.row.order && READABLE.includes(desk.row.channel) ? await readChannelRefunds(desk.row.order.id) : { ok: false as const, reason: `Nexus cannot read refunds on ${name}.` }
  const amount = last ? { cents: last.cents, currency: last.currency } : desk.row.toPay ?? desk.row.back
  const noRight = viewer.can('orders.refund') ? null : NO_REFUND_RIGHT
  const base = { returnId: id, channelName: name, ours, readAt: now.toISOString(), amount, title: `Did ${name} pay ${desk.row.buyer ?? 'the buyer'}?` }
  const again = (held: string | null) => ({ label: amount ? `Pay ${cash(amount)} again` : 'Pay again', held: noRight ?? held })
  const close = (held: string | null) => ({ label: 'Yes, it is paid. Close it', held: noRight ?? held })
  if (answer.ok === false) return { ...base, theirs: [{ at: null, words: `${name} could not be read now.` }], verdict: 'NOT_READ', words: `Look at the order on ${name} yourself, or try again in a moment. Do not pay again before that.`, again: again(`${name} could not be read. Nobody knows if it paid.`), close: close(null) }

  const theirs: CompareView['theirs'] = answer.refunds.length ? answer.refunds.map((r) => ({ at: r.at?.toISOString() ?? null, words: `${r.at ? `${time(r.at)} · ` : ''}paid ${cash({ cents: r.amountCents, currency: r.currency ?? amount?.currency ?? 'EUR' })}${r.refundId ? ` · number ${r.refundId.split('/').pop()}` : ''}` })) : [{ at: null, words: `${name} shows no payment to this buyer.` }]
  const found = await foundFor(desk, tries, answer.refunds)
  if (found) return { ...base, theirs, verdict: 'PAID', words: 'The answer got lost on the way. Close it here, and nobody pays two times.', again: again(`${name} shows the payment.`), close: close(null) }
  if (last && !last.clearNo && now.getTime() - last.at.getTime() < NOT_THERE_YET_MINUTES * 60_000) return { ...base, theirs, verdict: 'TOO_SOON', words: `${name} can need some minutes to show it. Look again in ${Math.max(1, Math.ceil(NOT_THERE_YET_MINUTES - (now.getTime() - last.at.getTime()) / 60_000))} minutes.`, again: again('It is too soon to know.'), close: close(`${name} does not show it yet.`) }
  return { ...base, theirs, verdict: 'NOT_PAID', words: `${name} did not pay. You can pay it now: Nexus looks once more before it sends.`, again: again(desk.facts.closed ? 'This return is closed.' : null), close: close(`${name} shows no payment.`) }
}

/** The payment of one of our tries among those the channel shows. */
async function foundFor(desk: Desk, tries: readonly Try[], refunds: SeenRefund[]): Promise<SeenRefund | null> {
  const known = desk.row.order ? (await prisma.refund.findMany({ where: { return: { orderId: desk.row.order.id }, channelStatus: 'POSTED' }, select: { channelRefundId: true } })).map((r) => r.channelRefundId) : []
  for (const t of tries) { const hit = findRefund(refunds, { amountCents: t.cents, currency: t.currency, sentAt: t.at, knownIds: known }); if (hit) return hit }
  return null
}

const NO_SUCH = { error: 'This return is not here.', code: 'NOT_FOUND' }
/** "Yes, it is paid. Close it": the look is made again on the server, and only a payment that is there closes the row. */
export async function closeAsPaid(id: string, who: ReturnWho, log: RouteLog): Promise<RouteAnswer> {
  if (!(await prisma.return.count({ where: { id } }))) return new AnswerReply().code(404).send(NO_SUCH)
  const answer = await checkRefund(id, who, log)
  if (answer.ok && answer.body.channelOutcome === 'NOT_FOUND') return new AnswerReply().code(409).send({ error: answer.body.channelMessage, code: 'NOT_PAID' })
  return answer
}
/** "Pay again": looks at the channel, then sends by the one door. */
export async function payAgain(id: string, who: ReturnWho, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  if (!(await prisma.return.count({ where: { id } }))) return reply.code(404).send(NO_SUCH)
  const result = await retryRefund(id, { force: true, actor: who.userId, who, log })
  if (result.outcome === 'SKIPPED') return reply.code(409).send({ error: result.reason === 'max_attempts' ? 'It was tried 5 times. Pay it another way.' : 'There is nothing to pay again.', code: 'NOTHING_TO_PAY', ...result })
  if (result.outcome === 'DRY_RUN') return reply.code(409).send({ error: result.channelMessage, code: 'SWITCH_OFF', ...result })
  return reply.code(result.outcome === 'REFUSED' ? 409 : result.outcome === 'FAILED' || result.outcome === 'UNKNOWN' ? 502 : 200).send({ ...result, ...(result.outcome === 'UNKNOWN' ? { outcomeUnknown: true } : {}) })
}
