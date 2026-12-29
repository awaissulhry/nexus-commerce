/**
 * Returns — what a person decides without a payment: yes, no, the buyer keeps it, "I have done it", "it is posted", close, open
 * again, the reason, a note for the team. Yes and no leave after 10 seconds (channel-steps.ts); until then Undo takes them back.
 *
 * Yes = agreed in Nexus at once, and the channel hears it. The label costs money, so it is made only after the 10 seconds. What the
 * channel lets no tool do is said on the button, with the page where a person does it.
 */
import type { Prisma } from '@prisma/client'
import { canOf, OUR_FAULT, REASONS, type ApproveQuestion, type Happens, type ReturnTextKind } from '@nexus/shared/returns'
import { languageName } from '@nexus/shared/message-language'
import prisma from '../../../db.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import type { ReturnWho } from '../return-actions.service.js'
import { centsOf, labelsAreReal, priceFirst, returnLabelsHeld, type LabelYes } from '../label-lock.js'
import { quoteReturnLabels, type LabelQuote } from '../return-label.service.js'
import { MONEY_JOB, statusAfterGoods } from '../return-facts.js'
import { addStep, canTell, doneByHand, startStep, takeBack, UNDO_MS, type StepPayload, type StepRow } from './channel-steps.js'
import { deskById, type Desk, type DeskContext } from './facts.js'
import { returnAddressFor } from './address.js'
import { noteState, noteText, type NoteFacts, numberInNote } from './note.js'
import { refusalIn } from './refusals.js'
import { payPage } from './pay.js'
import { cash } from './steps.js'
import { whyNotByItself } from './rules.js'

export type Answer = { ok: true; body: Record<string, unknown> } | { ok: false; status: number; code: string; error: string }
export const no = (code: string, error: string, status = 409): Answer => ({ ok: false, status, code, error })
export const NOT_HERE = no('NOT_FOUND', 'This return is not here.', 404)
const RIGHT = 'You need the right: work on returns.'
export { labelsAreReal } from '../label-lock.js'

/** Why nobody can say yes now; null = they can. */
export function approveHeld(desk: Desk): string | null {
  const { facts, row } = desk
  if (row.ships === 'AMAZON') return 'Amazon does this return.'
  if (facts.closed) return 'This return is closed.'
  if (!row.order) return 'Nobody knows whose parcel this is. Find the order first.'
  return facts.goods === 'requested' ? null : 'Somebody said yes already.'
}
export const declineHeld = (desk: Desk): string | null => approveHeld(desk) ?? (OUR_FAULT.includes(desk.reason) ? `The buyer says “${REASONS[desk.reason].toLowerCase()}”: this return cannot be refused.` : !(MONEY_JOB as readonly string[]).includes(desk.facts.money) ? 'The money is decided already.' : null)
export function labelHeld(desk: Desk): string | null {
  const can = canOf(desk.row.channel).label
  if (can !== true) return can
  const off = returnLabelsHeld()
  if (off) return off
  if (desk.ret.returnLabelUrl) return 'There is a label already.'
  return ['requested', 'approved'].includes(desk.facts.goods) ? null : 'The parcel is on its way, or here.'
}
/** What the label of these returns costs: the carrier's own price, asked now. A test label has none. */
export async function askLabels(desks: readonly Desk[]): Promise<Map<string, LabelQuote>> {
  const free = desks.filter((desk) => labelHeld(desk) === null).map((desk) => desk.row.id)
  return free.length ? quoteReturnLabels(free) : new Map()
}
/** GET /api/returns/desk/:id/label-price: what a press on "Buy the label" names. */
export async function labelPriceOf(id: string, viewer: Pick<Viewer, 'can'>): Promise<{ held: string | null; test: boolean; cents: number | null; carrier: string | null } | null> {
  const read = await deskById(id)
  if (!read) return null
  const held = viewer.can('returns.process') ? labelHeld(read.desk) : RIGHT, quote = held === null ? (await askLabels([read.desk])).get(id) : null
  return { held: held ?? quote?.no ?? null, test: !labelsAreReal(), cents: quote?.cents ?? null, carrier: quote?.carrier ?? null }
}
/** What allows the label of this yes. Null: nobody named a price, so none goes with it. */
export const labelYesOf = (body: { labelCents?: unknown }, by?: 'RULE'): LabelYes | null => (by === 'RULE' ? { byRule: true } : centsOf(body.labelCents) !== null ? { cents: centsOf(body.labelCents) } : priceFirst() ? null : {})
export const PRICE_FIRST = no('PRICE_FIRST', 'Look at the price of the label first, then press again. Nothing was done.')
/** What a label usually costs, for any number of returns with one read. */
export const labelPrices = async (): Promise<(desk: Pick<Desk, 'country'>) => number | null> => {
  const { readCostBook } = await import('../../numbers/costs.js')
  const { readingContext } = await import('../../numbers/sales.js')
  const now = new Date()
  const book = await readCostBook({ from: now, to: now }, await readingContext(), [])
  return (desk) => book.usualLabel(desk.country === 'GB' ? 'UK' : desk.country)
}
export const labelPrice = async (desk: Desk): Promise<number | null> => (await labelPrices())(desk)

