/**
 * Returns — the ONE window of a return: what to do next, every action (a grey one says why), the way of the goods, the money line
 * by line, label, papers, claims, the buyer, notes; and "What happened, and who did it". READ ONLY.
 */
import { canOf, gradeName, ODDS, placeOf, REASONS, type OddId, type ReasonId, type ReturnEvent, type ReturnWindow, type Tone, type WindowActId } from '@nexus/shared/returns'
import { orderOnChannel, sellerCentral } from '@nexus/shared/channel-links'
import prisma from '../../../db.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { logger } from '../../../utils/logger.js'
import { withdrawalHeld } from '../../return-comms/withdrawal-form.js'
import { userNames } from '../../supply/inbound-user-names.js'
import { labelIsTest } from '../return-facts.js'
import { restOf as restPaidOf, restOfId, type RestPaid } from '../rest-of-refund.js'
import { channelLabel } from '../../pim/matrix-cells.js'
import { stepWords } from './channel-steps.js'
import { checkHeld } from './check.js'
import { forEyes } from './claims.js'
import { claimState } from './claims-count.js'
import { claimTitle } from './claim-texts.js'
import { returnCosts } from './costs.js'
import { approveHeld, declineHeld, labelHeld } from './decide.js'
import { englishSoon } from './english.js'
import { carrierOf, deskById, type Desk } from './facts.js'
import { NO_REFUND_RIGHT, payHeld, payPage, restOf } from './pay.js'
import { forViewer } from './read.js'
import { cash, dayWords, isOdd } from './steps.js'
import { swapHeld } from './swap.js'

const RIGHT = 'You need the right: work on returns.'
const HERE = ['arrived', 'graded', 'in_stock', 'written_off']
const JUDGED = ['graded', 'in_stock', 'written_off']

/** "Answer by today 16:40, 7 h left", and what happens then. */
export function nextOf({ row, facts }: Pick<Desk, 'row' | 'facts'>): ReturnWindow['next'] {
  const name = row.buyer?.split(' ')[0] ?? 'The buyer'
  const clock = row.clock
  const by = clock ? ` by ${clock.words.replace(/^(Today|Tomorrow|Yesterday)/, (w) => w.toLowerCase())}` : ''
  const left = clock && !clock.closed && !/late$/.test(clock.left) ? `, ${clock.left}` : clock && /late$/.test(clock.left) ? `: ${clock.left}` : ''
  const then = clock ? ` ${clock.then}.` : ''
  const tone = (clock?.tone === 'danger' ? 'danger' : 'warning') as Tone
  const say = (t: Tone, title: string, words: string) => ({ tone: t, title, words: words.trim() })
  switch (row.step) {
    case 'answer': return facts.wants ? say(tone, `${name} wants size ${facts.wants}${row.pieces[0]?.size ? `, not ${row.pieces[0].size}` : ''}`, `${row.reason.words}.${clock ? ` Answer${by}${left}.` : ''}${then}`) : say(tone, clock ? `Answer${by}${left}` : `${name} waits for your answer`, `${row.reason.words}.${then}${canOf(row.channel).yes === true ? '' : ` ${canOf(row.channel).yes as string}`}`)
    case 'way': return say('info', facts.goods === 'on_the_way' ? 'Nothing to do now' : `${name} must send it`, `${row.goods.words}${row.goods.sub ? `: ${row.goods.sub}` : ''}.${facts.swap ? ` ${row.money.words}${row.money.sub ? `, ${row.money.sub}` : ''}.` : ''}`)
    case 'check': return say(tone, 'It is here. Check it', `${row.goods.sub ? `${row.goods.sub}.` : ''}${then} A photo from now is your proof.`)
    case 'pay': return say(tone, `${facts.toPay ? `Pay ${cash(facts.toPay)} back` : 'Pay the money back'}${by}${left}`, `${facts.buyerKeeps ? 'The buyer keeps the goods.' : `${row.goods.words}${row.goods.sub ? `: ${row.goods.sub}` : ''}.`}${then}`)
    case 'look': if (facts.swap?.asks) return say('warning', `The buyer got ${cash(facts.swap.asks)} back on this order on ${facts.swap.asks.on}`, `Does size ${facts.swap.toSize} still go out? Nexus does not know what the money was for, so ${facts.swap.toSize} waits until you say it.`)
      return row.money.tone === 'danger' ? say('danger', facts.money === 'unknown' ? `We do not know if ${row.channelName} paid` : facts.money === 'failed' ? 'The money did not arrive' : row.money.words, `${row.money.sub ? `${row.money.sub[0].toUpperCase()}${row.money.sub.slice(1)}.` : ''}${facts.money === 'unknown' ? ' Compare first, so that nobody pays two times.' : ''}${then}`) : say('danger', row.goods.words, `${row.goods.sub ? `${row.goods.sub[0].toUpperCase()}${row.goods.sub.slice(1)}.` : ''}${then}`)
    case 'amazon': return say('neutral', 'Amazon does this return', 'Amazon ships this order. It checks the goods and pays the buyer. Money that is missing comes to Claims by itself.')
    default: return say(row.money.tone === 'success' ? 'success' : 'neutral', facts.closed ? 'This return is closed' : 'Done', `${row.goods.words}. ${row.money.words}${row.money.sub ? `: ${row.money.sub}` : ''}.`)
  }
}

