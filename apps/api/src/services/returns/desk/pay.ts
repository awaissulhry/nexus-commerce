/**
 * Returns — one question before money leaves, and the payment behind it.
 *
 *   payQuestion   names the buyer, the channel, each piece, what is taken off, the first shipping, the way back, what was paid, what
 *                 went back already and what is left. It reads; it sends nothing.
 *   payReturn     works the amount out AGAIN from what the person chose, and pays only when it is still the amount the button showed
 *                 (`expect`). Then the one door of all refunds (refunds/issue-refund.service.ts): the cap, the locks, one refund per
 *                 return, a look at the channel first. The press carries an Idempotency-Key (lib/command-idempotency.ts).
 *   paidElsewhere, paidThere   a person says that the money went outside Nexus. Nothing is sent. It stays "You said: paid" until the
 *                 channel's money list shows it.
 *
 * In the money of the order, never in another one. A wrong item in the box: nothing is worked out, a person types the amount.
 */
import { orderOnChannel, sellerCentral } from '@nexus/shared/channel-links'
import { languageName } from '@nexus/shared/message-language'
import { canOf, OUR_FAULT, type Happens, type Money, type PayHow, type PayQuestion, type PayRequest } from '@nexus/shared/returns'
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { AnswerReply, type RouteAnswer, type RouteLog } from '../../../lib/route-answer.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { issueRefund, type RefundBody } from '../../refunds/issue-refund.service.js'
import { refundDryRunMessage } from '../../refunds/refund-publisher.service.js'
import { confirmRefundPaid } from '../../refunds/settle-refund.service.js'
import type { ReturnWho } from '../return-actions.service.js'
import { agreedAmount, workOut, type Amount } from './amount.js'
import { claimForReturn } from './claims.js'
import { deskById, type Desk, type DeskContext } from './facts.js'
import { noteLanguage, type NoteLanguage } from './note.js'
import { cash, isOdd } from './steps.js'

export const NO_REFUND_RIGHT = 'You need the right: refunds.'
const OFF_CHOICES = [0, 10, 20, 30, 50, 75, 100]
const HOWS: Record<PayHow, string> = { CARD: 'Same way they paid', STORE_CREDIT: 'Store credit', BANK: 'By bank' }

/**
 * Paid once, and not all of it: what is left. `dueCents` was written down with the payment: what was to pay after the wear, the fee and
 * the way back. Never more than is left on the ORDER, where every payment counts, ours and the channel's: more can have gone since.
 * null = nothing is left, or nobody knows.
 */
export function restOf({ row, facts, left, ret, amount }: Pick<Desk, 'row' | 'facts' | 'left' | 'ret' | 'amount'>): Money | null {
  const back = facts.refund?.amount
  if (facts.money !== 'paid' || !row.paid || !back || back.currency !== row.paid.currency || !left) return null
  const { dueCents } = (ret.refunds.find((r) => r.channelStatus === 'POSTED')?.breakdown ?? {}) as { dueCents?: number }
  // Not written down, and something can come off: the lower sum was most likely meant so.
  const due = dueCents ?? (amount.offCents || amount.feeCents || amount.wayBackCents || ret.offPercent ? 0 : row.paid.cents)
  const cents = Math.min(due - back.cents - (left.later.get(ret.id) ?? 0), left.leftCents)
  return cents > 0 ? { cents, currency: row.paid.currency } : null
}