const wayBackWords = (desk: Desk) => (OUR_FAULT.includes(desk.reason) ? 'The goods were not right: we pay.' : `Your rule says: ${desk.start.wayBack === 'US' ? 'we pay' : 'the buyer pays'}.`)

export async function approveQuestion(id: string, viewer: Viewer, context?: DeskContext): Promise<ApproveQuestion | null> {
  const read = await deskById(id, context)
  if (!read) return null
  const { desk, context: ctx } = read
  const { row, ret } = desk
  const tell = canTell({ channel: row.channel, channelReturnId: ret.channelReturnId, orderKnown: !!row.order }, 'YES')
  const name = row.buyer?.split(' ')[0] ?? 'The buyer'
  const [quote, usual, note] = await Promise.all([askLabels([desk]).then((found) => found.get(id) ?? null), labelHeld(desk) === null ? labelPrice(desk) : null, noteState(desk)])
  const test = !labelsAreReal(), noLabel = labelHeld(desk) ?? quote?.no ?? null
  const price = quote?.cents ?? usual, exact = !!quote?.cents
  const where = typeof tell === 'string' ? 'THERE' as const : 'HERE' as const
  const happens: Happens[] = [
    ...(tell === true ? [{ icon: 'open' as const, words: `${row.channelName} hears the yes`, sub: 'after 10 seconds, with Undo' }] : typeof tell === 'string' ? [{ icon: 'open' as const, words: `Say yes in ${canOf(row.channel).page}`, sub: tell }] : [{ icon: 'open' as const, words: 'Nexus notes the yes', sub: `${row.channelName} does not know this return: it was made here` }]),
    ...(noLabel === null ? [{ icon: 'label' as const, words: test ? 'Test label: no carrier takes it' : 'A label goes to the buyer', sub: test ? 'the carrier is switched off here' : `${price === null ? 'the price is not known yet' : `${exact ? 'it costs' : 'about'} ${cash({ cents: price, currency: 'EUR' })}`}, ${desk.start.wayBack === 'US' ? 'we pay' : 'it comes off the money'}` }] : []),
    { icon: 'mail', words: note.mode === 'SEND' ? `${name} gets one message` : note.mode === 'COPY' ? 'Copy the message' : 'No message from Nexus', sub: note.mode === 'SEND' ? `in ${languageName(note.language)}` : note.words },
  ]
  return {
    returnId: id, where, held: viewer.can('returns.process') ? approveHeld(desk) : RIGHT, why: whyNotByItself({ rule: desk.rule, days: desk.days, reason: desk.reason, paidCents: row.paid?.cents ?? null, canTell: tell ?? true }),
    wayBack: { by: desk.start.wayBack, words: wayBackWords(desk), cents: price }, label: { held: noLabel, test, cents: quote?.cents ?? null },
    keep: { held: row.channel === 'EBAY' ? 'Offer this on eBay: the buyer must say yes there.' : canOf(row.channel).pay !== true ? `Do this in ${canOf(row.channel).page}.` : null, suggestCents: row.paid && ctx.book.base(row.channel).keepItMaxCents >= row.paid.cents ? row.paid.cents : null },
    page: typeof tell === 'string' ? payPage(desk) : null, happens,
  }
}