function actsOf(desk: Desk, viewer: Viewer): ReturnWindow['acts'] {
  const { row, facts } = desk
  const can = canOf(row.channel)
  const mine = (held: string | null) => (viewer.can('returns.process') ? held : RIGHT)
  const amazon = row.ships === 'AMAZON' ? 'Amazon does this return. Nobody can change it here.' : null
  const act = (label: string, held: string | null) => ({ label, held })
  const checked = JUDGED.includes(facts.goods)
  const all: Record<WindowActId, { label: string; held: string | null }> = {
    approve: act('Approve', mine(amazon ?? approveHeld(desk))), decline: act('Decline', mine(amazon ?? declineHeld(desk))),
    label: act(desk.ret.returnLabelUrl ? 'Label' : 'Send label', mine(amazon ?? (desk.ret.returnLabelUrl ? null : labelHeld(desk)))),
    check: act(checked ? 'Check again' : 'Check in', mine(amazon ?? (facts.closed ? 'This return is closed. Open it again first.' : checkHeld(desk)))),
    // A payment on the channel's own page needs the same right: it says that money went.
    pay: act(can.pay === true ? 'Pay back' : `Pay in ${can.page}`, amazon ?? (viewer.can('orders.refund') ? payHeld(desk) : NO_REFUND_RIGHT)),
    swap: act('Swap the size', mine(amazon ?? swapHeld(desk))),
    claim: act('Make a claim', mine(HERE.includes(facts.goods) || amazon || row.goods.code === 'lost' ? null : 'Nothing to claim yet: the goods are not here.')),
    write: act('Write to buyer', !row.order ? 'There is no order, so nobody to write to.' : viewer.can('messages.view') ? null : 'You need the right: read the messages.'),
    close: act(facts.closed ? 'Open it again' : 'Close without money', mine(amazon ?? (facts.closed ? null : ['open', 'failed'].includes(facts.money) ? null : facts.money === 'paid' ? 'The money went back already.' : facts.money === 'swapped' ? 'Stop the swap first.' : facts.money === 'none' ? 'Nothing is open here.' : 'A payment is open. Finish it first.'))),
  }
  return all
}

/** Asked, Label, Here, Checked, where it went. */
function wayOf(desk: Desk): ReturnWindow['way'] {
  const { ret, facts, row } = desk
  const iso = (at: Date | null | undefined) => at?.toISOString() ?? null
  const asked = { id: 'asked', name: 'Asked', at: row.askedAt, sub: null, done: true }
  if (ret.buyerKeeps) return [asked, { id: 'yes', name: 'Yes', at: iso(ret.authorizedAt), sub: 'the buyer keeps it', done: true }]
  if (facts.goods === 'none') return [asked, { id: 'no', name: 'Not taken back', at: null, sub: null, done: true }]
  const here = HERE.includes(facts.goods)
  const checked = JUDGED.includes(facts.goods)
  const posted = here || facts.goods === 'on_the_way'
  const place = placeOf(row.pieces.find((p) => p.place)?.place)
  const amazon = row.ships === 'AMAZON'
  return [
    asked,
    { id: 'yes', name: ret.returnLabelGeneratedAt && !labelIsTest(ret) ? 'Label' : 'Yes', at: iso(ret.returnLabelGeneratedAt ?? ret.authorizedAt), sub: facts.goods === 'requested' ? 'after your yes' : null, done: facts.goods !== 'requested' },
    { id: 'here', name: here ? 'Here' : 'On the way', at: iso(here ? ret.receivedAt : ret.lastScanAt ?? ret.inTransitAt), sub: here || !posted ? null : carrierOf(ret), done: here },
    { id: 'checked', name: 'Checked', at: iso(ret.inspectedAt), sub: amazon ? 'by Amazon' : checked ? (isOdd(facts) ? 'not right' : gradeName(row.pieces[0]?.grade)?.toLowerCase() ?? null) : null, done: checked },
    { id: 'place', name: checked && place ? place.done : 'Goes to', at: iso(ret.restockedAt ?? ret.scrappedAt), sub: null, done: facts.goods === 'in_stock' || facts.goods === 'written_off' || (checked && !!place && place.id !== 'SELLABLE') },
  ]
}