/** Why no money can be paid for this return now; null = it can. */
export function payHeld(desk: Desk): string | null {
  const { facts, row } = desk
  if (row.ships === 'AMAZON') return 'Amazon ships this order and pays its buyer itself.'
  if (!row.order) return 'Nobody knows whose parcel this is. Find the order first.'
  if (facts.closed) return 'This return was closed without a payment. Open it again first.'
  switch (facts.money) {
    case 'paid': { const rest = restOf(desk); return facts.notProven ? null : `It is paid back already.${rest ? ` ${cash(rest)} is left. Pay it ${canOf(row.channel).page === 'Seller Central' ? 'in Seller Central' : `on ${canOf(row.channel).page}`}.` : ''}` }
    case 'swapped': return 'Another size goes to this buyer. Stop the swap first, then you can pay.'
    case 'unknown': return `${row.channelName} did not answer the last time. Compare first, so that nobody pays two times.`
    case 'none': return 'Nothing is to pay here.'
    default:
      if (desk.left && !desk.left.paidCents) return `${row.channelName} sent no total of this order, so nobody knows what is left. Pay it in ${canOf(row.channel).page}, then close this return with a note.`
      if (desk.start.paidThereCents > 0 && desk.amount.cents === 0) return `It is paid back already: the money list of ${row.channelName} shows ${cash({ cents: desk.start.paidThereCents, currency: row.paid?.currency ?? 'EUR' })}. ${row.channel === 'AMAZON' ? 'Nexus closes this return by itself soon.' : ''}`.trim()
      return desk.left && desk.left.leftCents <= 0 && facts.money === 'open' ? `The whole order is paid back already: ${cash({ cents: desk.left.refundedCents, currency: row.paid?.currency ?? 'EUR' })}.` : null
  }
}

interface Chosen { /** null = each piece by its own grade. */ offPercent: number | null; firstShipping: boolean; wayBack: 'US' | 'BUYER'; how: PayHow; typed: Map<string, number> }
const chosenOf = (desk: Desk, body: Partial<PayRequest>): Chosen => ({
  offPercent: Number.isInteger(body.offPercent) && body.offPercent! >= 0 && body.offPercent! <= 100 ? body.offPercent! : desk.start.offPercent, firstShipping: typeof body.firstShipping === 'boolean' ? body.firstShipping : desk.start.firstShipping,
  wayBack: body.wayBack === 'US' || body.wayBack === 'BUYER' ? body.wayBack : desk.start.wayBack, how: body.how === 'BANK' || body.how === 'STORE_CREDIT' ? body.how : 'CARD',
  typed: new Map((Array.isArray(body.pieces) ? body.pieces : []).flatMap((p) => (typeof p?.itemId === 'string' && Number.isInteger(p.cents) && p.cents >= 0 ? [[p.itemId, p.cents] as const] : []))),
})
/** The refund that waits is part of "went back already": it is this same money. */
const waitingCents = (desk: Desk) => (['to_be_paid', 'unknown'].includes(desk.facts.money) ? desk.facts.toPay?.cents ?? 0 : 0)
export function amountFor(desk: Desk, c: Chosen): Amount {
  const leftCents = desk.left ? desk.left.leftCents + waitingCents(desk) : null
  // "Keep it for €20": that amount, until a person chooses another one here.
  const agreed = desk.ret.buyerKeeps && !c.typed.size && c.offPercent === desk.start.offPercent ? desk.ret.refundCents : null
  return agreedAmount(workOut({
    pieces: desk.row.pieces.map((p, i) => ({ itemId: p.id, paidCents: p.odd ? 0 : p.paid?.cents ?? null, typedCents: c.typed.get(p.id) ?? null, offPercent: c.offPercent === null ? desk.start.offEach?.[i] : null })), offPercent: c.offPercent ?? 0,
    firstShipping: { cents: desk.start.firstShippingCents, on: c.firstShipping }, wayBack: { cents: desk.start.wayBackCents, by: c.wayBack }, feePercent: desk.start.feePercent,
    // A sum that a person types is what leaves now; what went back already is only taken off what Nexus works out.
    paidThereCents: c.typed.size ? 0 : desk.start.paidThereCents, leftCents: leftCents === null || c.typed.size ? leftCents : leftCents + desk.start.paidThereCents,
  }), agreed, leftCents)
}