const audit = (tx: Prisma.TransactionClient, who: ReturnWho, returnId: string, action: string, after: Record<string, unknown>, before: Record<string, unknown> = {}) => tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: returnId, action, before: before as Prisma.InputJsonValue, after: after as Prisma.InputJsonValue } })
const lock = (tx: Prisma.TransactionClient, id: string) => tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${id} FOR UPDATE`

/** The note that goes with a decision, or null when none can go. `posted`: the goods left the buyer already, so nobody is asked to send them. */
export async function noteFor(desk: Desk, context: DeskContext, kind: ReturnTextKind, { posted, ...asked }: Pick<NoteFacts, 'reason' | 'size' | 'pays' | 'leaves'> & { posted?: boolean }, label: boolean): Promise<StepPayload['note']> {
  const state = await noteState(desk)
  if (state.mode !== 'SEND') return null
  const facts: NoteFacts = { order: await numberInNote(desk), ...asked, ...(asked.reason ? { reason: refusalIn(asked.reason, state.language) } : {}), ...(posted ? { pays: null } : { to: await returnAddressFor(desk.country ?? '') }) }
  const text = noteText(kind, state.language, context.book, desk, facts)
  // eBay refuses links to other sites; its label stands on eBay.
  return { text, language: state.language, ...(label && desk.row.channel !== 'EBAY' ? { withLabel: noteText(kind, state.language, context.book, desk, { ...facts, labelUrl: '{label}' }) } : {}) }
}

export interface ApproveBody { label?: boolean; /** The price of the label that the question named. */ labelCents?: number; wayBack?: 'US' | 'BUYER'; note?: boolean; /** "I have done it" on the page of the channel. */ done?: boolean; keep?: { cents: number } }
/** POST /api/returns/desk/:id/approve */
export async function approve(id: string, body: ApproveBody, who: ReturnWho, options: { context?: DeskContext; by?: 'RULE' } = {}): Promise<Answer> {
  const read = await deskById(id, options.context)
  if (!read) return NOT_HERE
  const { desk, context } = read
  const held = approveHeld(desk)
  if (held) return no('HELD', held)
  const { row, ret } = desk
  const tell = canTell({ channel: row.channel, channelReturnId: ret.channelReturnId, orderKnown: !!row.order }, 'YES')
  if (body.keep) {
    if (row.channel === 'EBAY' || canOf(row.channel).pay !== true) return no('THERE', `Do this in ${canOf(row.channel).page}.`)
    if (!Number.isInteger(body.keep.cents) || body.keep.cents <= 0 || (row.paid && body.keep.cents > row.paid.cents)) return no('BAD_AMOUNT', 'Say how much of the money goes back, not more than the buyer paid.', 400)
  }
  // "I have done it" on the page of the channel: only the word is noted, and no label goes out.
  const saidThere = !!body.done && typeof tell === 'string'
  const canLabel = !body.keep && !saidThere && body.label !== false && labelHeld(desk) === null, labelYes = labelYesOf(body, options.by)
  if (canLabel && body.label === true && !labelYes) return PRICE_FIRST
  const wantsLabel = canLabel && !!labelYes
  const wayBack = body.wayBack === 'US' || body.wayBack === 'BUYER' ? body.wayBack : desk.start.wayBack
  const note = body.keep || body.note === false || body.done ? null : await noteFor(desk, context, 'yes', { pays: wayBack }, wantsLabel)
  const now = new Date()
  const done = await prisma.$transaction(async (tx) => {
    await lock(tx, id)
    const { count } = await tx.return.updateMany({ where: { id, status: 'REQUESTED', authorizedAt: null, closedAt: null }, data: { status: 'AUTHORIZED', authorizedAt: now, version: { increment: 1 }, ...(body.wayBack ? { labelPaidBy: wayBack } : {}), ...(body.keep ? { buyerKeeps: true, refundCents: body.keep.cents, ...(row.paid ? { offPercent: Math.round(100 - (body.keep.cents * 100) / row.paid.cents) } : {}) } : {}) } })
    if (!count) return null
    const step = body.done && typeof tell === 'string' ? await tx.returnChannelStep.create({ data: { returnId: id, channel: row.channel, kind: 'YES', state: 'DONE', askedBy: who.userId, doneAt: now, doneBy: who.userId ?? 'system' }, select: { id: true, kind: true, state: true } }).then((s): StepRow => ({ ...s, undoUntil: null }))
      : await addStep(tx, { returnId: id, channel: row.channel, kind: body.keep ? 'KEEP' : 'YES', tell: body.keep ? null : tell, payload: { label: wantsLabel, ...(wantsLabel && labelYes ? { labelYes } : {}), labelPaidBy: wayBack, note }, actor: who.userId, now })
    await audit(tx, who, id, body.keep ? 'approve-keep' : 'approve', { stepId: step?.id ?? null, label: wantsLabel, ...(wantsLabel && labelYes?.cents ? { labelCents: labelYes.cents } : {}), wayBack, ...(options.by ? { by: options.by } : {}), ...(body.keep ? { cents: body.keep.cents } : {}) })
    return { step }
  })
  if (!done) return no('CHANGED', 'Somebody answered this return a moment ago. Look again.')
  startStep(done.step)
  return { ok: true, body: { id, stepId: done.step?.id ?? null, undoUntil: done.step?.undoUntil ?? new Date(now.getTime() + 10_000).toISOString(), told: tell === true, words: typeof tell === 'string' && !body.done ? tell : null, page: typeof tell === 'string' && !body.done ? payPage(desk) : null } }
}

/** POST /api/returns/desk/:id/decline: with OUR reason, which the buyer reads. */
export async function decline(id: string, body: { reason?: string; note?: boolean; done?: boolean }, who: ReturnWho): Promise<Answer> {
  const read = await deskById(id)
  if (!read) return NOT_HERE
  const { desk, context } = read
  const held = declineHeld(desk)
  if (held) return no('HELD', held)
  const reason = body.reason?.trim().slice(0, 500)
  if (!reason) return no('REASON_REQUIRED', 'Write your own reason first. The buyer reads it. Nothing was sent.', 400)
  const { row, ret } = desk
  const tell = canTell({ channel: row.channel, channelReturnId: ret.channelReturnId, orderKnown: !!row.order }, 'NO')
  const note = body.note === false || body.done ? null : await noteFor(desk, context, 'no', { reason }, false)
  const now = new Date()
  const done = await prisma.$transaction(async (tx) => {
    await lock(tx, id)
    const { count } = await tx.return.updateMany({ where: { id, status: 'REQUESTED', authorizedAt: null, closedAt: null, refunds: { none: { channelStatus: { in: ['PENDING', 'POSTED', 'MANUAL_REQUIRED', 'UNKNOWN'] } } } }, data: { status: 'REJECTED', version: { increment: 1 } } })
    if (!count) return null
    const step = await addStep(tx, { returnId: id, channel: row.channel, kind: 'NO', tell: body.done ? null : tell, payload: { reason, late: desk.days ? !desk.days.inTime : false, note }, actor: who.userId, now })
    await audit(tx, who, id, 'decline', { reason, stepId: step?.id ?? null })
    return { step }
  })
  if (!done) return no('CHANGED', 'Somebody answered this return a moment ago, or money went back. Look again.')
  startStep(done.step)
  return { ok: true, body: { id, stepId: done.step?.id ?? null, undoUntil: done.step?.undoUntil ?? new Date(now.getTime() + 10_000).toISOString(), told: tell === true, words: typeof tell === 'string' && !body.done ? tell : null, page: typeof tell === 'string' && !body.done ? payPage(desk) : null } }
}

/** Undo of yes and no, while nothing left. */
export async function undoDecision(id: string, stepId: string | null, who: ReturnWho): Promise<Answer> {
  // The yes of a swap goes back with its swap: else the piece stays kept for a buyer who has no answer.
  const { undoSwapStep } = await import('./swap.js')
  const withSwap = await undoSwapStep(id, stepId, who)
  if (withSwap) return withSwap
  return prisma.$transaction(async (tx) => {
    await lock(tx, id)
    const ret = await tx.return.findUnique({ where: { id }, select: { status: true, buyerKeeps: true, inTransitAt: true, receivedAt: true, returnLabelUrl: true, refunds: { select: { id: true } }, swaps: { where: { state: { in: ['KEPT', 'SENT'] } }, select: { id: true } }, channelSteps: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, state: true, payload: true, doneAt: true, doneBy: true } } } })
    if (!ret) return NOT_HERE
    if (ret.swaps.length) return no('HELD', 'A new size is kept for this buyer. Stop the swap first.')
    if (!['AUTHORIZED', 'REJECTED'].includes(ret.status) || ret.inTransitAt || ret.receivedAt || ret.refunds.length || ret.returnLabelUrl) return no('TOO_LATE', 'This return went on already. It cannot be taken back.')
    const last = ret.channelSteps[0]
    if (last && stepId && last.id !== stepId) return no('CHANGED', 'Somebody changed this return a moment ago. Look again.')
    // "I have said yes" was only noted here, a moment ago, and nothing went out with it: the note goes back too (Undo stands 10 seconds).
    const justNoted = last?.state === 'DONE' && !!last.doneBy && last.payload === null && !!last.doneAt && Date.now() - last.doneAt.getTime() < UNDO_MS + 2_000
    if (last && justNoted) await tx.returnChannelStep.update({ where: { id: last.id }, data: { state: 'TAKEN_BACK' } })
    else if (last && !['TAKEN_BACK'].includes(last.state) && !(await takeBack(tx, last.id))) return no('TOO_LATE', 'The channel has heard it already. It cannot be taken back.')
    await tx.return.update({ where: { id }, data: { status: 'REQUESTED', authorizedAt: null, ...(ret.buyerKeeps ? { buyerKeeps: false, offPercent: null, refundCents: null } : {}), version: { increment: 1 } } })
    await audit(tx, who, id, 'decision-undo', { from: ret.status })
    return { ok: true, body: { id } } as Answer
  })
}
export async function sayDone(id: string, stepId: string, who: ReturnWho): Promise<Answer> {
  return await doneByHand(stepId, id, who.userId) ? { ok: true, body: { id, stepId } } : no('CHANGED', 'This was done already. Look again.')
}

/** The buyer posted it (they wrote it, or sent a number): the way back begins, and a swap may leave. */
export async function markPosted(id: string, body: { tracking?: string; carrier?: string }, who: ReturnWho): Promise<Answer> {
  const now = new Date()
  const answer = await prisma.$transaction(async (tx) => {
    await lock(tx, id)
    const ret = await tx.return.findUnique({ where: { id }, select: { status: true, isFbaReturn: true, inTransitAt: true, receivedAt: true, authorizedAt: true, returnTrackingNumber: true, returnLabelCarrier: true } })
    if (!ret) return NOT_HERE
    if (ret.isFbaReturn) return no('HELD', 'Amazon does this return.')
    if (ret.receivedAt) return no('HELD', 'The parcel is here already.')
    const [tracking, carrier] = [body.tracking?.trim().slice(0, 80) || null, body.carrier?.trim().slice(0, 40) || null]
    await tx.return.update({ where: { id }, data: { status: statusAfterGoods(ret.status, 'IN_TRANSIT'), inTransitAt: ret.inTransitAt ?? now, authorizedAt: ret.authorizedAt ?? now, ...(tracking ? { returnTrackingNumber: tracking } : {}), ...(carrier ? { returnLabelCarrier: carrier } : {}), version: { increment: 1 } } })
    await audit(tx, who, id, 'posted', { tracking, carrier })
    return { ok: true, body: { id } } as Answer
  })
  if (answer.ok) { const { swapMoves } = await import('./swap.js'); await swapMoves(id, who.userId) }
  return answer
}

/** Closed without a payment: the buyer never sent it, or the money is refused for a reason. It leaves To do. */
export async function closeReturn(id: string, body: { why?: string }, who: ReturnWho): Promise<Answer> {
  const why = body.why?.trim().slice(0, 300)
  if (!why) return no('REASON_REQUIRED', 'Say why no money goes back. The team reads it later.', 400)
  return prisma.$transaction(async (tx) => {
    await lock(tx, id)
    const ret = await tx.return.findUnique({ where: { id }, select: { status: true, receivedAt: true, inspectedAt: true, isFbaReturn: true, closedAt: true, refunds: { where: { channelStatus: { in: ['PENDING', 'POSTED', 'MANUAL_REQUIRED', 'UNKNOWN'] } }, select: { channelStatus: true } }, swaps: { where: { state: { in: ['KEPT', 'SENT'] } }, select: { id: true } } } })
    if (!ret) return NOT_HERE
    if (ret.isFbaReturn) return no('HELD', 'Amazon does this return.')
    if (ret.closedAt) return no('CHANGED', 'This return is closed already.')
    if (ret.refunds.length) return no('HELD', ret.refunds.some((r) => r.channelStatus === 'POSTED') ? 'The money went back already.' : 'A payment is open. Compare it, or say that it is paid, first.')
    if (ret.swaps.length) return no('HELD', 'Another size is kept for this buyer. Stop the swap first.')
    // Nothing came: REJECTED, so that no number of Insights says that these pieces came back.
    const nothingCame = !ret.receivedAt && !ret.inspectedAt && ['REQUESTED', 'AUTHORIZED', 'IN_TRANSIT'].includes(ret.status)
    await tx.return.update({ where: { id }, data: { closedAt: new Date(), closedBy: who.userId, closedWhy: why, ...(nothingCame ? { status: 'REJECTED' } : {}), version: { increment: 1 } } })
    await audit(tx, who, id, 'close', { why }, { status: ret.status })
    return { ok: true, body: { id } } as Answer
  })
}
export async function reopenReturn(id: string, who: ReturnWho): Promise<Answer> {
  return prisma.$transaction(async (tx) => {
    const ret = await tx.return.findFirst({ where: { id, closedAt: { not: null } }, select: { status: true, authorizedAt: true, inTransitAt: true, receivedAt: true, inspectedAt: true, items: { select: { orderItemId: true, quantity: true } } } })
    // Nothing had come, so its pieces were free again. When they are in another return by now, this one would count them two times.
    if (ret?.status === 'REJECTED') {
      const lines = ret.items.flatMap((i) => i.orderItemId ?? [])
      const [sold, taken] = await Promise.all([
        tx.orderItem.findMany({ where: { id: { in: lines } }, select: { id: true, quantity: true } }),
        tx.returnItem.findMany({ where: { orderItemId: { in: lines }, returnId: { not: id }, return: { status: { not: 'REJECTED' } } }, select: { orderItemId: true, quantity: true, return: { select: { rmaNumber: true } } } }),
      ])
      const full = sold.find((l) => { const of = (rows: Array<{ orderItemId: string | null; quantity: number }>) => rows.filter((i) => i.orderItemId === l.id).reduce((n, i) => n + i.quantity, 0); return of(taken) + of(ret.items) > l.quantity })
      if (full) { const number = taken.find((t) => t.orderItemId === full.id)?.return.rmaNumber; return no('IN_ANOTHER', `Its pieces are in another return already${number ? `: ${number}` : ''}. Go on there.`) }
    }
    const status = ret?.status !== 'REJECTED' ? ret?.status : ret.inspectedAt ? 'INSPECTING' : ret.receivedAt ? 'RECEIVED' : ret.inTransitAt ? 'IN_TRANSIT' : ret.authorizedAt ? 'AUTHORIZED' : 'REQUESTED'
    const { count } = await tx.return.updateMany({ where: { id, closedAt: { not: null } }, data: { status, closedAt: null, closedBy: null, closedWhy: null, version: { increment: 1 } } })
    if (!count) return no('CHANGED', 'This return is open already.')
    await audit(tx, who, id, 'reopen', {})
    return { ok: true, body: { id } } as Answer
  })
}

/** Another reason than the one of the channel: every number of "Why they come back" follows. null = the channel's word again. */
export async function setReason(id: string, reasonId: unknown, who: ReturnWho): Promise<Answer> {
  if (reasonId !== null && !(typeof reasonId === 'string' && reasonId in REASONS)) return no('BAD_INPUT', 'Choose a reason of the list.', 400)
  return prisma.$transaction(async (tx) => {
    const ret = await tx.return.findUnique({ where: { id }, select: { reasonId: true } })
    if (!ret) return NOT_HERE
    await tx.return.update({ where: { id }, data: { reasonId, version: { increment: 1 } } })
    await audit(tx, who, id, 'reason', { reasonId }, { reasonId: ret.reasonId })
    return { ok: true, body: { id, reasonId, undo: ret.reasonId } } as Answer
  })
}

export async function addNote(id: string, text: unknown, who: ReturnWho): Promise<Answer> {
  const body = typeof text === 'string' ? text.trim().slice(0, 2_000) : ''
  if (!body) return no('BAD_INPUT', 'Write the note first.', 400)
  if (!(await prisma.return.count({ where: { id } }))) return NOT_HERE
  const row = await prisma.returnNote.create({ data: { returnId: id, body, authorUserId: who.userId }, select: { id: true, createdAt: true } })
  return { ok: true, body: { id: row.id, at: row.createdAt.toISOString() } }
}
/** A note goes, or comes back (Undo). */
export async function dropNote(returnId: string, noteId: string, back: boolean): Promise<Answer> {
  const { count } = await prisma.returnNote.updateMany({ where: { id: noteId, returnId, deletedAt: back ? { not: null } : null }, data: { deletedAt: back ? null : new Date() } })
  return count ? { ok: true, body: { id: noteId } } : no('NOT_FOUND', 'This note is not here.', 404)
}