function moneyOf(desk: Desk, rest: readonly RestPaid[], timeZone: string): Pick<ReturnWindow['money'], 'lines' | 'total' | 'more' | 'note'> {
  const { row, facts, amount, start, left } = desk
  const currency = row.paid?.currency ?? row.back?.currency ?? desk.ret.currencyCode
  const money = (cents: number) => cash({ cents, currency })
  const lines: ReturnWindow['money']['lines'] = [{ words: 'The buyer paid for these pieces', amount: row.paid ? cash(row.paid) : 'Not known' }]
  if (left && left.paidCents !== row.paid?.cents) lines.push({ words: 'The whole order', amount: money(left.paidCents) })
  if (left) lines.push({ words: 'Paid back on this order', amount: facts.money === 'unknown' ? 'Not known' : money(left.refundedCents) })
  const paid = facts.money === 'paid'
  const waits = ['open', 'failed', 'to_be_paid', 'unknown'].includes(facts.money) && !facts.closed && row.ships === 'US'
  if (waits) {
    if (amount.offCents) lines.push({ words: start.offPercent === null ? 'Off for wear, by each grade' : `Off for wear, ${start.offPercent} %`, amount: `−${money(amount.offCents)}` })
    if (start.paidThereCents) lines.push({ words: `Went back already, says ${row.channelName}`, amount: `−${money(start.paidThereCents)}` })
    if (amount.firstShippingCents) lines.push({ words: 'With the first shipping', amount: money(amount.firstShippingCents) })
    if (amount.feeCents) lines.push({ words: `Fee, ${start.feePercent} %`, amount: `−${money(amount.feeCents)}` })
    lines.push({ words: 'Way back', amount: amount.wayBackCents ? `−${money(amount.wayBackCents)}` : start.wayBack === 'US' ? 'we pay' : 'the buyer pays' })
  }
  const page = canOf(row.channel).page
  // Paid later on the page of the channel: a payment of its own day (returns/rest-of-refund.ts).
  for (const r of rest) lines.push({ words: `More, paid on ${channelLabel(r.channel)} on ${dayWords(r.at, timeZone)}`, amount: cash({ cents: r.amountCents, currency: r.currencyCode }) })
  const more = row.ships === 'US' ? restOf(desk) : null
  const there = more ? payPage(desk) : null
  return {
    lines, more: more && { words: `${cash(more)} is left. Pay it ${page === 'Seller Central' ? 'in Seller Central' : `on ${page}`}${row.channel === 'SHOPIFY' ? ', it comes back here by itself' : ''}.`, page: there && { url: there.url, words: there.words } },
    total: waits ? { words: JUDGED.includes(facts.goods) || facts.buyerKeeps ? 'To pay now' : 'To pay after the check', amount: facts.toPay ? cash(facts.toPay) : amount.cents === null ? 'Not known' : money(amount.cents) } : paid && row.back ? { words: 'Paid back', amount: cash(row.back) } : null,
    note: row.ships === 'AMAZON' ? 'Amazon pays its buyer itself.' : facts.notProven ? `You said that it is paid, but the money list of ${row.channelName} does not show it.` : row.channel === 'AMAZON' ? '“Paid back” is proven when Amazon’s money list shows it. Until then it says “You said: paid”.' : row.channel === 'ETSY' ? 'You say it here, when you paid on Etsy.' : `“Paid back” stands here only when ${page} says yes.`,
  }
}