const GRADE_WORDS: Record<NoteLanguage, Record<string, string>> = {
  en: { NEW: 'like new', LIKE_NEW: 'like new', GOOD: 'light marks of use', DAMAGED: 'used and damaged', UNUSABLE: 'not usable any more' }, it: { NEW: 'come nuovo', LIKE_NEW: 'come nuovo', GOOD: 'leggeri segni d’uso', DAMAGED: 'usato e danneggiato', UNUSABLE: 'non più utilizzabile' },
  de: { NEW: 'wie neu', LIKE_NEW: 'wie neu', GOOD: 'leichte Gebrauchsspuren', DAMAGED: 'gebraucht und beschädigt', UNUSABLE: 'nicht mehr brauchbar' }, fr: { NEW: 'comme neuf', LIKE_NEW: 'comme neuf', GOOD: 'légères traces d’usage', DAMAGED: 'utilisé et endommagé', UNUSABLE: 'inutilisable' },
  es: { NEW: 'como nuevo', LIKE_NEW: 'como nuevo', GOOD: 'ligeras marcas de uso', DAMAGED: 'usado y dañado', UNUSABLE: 'ya no se puede usar' },
}
const ODD_WORDS: Record<NoteLanguage, string> = { en: 'another item in the parcel', it: 'un altro articolo nel pacco', de: 'ein anderer Artikel im Paket', fr: 'un autre article dans le colis', es: 'otro artículo en el paquete' }
/** What a person pastes on the page of the channel: number, amount, how much less and why, in the language of that page. */
export function factsToCopy(desk: Desk, amount: Amount, offPercent: number | null, language: NoteLanguage): string {
  const { row } = desk
  const currency = row.paid?.currency ?? desk.ret.currencyCode
  // Two pieces, two grades: both are named.
  const grades = [...new Set(row.pieces.flatMap((p) => (p.grade ? [GRADE_WORDS[language][p.grade]] : [])))]
  const why = isOdd(desk.facts) ? ODD_WORDS[language] : grades.join(', ') || null
  const note = row.pieces.find((p) => p.note?.trim())?.note?.trim()
  return [row.order?.number, amount.cents === null ? null : new Intl.NumberFormat(language === 'en' ? 'en-IE' : language, { style: 'currency', currency }).format(amount.cents / 100), offPercent && amount.offCents ? `−${offPercent} %` : null, why, note].filter(Boolean).join(' · ')
}
/** The page of the channel where this refund is paid. */
export const payPage = (desk: Desk): { url: string; words: string } | null => {
  const { row } = desk
  if (!row.order) return null
  if (row.channel === 'AMAZON') return { url: `${sellerCentral(row.market)}/orders-v3/order/${encodeURIComponent(row.order.number)}`, words: 'Open Seller Central' }
  return orderOnChannel({ channel: row.channel, marketplace: row.market, number: row.order.number })
}

/** Money before the goods: allowed, and a person should know it. */
const earlyWords = ({ facts }: Desk): string | null => (facts.buyerKeeps || ['graded', 'in_stock', 'written_off'].includes(facts.goods) ? null : facts.goods === 'arrived' ? 'The goods are here, but nobody checked them yet.' : 'The goods are not here yet. The law lets you wait until they come, or until the buyer proves that they were sent.')

function happensOf(desk: Desk, where: 'HERE' | 'THERE', how: PayHow, test: string | null, invoice: boolean): Happens[] {
  const { row } = desk
  const name = row.buyer?.split(' ')[0] ?? 'the buyer'
  const out: Happens[] = []
  if (test) out.push({ icon: 'safe', words: 'Test only: no money leaves', sub: test })
  if (how === 'BANK') out.push({ icon: 'card', words: `You pay ${name} by bank`, sub: 'Nexus sends nothing. It notes what you say' })
  else if (how === 'STORE_CREDIT') out.push({ icon: 'card', words: `You give ${name} the credit in ${canOf(row.channel).page}`, sub: 'Nexus sends nothing. It notes what you say' })
  else if (where === 'HERE') out.push({ icon: 'card', words: `${row.channelName} pays ${name}`, sub: row.channel === 'SHOPIFY' ? 'the same way they paid, in some days' : 'eBay books it in some minutes' })
  if (where === 'HERE' && how === 'CARD') out.push(row.channel === 'SHOPIFY' ? { icon: 'mail', words: 'Shopify sends its e-mail', sub: 'Nexus sends no second one' } : { icon: 'mail', words: `${row.channelName} tells the buyer`, sub: 'Nexus sends no second note' })
  out.push(invoice ? { icon: 'paper', words: 'It gets a credit note number', sub: 'there is an invoice for this order' } : { icon: 'paper', words: 'A number for the credit note', sub: 'there is no invoice for this order' })
  if (where === 'HERE') out.push({ icon: 'safe', words: 'It cannot be paid two times', sub: 'a second press does nothing' })
  return out
}