const OUTCOME: Record<string, { words: string; tone: Tone }> = {
  POSTED: { words: 'paid', tone: 'success' }, PENDING: { words: 'asked, no answer yet', tone: 'warning' }, UNKNOWN: { words: 'asked, no clear answer came', tone: 'danger' }, FAILED: { words: 'refused', tone: 'danger' },
  MANUAL_REQUIRED: { words: 'to be paid by a person', tone: 'warning' }, NOT_IMPLEMENTED: { words: 'to be paid by a person', tone: 'warning' },
}
const HOW_WORDS: Record<string, string> = { PERSON: 'A person said so', PERSON_SURE: 'A person said so, two times' }

const quiet = async <T,>(what: string, notRead: string[], work: Promise<T>): Promise<T | null> => { try { return await work } catch (error) { notRead.push(what); logger.warn('returns: a part of the window could not be read', { what, error: error instanceof Error ? error.message : String(error) }); return null } }

/** GET /api/returns/desk/:id */
export async function returnWindow(id: string, viewer: Viewer): Promise<ReturnWindow | null> {
  // The rest of a refund is money of the first return: its address leads there.
  const first = restOfId((await prisma.return.findUnique({ where: { id }, select: { channelData: true } })) ?? {})
  if (first && first !== id) return returnWindow(first, viewer)
  const read = await deskById(id)
  if (!read) return null
  const { desk, context } = read
  const { ret, row } = desk
  englishSoon([desk])
  const { timeZone } = context.ctx.place
  const notRead: string[] = []
  const customerId = ret.order?.customerId ?? null
  // Amazon hides who the buyer is: two orders of one name are no proof of one person.
  const knownBuyer = !!customerId && row.channel !== 'AMAZON'
  const [thread, orders, returns, claims, notes, steps, refunds, invoice, swapOrder, costs, rest] = await Promise.all([
    row.order && viewer.can('messages.view') ? quiet('the chat', notRead, prisma.buyerThread.findFirst({ where: { orderId: row.order.id, deletedAt: null }, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }], select: { id: true, _count: { select: { messages: true } } } })) : null,
    knownBuyer ? quiet('the buyer', notRead, prisma.order.count({ where: { customerId, deletedAt: null, status: { not: 'CANCELLED' }, replacesReturnId: null } })) : null,
    knownBuyer ? quiet('the buyer', notRead, prisma.return.count({ where: { order: { customerId }, status: { not: 'REJECTED' } } })) : null,
    quiet('the claims', notRead, prisma.returnClaim.findMany({ where: { OR: [{ returnId: id }, ...(row.order ? [{ orderId: row.order.id }] : [])] }, orderBy: { createdAt: 'desc' } })),
    prisma.returnNote.findMany({ where: { returnId: id, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.returnChannelStep.findMany({ where: { returnId: id, state: { not: 'TAKEN_BACK' } }, orderBy: { createdAt: 'desc' }, take: 10 }),
    prisma.refund.findMany({ where: { returnId: id }, orderBy: { createdAt: 'desc' }, include: { creditNote: { select: { creditNoteNumber: true } }, attempts: { orderBy: { attemptedAt: 'desc' }, select: { outcome: true, attemptedAt: true, errorMessage: true } } } }),
    row.order ? prisma.fiscalInvoice.count({ where: { orderId: row.order.id } }) : 0,
    ret.swaps[0]?.newOrderId ? prisma.order.findFirst({ where: { id: ret.swaps[0].newOrderId }, select: { id: true, channelOrderId: true, status: true } }) : null,
    viewer.seesMoney ? quiet('the costs', notRead, returnCosts([desk], context)) : null, quiet('the money that came later', notRead, restPaidOf([id])),
  ])
  const names = await userNames([...notes.map((n) => n.authorUserId), ...refunds.flatMap((r) => [r.actor, r.confirmedBy])])
  const nameOf = (userId: string | null) => (userId && names.get(userId)) || null
  const creditNote = refunds.find((r) => r.creditNote)?.creditNote?.creditNoteNumber ?? null
  const swap = ret.swaps[0]
  const swapNow = swap && (swap.state === 'KEPT' || swap.state === 'SENT') ? swap : null
  const test = labelIsTest(ret)
  const now = context.now.getTime()
  const link = row.order ? (row.channel === 'AMAZON' ? { words: 'Open in Seller Central', url: `${sellerCentral(row.market)}/orders-v3/order/${encodeURIComponent(row.order.number)}` } : orderOnChannel({ channel: row.channel, marketplace: row.market, number: row.order.number })) : null
  return {
    readAt: context.now.toISOString(), row: forViewer(row, viewer), next: nextOf(desk), acts: actsOf(desk, viewer), way: wayOf(desk), link,
    money: {
      ...moneyOf(desk, rest?.get(id) ?? [], timeZone),
      history: refunds.map((r) => {
        const outcome = OUTCOME[r.channelStatus] ?? { words: r.channelStatus.toLowerCase(), tone: 'neutral' as Tone }
        const kind = r.kind === 'STORE_CREDIT' ? ' as store credit' : r.kind === 'EXCHANGE' ? ' as an exchange' : ''
        const by = nameOf(r.confirmedBy) ?? nameOf(r.actor)
        return { id: r.id, at: (r.channelPostedAt ?? r.createdAt).toISOString(), words: `${cash({ cents: r.amountCents, currency: r.currencyCode })}${kind}: ${outcome.words}`, sub: [HOW_WORDS[r.confirmedHow ?? ''], by && `by ${by}`, r.channelStatus === 'FAILED' || r.channelStatus === 'UNKNOWN' ? r.channelError?.slice(0, 200) : null, r.attempts.length > 1 ? `${r.attempts.length} tries` : null].filter(Boolean).join(' · ') || null, tone: outcome.tone, creditNote: r.creditNote?.creditNoteNumber ?? null, canNumber: r.channelStatus === 'POSTED' && r.kind !== 'EXCHANGE' && !r.creditNote }
      }),
    },
    label: ret.returnLabelUrl || ret.returnTrackingNumber || ret.returnLabelCarrier ? { carrier: carrierOf(ret), tracking: test ? null : ret.returnTrackingNumber, url: ret.returnLabelUrl, test, paidBy: ret.labelPaidBy as 'US' | 'BUYER' | null, costEur: test ? null : ret.labelCostCents, sentAt: ret.returnLabelEmailedAt?.toISOString() ?? null, lastScanAt: ret.lastScanAt?.toISOString() ?? null } : null,
    papers: { barcode: row.number, withdrawalHeld: withdrawalHeld(ret.order), creditNoteNeeded: invoice ? null : creditNote ? `The credit note number ${creditNote} is taken. There is no invoice for this order, so its electronic file cannot be made.` : 'There is no invoice for this order. A payment takes a credit note number all the same.' },
    guarantee: { type: (ret.returnType === 'WARRANTY' || ret.returnType === 'DEFECT' ? ret.returnType : 'STANDARD'), status: ret.warrantyStatus, result: ret.warrantyResolution, makerNumber: ret.manufacturerRef },
    swap: swapNow ? { id: swapNow.id, state: swapNow.state, asks: desk.facts.swap?.asks ? { cents: desk.facts.swap.asks.cents, words: `${cash(desk.facts.swap.asks)} went back on this order on ${desk.facts.swap.asks.on}. Does ${desk.facts.swap.toSize} still go out?` } : null, words: swapNow.state === 'SENT' ? `Size ${swapNow.toSize ?? swapNow.toSku} is in Outbound since ${swapNow.sentAt ? dayWords(swapNow.sentAt, timeZone) : 'now'}.` : `One ${swapNow.toSize ?? swapNow.toSku} is kept${ret.receivedAt || ret.inspectedAt ? `: ${swapNow.fromSize ?? 'the old one'} is here` : ret.inTransitAt ? `: ${swapNow.fromSize ?? 'the old one'} is on its way` : ` until ${dayWords(swapNow.keptUntil, timeZone)}`}.`, order: swapOrder ? { id: swapOrder.id, number: swapOrder.channelOrderId } : null, canStop: !viewer.can('returns.process') ? RIGHT : swapNow.state === 'KEPT' || !swapOrder || swapOrder.status === 'CANCELLED' ? null : `Its parcel is in Outbound. Cancel the order ${swapOrder.channelOrderId} first.` } : swap && swap.state === 'OVER' ? { id: swap.id, state: 'OVER', words: swap.sentAt ? `The ${swap.toSize ?? swap.toSku} came back too. The swap is over.` : `The swap to ${swap.toSize ?? swap.toSku} is over: the old one was not posted in time.`, order: null, canStop: 'It is over already.' } : null,
    told: steps.map((s) => { const said = stepWords(s, row.channelName); return { id: s.id, kind: s.kind, words: said.words, tone: said.tone, at: (s.doneAt ?? s.createdAt).toISOString(), undoUntil: s.state === 'WAITS' && s.sendAfter && s.sendAfter.getTime() > now ? s.sendAfter.toISOString() : null } }),
    buyer: { orders, returns, threadId: thread?.id ?? null, messages: thread?._count.messages ?? null },
    claims: (claims ?? []).map((c) => forEyes(c, viewer.seesMoney)).flatMap((c) => { const state = claimState(c, context.now); return state ? [{ id: c.id, words: `${claimTitle(c.cause)}${c.amountCents === null ? '' : ` · ${cash({ cents: c.amountCents, currency: c.currencyCode })}`}`, tone: (state === 'paid' ? 'success' : state === 'no' ? 'neutral' : state === 'send' ? 'warning' : 'info') as Tone }] : [] }),
    notes: notes.map((n) => ({ id: n.id, by: nameOf(n.authorUserId), at: n.createdAt.toISOString(), text: n.body })), ...(costs ? { cost: costs.get(id) ?? null } : viewer.seesMoney ? { cost: null } : {}), notRead: [...new Set(notRead)],
  }
}

// ── What happened ───────────────────────────────────────────────────

type Bag = Record<string, unknown>
const bag = (v: unknown): Bag => (v && typeof v === 'object' && !Array.isArray(v) ? v as Bag : {})
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
/** "3 March 2026": a line of the history can be old. */
const longDay = (at: unknown) => (typeof at === 'string' ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(at)) : 'a day nobody knows')
const KIND: Record<string, string> = { YES: 'Yes, send it back', NO: 'No', HERE: 'It is here', KEEP: 'The buyer may keep it' }