/** More was paid than the pieces, the whole order is back, and nobody knows for what: the sum and the law, for a person to decide. */
export function namelessWords(desk: Pick<Desk, 'start' | 'row' | 'ret'>): string | null {
  const { start, row, ret } = desk
  return start.firstShippingSure || !start.firstShippingCents ? null : `${cash({ cents: start.firstShippingCents, currency: row.paid?.currency ?? ret.currencyCode })} more was paid for this order, and ${row.channelName} does not say for what.`
}
export async function payQuestionOf(desk: Desk, viewer: Viewer, body: Partial<PayRequest> = {}): Promise<PayQuestion> {
  const { row, facts, ret } = desk
  const can = canOf(row.channel)
  const currency = row.paid?.currency ?? row.toPay?.currency ?? ret.currencyCode
  const c = chosenOf(desk, body)
  const amount = amountFor(desk, c)
  const where = can.pay === true ? 'HERE' as const : 'THERE' as const
  const test = where === 'HERE' && refundDryRunMessage(row.channel) ? `Refunds on ${row.channelName} are switched off here.` : null
  const invoice = row.order ? await prisma.fiscalInvoice.count({ where: { orderId: row.order.id } }) > 0 : false
  // "to be paid" is an open job: the amount that waits stands, until a person changes it.
  const now = facts.money === 'to_be_paid' && body.offPercent === undefined && !body.pieces ? facts.toPay?.cents ?? 0 : amount.cents ?? 0
  const held = !viewer.can('orders.refund') ? NO_REFUND_RIGHT : payHeld(desk)
  const language = noteLanguage(desk)
  const already = Math.max(0, (desk.left?.refundedCents ?? 0) - waitingCents(desk))
  const photos = row.pieces.flatMap((p) => p.photos)
  const money = (cents: number) => cash({ cents, currency })
  const ship = desk.start.firstShippingCents
  return {
    returnId: row.id, where, held, currency, page: payPage(desk), failed: facts.money === 'failed' ? facts.refund?.error?.replace(/^eBay rejected refund: /, '').slice(0, 300) || `${row.channelName} said no.` : null, warn: [amount.capped ? `Only ${money(amount.cents ?? 0)} is left on this order: more cannot go back.` : null, desk.start.paidThereCents ? `${money(desk.start.paidThereCents)} went back already: the money list of ${row.channelName} shows it.` : null, earlyWords(desk)].filter(Boolean).join(' ') || null, title: where === 'HERE' ? `Pay ${money(now)} back to ${row.buyer ?? 'the buyer'}?` : `Pay ${money(now)} back in ${can.page}`,
    pieces: row.pieces.map((p, i) => ({ itemId: p.id, name: p.name, size: p.size, image: p.image, quantity: p.quantity, grade: p.grade, paid: p.paid, offPercent: c.offPercent ?? desk.start.offEach?.[i] ?? 0, to: { cents: amount.pieces[i].cents, currency } })),
    offPercent: c.offPercent, offChoices: OFF_CHOICES.filter((n) => n <= can.offMax), offWords: OUR_FAULT.includes(desk.reason) ? 'The goods were not right: nothing is taken off by itself.' : can.offWords,
    firstShipping: { cents: ship, on: c.firstShipping && !!ship, sure: desk.start.firstShippingSure, words: !desk.start.firstShippingSure ? `${namelessWords(desk)} The law: the cheapest shipping goes back too when the whole order comes back.` : ship === null ? `${row.channelName} does not say what the shipping cost.` : ship === 0 ? 'The buyer paid no shipping.' : desk.start.firstShipping ? 'The law: the cheapest shipping goes back too.' : 'Only a part of the order comes back.' },
    wayBack: { cents: desk.start.wayBackCents, by: c.wayBack, words: OUR_FAULT.includes(desk.reason) ? 'The goods were not right: we pay.' : ret.labelPaidBy ? (ret.labelPaidBy === 'US' ? 'We said that we pay.' : 'We said that the buyer pays.') : `Your rule says: ${desk.start.wayBack === 'US' ? 'we pay' : 'the buyer pays'}.` },
    feeCents: amount.feeCents, now, paid: desk.left?.paidCents || null, already, left: desk.left ? Math.max(0, desk.left.leftCents + waitingCents(desk) - now) : null,
    hows: (['CARD', 'STORE_CREDIT', 'BANK'] as PayHow[]).filter((h) => where === 'HERE' && (h !== 'STORE_CREDIT' || row.channel === 'SHOPIFY')).map((id) => ({ id, name: HOWS[id], held: null })),
    happens: happensOf(desk, where, c.how, test, invoice), test: test && `Test only: no money leaves. ${test}`,
    there: where === 'THERE' ? { page: payPage(desk), copy: factsToCopy(desk, { ...amount, cents: now }, c.offPercent, language), language: languageName(language), photos, photoNeeded: row.channel === 'AMAZON' && row.paid && now < row.paid.cents ? (photos.length ? 'Amazon asks for a photo with a lower amount.' : 'Amazon asks for a photo with a lower amount. There is none yet.') : null } : null,
  }
}
export async function payQuestion(id: string, viewer: Viewer, body: Partial<PayRequest> = {}): Promise<PayQuestion | null> {
  const read = await deskById(id)
  return read && payQuestionOf(read.desk, viewer, body)
}