/** One step of the log in our words. Money without the right to see it: no amounts are in the log of others, so nothing is hidden here. */
export function eventWords(action: string, before: Bag, after: Bag, meta: Bag): { words: string; sub?: string | null; tone?: Tone } {
  const more = { ...meta, ...after }
  if (action.startsWith('channel-') && action !== 'channel-update' && action !== 'channel-by-hand') {
    const kind = KIND[action.slice(8).toUpperCase()] ?? action
    return more.told ? { words: more.state === 'DONE' ? `The channel heard: “${kind}”` : `The channel did not take: “${kind}”`, sub: text(more.words), tone: more.state === 'DONE' ? 'success' : 'danger' } : { words: more.label ? 'The label was made' : `“${kind}” is noted`, sub: text(more.words), tone: 'info' }
  }
  switch (action) {
    case 'create': return { words: more.source === 'swap' ? `Taken out of return ${text(more.number) ?? ''}: the other thing is swapped`.replace('  ', ' ') : more.source === 'parcel-without-paper' ? 'A parcel came without a paper' : more.source ? 'The channel told us about this return' : 'The return was made', tone: 'info' }
    case 'approve': case 'bulk-approve': case 'auto-approve': return { words: more.by === 'RULE' || action === 'auto-approve' ? 'Agreed by a rule' : 'Agreed: send it back', sub: more.label ? 'with a label' : null, tone: 'success' }
    case 'approve-keep': return { words: 'The buyer may keep the goods', tone: 'success' }
    case 'decline': case 'deny': case 'bulk-deny': return { words: 'Not taken back', sub: text(more.reason), tone: 'neutral' }
    case 'decision-undo': return { words: 'The answer was taken back', tone: 'neutral' }
    case 'posted': return { words: 'The buyer posted it', sub: text(more.tracking), tone: 'info' }
    case 'carrier-scan': return { words: 'The carrier scanned the parcel', sub: text(more.status) ?? text(more.message), tone: 'info' }
    case 'receive': case 'bulk-receive': return { words: 'The parcel is here', tone: 'info' }
    case 'check': case 'inspect': {
      const pieces = Array.isArray(more.pieces) ? more.pieces as Bag[] : Array.isArray(more.itemGrades) ? (more.itemGrades as Bag[]).map((g) => ({ grade: g.grade, place: g.disposition })) as Bag[] : []
      const words = [...new Set(pieces.map((p) => (p.odd ? ODDS[p.odd as OddId] : gradeName(text(p.grade)))).filter(Boolean))].join(', ')
      return { words: `Checked${words ? `: ${words.toLowerCase()}` : ''}`, sub: [...new Set(pieces.map((p) => placeOf(text(p.place))?.short).filter(Boolean))].join(', ') || null, tone: 'success' }
    }
    case 'check-undo': return { words: 'The check was taken back', sub: more.takenOut ? 'the pieces are out of stock again' : null, tone: 'neutral' }
    case 'restock': return { words: 'Back in stock', sub: Array.isArray(more.restockedItems) ? ((n: number) => `${n} ${n === 1 ? 'piece' : 'pieces'}`)((more.restockedItems as Array<{ qty?: number }>).reduce((n, i) => n + (i.qty ?? 0), 0)) : null, tone: 'success' }
    case 'scrap': return { words: 'Written off', tone: 'neutral' }
    case 'join-channel': return { words: 'The channel told us of this return too', sub: text(more.channelReturnId), tone: 'info' }
    case 'refund-rest': return { words: `${Number(more.amountCents) > 0 ? `${cash({ cents: Number(more.amountCents), currency: text(more.currencyCode) ?? 'EUR' })} more` : 'More'} was paid on the page of the channel`, tone: 'success' }
    case 'refund-sum': return { words: `${cash({ cents: Number(more.amountCents ?? 0), currency: text(more.currencyCode) ?? 'EUR' })} went back on this order, on the page of Shopify`, sub: 'Nexus does not know for what', tone: 'warning' }
    case 'refund-confirmed': return more.how === 'AMAZON_RECORD' ? { words: `Closed: Amazon paid ${cash({ cents: Number(more.amountCents ?? 0), currency: text(more.currencyCode) ?? 'EUR' })} on ${longDay(more.paidAt)}`, sub: 'as Amazon’s money list says', tone: 'success' } : { words: !more.how || more.how === 'PERSON' ? 'A person said: the money is paid' : 'The channel shows it: the money is paid', tone: 'success' }
    case 'refund-sure': return { words: 'Said again: the money is paid', tone: 'success' }
    case 'swap': return { words: `Swap: ${text(more.from) ?? 'the old size'} for ${text(more.to) ?? 'another size'}`, tone: 'success' }
    case 'swap-sent': return { words: `Size ${text(more.size) ?? ''} went to Outbound`.replace('  ', ' '), sub: text(more.number), tone: 'success' }
    case 'swap-goes-on': return { words: `A person said: size ${text(more.size) ?? ''} still goes out`.replace('  ', ' '), sub: Number(more.amountCents) > 0 ? `${cash({ cents: Number(more.amountCents), currency: text(more.currencyCode) ?? 'EUR' })} went back on the order` : null, tone: 'success' }
    case 'swap-stop': return { words: 'The swap was stopped', sub: more.why === 'Its parcel was cancelled' ? 'its parcel was cancelled' : null, tone: 'neutral' }
    case 'swap-back': return { words: 'The new size came back too: the money waits again', tone: 'warning' }
    case 'swap-over': return { words: 'The swap is over: the old size was not posted in time', tone: 'warning' }
    case 'close': return { words: 'Closed without money', sub: text(more.why), tone: 'neutral' }
    case 'reopen': return { words: 'Opened again', tone: 'info' }
    case 'reason': return { words: `Reason: ${REASONS[more.reasonId as ReasonId] ?? 'the word of the channel'}`, tone: 'neutral' }
    case 'match-order': return { words: 'The order was found', sub: text(more.number), tone: 'success' }
    case 'generate-return-label': return { words: more.dryRun ? 'A test label was made' : 'A label was made', sub: more.dryRun ? null : text(more.tracking), tone: 'info' }
    case 'attach-label': return { words: 'A label was attached', sub: text(more.tracking), tone: 'info' }
    case 'mark-label-emailed': return { words: 'The label was sent', tone: 'info' }
    case 'remove-label': return { words: 'The label was removed', sub: more.cancelledAtCarrier ? 'and cancelled at the carrier' : null, tone: 'neutral' }
    case 'channel-by-hand': return { words: 'Done on the page of the channel', tone: 'success' }
    case 'channel-update': return { words: 'The channel changed it', sub: text(more.to), tone: 'info' }
    case 'claim-made': return { words: 'A claim was made', tone: 'info' }
    case 'claim-sent': case 'claim-paid': case 'claim-part': case 'claim-no': case 'claim-leave': case 'claim-again': case 'claim-undo':
      return { words: `Claim: ${{ sent: 'sent', paid: 'the money came', part: 'a part came', no: 'they said no', leave: 'not claimed', again: 'asked again', undo: 'taken back' }[action.slice(6)]}`, sub: text(more.title), tone: 'info' }
    case 'upload-item-photo': return { words: 'A photo was added', tone: 'neutral' }
    case 'remove-item-photo': return { words: 'A photo was removed', tone: 'neutral' }
    case 'warranty-update': return { words: 'The guarantee case changed', tone: 'neutral' }
    case 'edit-notes': case 'edit-item': return { words: 'The return was changed', tone: 'neutral' }
    default: return action.startsWith('email-') ? { words: action === 'email-not-sent' ? 'A mail was not sent' : 'A mail went to the buyer', tone: action === 'email-not-sent' ? 'warning' : 'info' } : { words: action.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase()), tone: 'neutral' }
  }
}