const NO_SUCH = { error: 'This return is not here.', code: 'NOT_FOUND' }
/** The amount of the button and the amount of the server must be one: another person, a refund or a rule may have changed it. */
function checkAmount(desk: Desk, body: PayRequest, reply: AnswerReply): { answer: RouteAnswer } | { cents: number; chosen: Chosen; amount: Amount } {
  const refuse = (status: number, error: string, code: string, more: Record<string, unknown> = {}) => ({ answer: reply.code(status).send({ error, code, ...more }) })
  const held = payHeld(desk)
  if (held) return refuse(409, held, 'HELD')
  if (!Number.isInteger(body.expect) || body.expect <= 0) return refuse(400, 'Say the amount that the button showed. Nothing was paid.', 'BAD_AMOUNT')
  const chosen = chosenOf(desk, body)
  const amount = amountFor(desk, chosen)
  if (amount.cents === null) return refuse(409, 'Nexus does not know what the buyer paid for this. Type the amount. Nothing was paid.', 'NO_PRICE')
  const max = canOf(desk.row.channel).offMax
  if (Math.max(chosen.offPercent ?? 0, ...(chosen.offPercent === null ? desk.start.offEach ?? [] : [])) > max) return refuse(409, `${canOf(desk.row.channel).offWords} Nothing was paid.`, 'TOO_MUCH_OFF')
  if (amount.cents !== body.expect) return refuse(409, `The amount is ${cash({ cents: amount.cents, currency: desk.row.paid?.currency ?? desk.ret.currencyCode })} now. Look again, then press once more. Nothing was paid.`, 'AMOUNT_CHANGED', { now: amount.cents })
  return { cents: amount.cents, chosen, amount }
}
/** `dueCents`: what Nexus worked out for this choice, whatever a person typed (`restOf`). */
const breakdownOf = (desk: Desk, chosen: Chosen, amount: Amount) => ({ offPercent: chosen.offPercent, dueCents: amountFor(desk, { ...chosen, typed: new Map() }).cents ?? undefined, offCents: amount.offCents, firstShippingCents: amount.firstShippingCents, wayBackCents: amount.wayBackCents, feeCents: amount.feeCents, how: chosen.how }) as Prisma.InputJsonValue
async function rememberChoice(desk: Desk, chosen: Chosen, amount: Amount, refundId: unknown): Promise<void> {
  await prisma.return.updateMany({ where: { id: desk.row.id }, data: { offPercent: chosen.offPercent } })
  if (typeof refundId === 'string') await prisma.refund.updateMany({ where: { id: refundId }, data: { breakdown: breakdownOf(desk, chosen, amount) } })
}
/** Amounts per piece go along only when they are the whole sum: never a line that disagrees with the total. */
const perLine = (amount: Amount): Pick<RefundBody, 'perLineAmounts'> => {
  const lines = amount.pieces.filter((p) => p.cents > 0)
  return lines.length && lines.reduce((n, p) => n + p.cents, 0) === amount.cents ? { perLineAmounts: Object.fromEntries(lines.map((p) => [p.itemId, p.cents])) } : {}
}