/** GET /api/returns/desk/:id/history: newest first. */
export async function returnHistory(id: string): Promise<{ events: ReturnEvent[] } | null> {
  const ret = await prisma.return.findUnique({ where: { id }, select: { id: true, channel: true, requestedAt: true, createdAt: true, receivedAt: true, arrivalFrom: true, reason: true, order: { select: { customerName: true } } } })
  if (!ret) return null
  const [logs, refunds] = await Promise.all([
    prisma.auditLog.findMany({ where: { entityType: 'Return', entityId: id }, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, userId: true, action: true, before: true, after: true, metadata: true, createdAt: true } }),
    prisma.refund.findMany({ where: { returnId: id }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, amountCents: true, currencyCode: true, actor: true, createdAt: true, channelStatus: true, notes: true, attempts: { orderBy: { attemptedAt: 'desc' }, select: { id: true, outcome: true, attemptedAt: true, errorMessage: true } } } }),
  ])
  const names = await userNames([...logs.map((l) => l.userId), ...refunds.map((r) => r.actor)])
  const who = (userId: string | null) => (userId && names.get(userId)) || null
  const events: ReturnEvent[] = [
    // `refund` = the log line of a payment whose tries stand below, with their sums.
    ...logs.filter((l) => l.action !== 'refund').map((l): ReturnEvent => { const said = eventWords(l.action, bag(l.before), bag(l.after), bag(l.metadata)); return { id: l.id, at: l.createdAt.toISOString(), who: who(l.userId), words: said.words, sub: said.sub ?? null, tone: said.tone ?? 'neutral' } }),
    ...refunds.flatMap((r): ReturnEvent[] => {
      const amount = cash({ cents: r.amountCents, currency: r.currencyCode })
      if (!r.attempts.length) return [{ id: r.id, at: r.createdAt.toISOString(), who: who(r.actor), words: r.channelStatus === 'POSTED' ? `${amount} paid back` : `${amount} to be paid back`, sub: r.notes, tone: r.channelStatus === 'POSTED' ? 'success' : 'warning' }]
      // CONFIRMED has its own line in the log (refund-confirmed). SKIPPED: a person noted it, and nothing was sent from here.
      return r.attempts.filter((a) => a.outcome !== 'CONFIRMED').map((a) => ({ id: a.id, at: a.attemptedAt.toISOString(), who: who(r.actor), words: a.outcome === 'OK' ? `${amount} paid back` : a.outcome === 'UNKNOWN' ? `${amount}: no clear answer` : a.outcome === 'DRY_RUN' ? `${amount}: test only, no money left` : a.outcome === 'SKIPPED' ? `${amount}: noted here, nothing was sent` : a.outcome === 'OK_MANUAL_REQUIRED' || a.outcome === 'NOT_IMPLEMENTED' ? `${amount}: a person pays it on the channel` : `${amount}: not paid`, sub: a.errorMessage?.slice(0, 200) ?? null, tone: (a.outcome === 'OK' ? 'success' : a.outcome === 'UNKNOWN' ? 'danger' : 'warning') as Tone }))
    }),
    { id: `${id}:asked`, at: (ret.requestedAt ?? ret.createdAt).toISOString(), who: null, words: ret.channel === 'UNKNOWN' ? 'A parcel without a paper' : 'The buyer asked for the return', sub: null, tone: 'info' },
    ...(ret.receivedAt && (ret.arrivalFrom === 'CARRIER' || ret.arrivalFrom === 'CHANNEL') ? [{ id: `${id}:here`, at: ret.receivedAt.toISOString(), who: null, words: 'Delivered', sub: ret.arrivalFrom === 'CARRIER' ? 'says the carrier' : 'says the channel', tone: 'info' as Tone }] : []),
  ]
  return { events: events.sort((a, b) => b.at.localeCompare(a.at)) }
}