/** POST /api/returns/desk/:id/pay */
export async function payReturn(id: string, body: PayRequest, who: ReturnWho, log: RouteLog, context?: DeskContext): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  const read = await deskById(id, context)
  if (!read) return reply.code(404).send(NO_SUCH)
  const { desk } = read
  const checked = checkAmount(desk, body, reply)
  if ('answer' in checked) return checked.answer
  const { cents, chosen, amount } = checked
  // Store credit and the bank are ways outside Nexus: it notes them, and says so.
  const outside = chosen.how !== 'CARD'
  if (!outside && canOf(desk.row.channel).pay !== true) return reply.code(409).send({ error: `${canOf(desk.row.channel).pay as string} Nothing was paid.`, code: 'PAY_THERE' })
  const answer = await issueRefund(id, { refundCents: cents, kind: chosen.how === 'STORE_CREDIT' ? 'STORE_CREDIT' : 'CASH', skipChannelPush: outside, ...perLine(amount), ...(outside ? {} : { reason: undefined }) }, who.userId, who, log)
  await rememberChoice(desk, chosen, amount, (answer.body as { refundId?: unknown } | null)?.refundId)
  if (answer.ok) await claimForReturn(id)
  return answer
}

/**
 * "It was paid somewhere else" and "I have paid it": a person says so, with the amount and the day. The refund that waits is
 * closed; none waits: one is written, so that the cap of the order counts it.
 */
export async function paidOutside(id: string, body: { cents?: number; paidAt?: string; reference?: string; offPercent?: number; firstShipping?: boolean }, who: ReturnWho, log: RouteLog): Promise<RouteAnswer> {
  const reply = new AnswerReply()
  const read = await deskById(id)
  if (!read) return reply.code(404).send(NO_SUCH)
  const { desk } = read
  if (!Number.isInteger(body.cents) || body.cents! <= 0) return reply.code(400).send({ error: 'Say how much was paid.', code: 'BAD_AMOUNT' })
  if (desk.facts.notProven) {
    // "Yes, it is paid" once more, although Amazon's list does not show it: the person is sure, and the row stays away.
    const at = new Date()
    await prisma.refund.updateMany({ where: { returnId: id, channelStatus: 'POSTED', confirmedHow: 'PERSON' }, data: { confirmedHow: 'PERSON_SURE', confirmedAt: at, confirmedBy: who.userId } })
    await prisma.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: id, action: 'refund-sure', after: { cents: body.cents } } })
    return reply.send({ channelOutcome: 'CONFIRMED', money: 'paid' })
  }
  const waits = ['to_be_paid', 'unknown'].includes(desk.facts.money)
  if (!waits) { const held = payHeld(desk); if (held) return reply.code(409).send({ error: held, code: 'HELD' }) }
  const answer = waits ? await confirmRefundPaid(id, { amountCents: body.cents, paidAt: body.paidAt, reference: body.reference }, who, log) : await issueRefund(id, { refundCents: body.cents, skipChannelPush: true }, who.userId, who, log)
  const refundId = (answer.body as { refundId?: unknown } | null)?.refundId
  if (answer.ok && typeof refundId === 'string') {
    const at = body.paidAt ? new Date(body.paidAt) : null
    if (!waits && at && !Number.isNaN(at.getTime()) && at.getTime() <= Date.now()) await prisma.refund.updateMany({ where: { id: refundId }, data: { channelPostedAt: at } })
    if (!waits && body.reference?.trim()) await prisma.refund.updateMany({ where: { id: refundId, channelRefundId: null }, data: { channelRefundId: body.reference.trim().slice(0, 100) } })
    if (Number.isInteger(body.offPercent) && body.offPercent! >= 0 && body.offPercent! <= 100) await prisma.return.updateMany({ where: { id }, data: { offPercent: body.offPercent } })
    // What was to pay, so that a smaller sum shows what is left.
    const chosen = chosenOf(desk, { offPercent: body.offPercent, firstShipping: body.firstShipping })
    if (!desk.ret.refunds.find((r) => r.id === refundId)?.breakdown) await prisma.refund.updateMany({ where: { id: refundId }, data: { breakdown: breakdownOf(desk, chosen, amountFor(desk, chosen)) } })
    // Paid with less: there is nothing to claim any more.
    await claimForReturn(id)
  }
  return answer
}
