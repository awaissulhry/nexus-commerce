/**
 * Returns › Scan in — "Done" in one press: the grade, the place, the stock, the claim, the channel, the swap, the money and the
 * note. What the page says before the press is made here too (`stationView`), from the same rules, so the words and the deeds agree.
 *
 * The order of the work, each part once and never after a part that failed before the money:
 *   1  the goods: they are here, every piece has a grade and a place, or what was wrong in the box (one transaction, row lock)
 *   2  the stock: New, Like new and Good with the place "Stock" go in (restockReturn: once, under its own lock); "Throw away" writes off
 *   3  the claim for what came back worn, broken or wrong      4  the channel hears "it is here" (eBay)      5  the kept size leaves
 *   6  the money, only when a person picked it AND the amount is still the one on the button      7  the note, through Messages
 *
 * A damaged piece never goes into normal stock, and no money leaves by itself for a wrong item. The press carries an
 * Idempotency-Key: the same press twice does everything once. Undo takes back grade and stock, never money.
 */
import { CHECKS, GRADES, ODDS, PLACES, canOf, gradeName, placeOf, type CheckDone, type CheckRequest, type GradeEffect, type GradeId, type Happens, type Money, type OddId, type PlaceId, type StationView, type StepId } from '@nexus/shared/returns'
import { languageName } from '@nexus/shared/message-language'
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import type { RouteLog } from '../../../lib/route-answer.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { afterStockMovementCommit, applyStockMovementInTx, InsufficientStockError, type StockMovementInput } from '../../stock-movement.service.js'
import { gradingClosed, restockReturn, scrapReturn, type ReturnWho } from '../return-actions.service.js'
import { goodsOf, moneyOf, SELLABLE_GRADES, statusAfterGoods } from '../return-facts.js'
import { offOf, workOut } from './amount.js'
import { addStep, canTell, startStep } from './channel-steps.js'
import { claimForReturn } from './claims.js'
import { returnCosts } from './costs.js'
import { no, NOT_HERE, type Answer } from './decide.js'
import { deskById, type Desk, type DeskContext } from './facts.js'
import { noteLanguage, noteState, noteText, sendNote, numberInNote } from './note.js'
import { factsToCopy, namelessWords, NO_REFUND_RIGHT, payHeld, payPage, payReturn } from './pay.js'
import { cash } from './steps.js'
import { newSizeCameBack, swapMoves } from './swap.js'
import { waitsWords } from './swap-money.js'

/** From this grade on a photo is the proof: Amazon and every claim ask for it. */
const PHOTO_FROM: readonly GradeId[] = ['GOOD', 'DAMAGED', 'UNUSABLE']
/** Undo of a check: as long as nobody worked on with it. */
const UNDO_FOR_MS = 15 * 60_000

/** Why nobody can check these goods now; null = they can. */
export function checkHeld(desk: Desk): string | null {
  const { facts, row } = desk
  if (row.ships === 'AMAZON') return 'Amazon checks this return.'
  if (!row.order) return 'Nobody knows whose parcel this is. Find the order first.'
  const closed = gradingClosed(desk.ret)
  return closed && facts.goods === 'in_stock' ? 'These goods are in stock already, so their grade no longer changes here. Is it the wrong grade? Take the piece out in Stock.' : closed?.error ?? null
}

const amountWith = (desk: Desk, percent: number): Money | null => {
  const { row, start, left } = desk
  const off = offOf(desk.reason, percent)
  const sum = workOut({ pieces: row.pieces.map((p) => ({ itemId: p.id, paidCents: p.odd ? 0 : p.paid?.cents ?? null })), offPercent: off, firstShipping: { cents: start.firstShippingCents, on: start.firstShipping }, wayBack: { cents: start.wayBackCents, by: start.wayBack }, feePercent: start.feePercent, paidThereCents: start.paidThereCents, leftCents: left ? left.leftCents + start.paidThereCents : null })
  return sum.cents === null || !row.paid ? null : { cents: sum.cents, currency: row.paid.currency }
}

/** Free pieces here now, per product, in our own warehouses. */
async function freeHere(productIds: string[]): Promise<Map<string, number>> {
  const rows = await prisma.stockLevel.findMany({ where: { productId: { in: productIds }, location: { type: 'WAREHOUSE', isActive: true } }, select: { productId: true, available: true } })
  const out = new Map<string, number>()
  for (const r of rows) out.set(r.productId, (out.get(r.productId) ?? 0) + Math.max(0, r.available))
  return out
}

type PayMode = StationView['pay']
function payMode(desk: Desk, viewer: Viewer): PayMode {
  const { facts, row } = desk
  const can = canOf(row.channel)
  const say = (mode: PayMode['mode'], words: string, held: string | null = null, picked = false): PayMode => ({ mode, picked, held, words })
  if (facts.swap?.asks) return say('SWAP', waitsWords(facts.swap.toSize, facts.swap.asks))
  if (facts.swap?.state === 'KEPT') return say('SWAP', `Size ${facts.swap.toSize} leaves${facts.swap.leaves === 'POSTED' ? ' now' : ' today'}. No money goes back.`)
  if (facts.swap) return say('SWAP', `Size ${facts.swap.toSize} is ${facts.swap.gone ? 'sent' : 'in Outbound'} already. No money goes back.`)
  if (facts.money === 'paid') return say('PAID', facts.refund?.how === 'AMAZON' ? 'Amazon paid the buyer already.' : 'The money is paid back already.')
  const held = payHeld(desk)
  if (facts.money === 'none' || facts.closed) return say('NONE', 'No money goes back.', held)
  if (can.pay !== true) return say('THERE', `${row.channelName} lets no tool pay. The amount and the reason are ready to copy.`)
  // Picked before the press only where Rules says "by itself": with "Ask me" nothing is picked, and Enter does not pay.
  return say('NOW', 'It cannot be taken back.', held ?? (viewer.can('orders.refund') ? null : NO_REFUND_RIGHT), desk.rule.payAfterCheck === 'SELF')
}

/** The buyer waits for another size, or asked for one and nobody made the swap yet. The person at the table reads it first. PURE. */
export function swapSays({ facts }: { facts: Pick<Desk['facts'], 'swap' | 'wants' | 'money'> }): StationView['swap'] {
  const { swap, wants } = facts
  if (swap) {
    const title = swap.gone ? `Size ${swap.toSize} is sent to this buyer already` : `This buyer waits for size ${swap.toSize}`
    if (swap.asks) return { title, words: waitsWords(swap.toSize, swap.asks) }
    return { title, words: swap.gone ? 'This is a swap: no money goes back.' : swap.state === 'KEPT' ? `This is a swap: one ${swap.toSize} is kept and leaves after the check. No money goes back.` : 'This is a swap: the new size is in Outbound. No money goes back.' }
  }
  return wants && (facts.money === 'open' || facts.money === 'failed') ? { title: `This buyer wants size ${wants}`, words: 'No swap is made yet. Look at the return before money goes back.' } : null
}

function goodsHappens(desk: Desk, place: PlaceId, stock: Map<string, number>, listed: string[]): Happens {
  const piece = desk.row.pieces[0]
  const here = piece.productId ? stock.get(piece.productId) ?? 0 : 0
  const count = desk.row.count
  const size = piece.size ? ` of ${piece.size}` : ''
  switch (place) {
    case 'SELLABLE': return desk.row.pieces.some((p) => !p.productId) ? { icon: 'no_stock', words: 'It cannot go into stock', sub: `${piece.sku} is not linked to a product in Nexus` } : { icon: 'stock', words: desk.row.pieces.length === 1 ? `Stock${size}: ${here} → ${here + count}` : `${count} pieces go into stock`, sub: listed.length ? `It is for sale${here === 0 ? '' : ' again'} on ${listed.length > 1 ? `${listed.slice(0, -1).join(', ')} and ${listed.at(-1)}` : listed[0]} soon` : 'It is not for sale anywhere now' }
    case 'SECOND_QUALITY': return { icon: 'shelf', words: 'Goes to second quality', sub: 'Not in the normal stock. Put its own label on it' }
    case 'REFURBISH': return { icon: 'shelf', words: 'Goes to repair', sub: 'Not in the stock' }
    case 'QUARANTINE': return { icon: 'shelf', words: 'Is set aside', sub: 'Not in the stock. Decide later' }
    case 'SCRAP': return { icon: 'no_stock', words: 'Is thrown away', sub: 'Not in the stock. Its cost is lost' }
  }
}

/** GET /api/returns/desk/:id/station */
export async function stationView(id: string, viewer: Viewer): Promise<StationView | null> {
  const read = await deskById(id)
  if (!read) return null
  const { desk, context } = read
  const { row, facts } = desk
  const productIds = row.pieces.flatMap((p) => p.productId ?? [])
  const [stock, note, notes, listings] = await Promise.all([freeHere(productIds), noteState(desk), prisma.returnNote.findMany({ where: { returnId: id, deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 3, select: { body: true } }), prisma.channelListing.findMany({ where: { productId: { in: productIds }, listingStatus: 'ACTIVE' }, select: { channel: true }, distinct: ['channel'] })])
  const { channelLabel } = await import('../../pim/matrix-cells.js')
  const listed = [...new Set(listings.map((l) => channelLabel(l.channel)))].sort()
  const pay = payMode(desk, viewer)
  const grades = context.book.grades
  const costs = viewer.seesMoney ? (await returnCosts([desk], context, { grades })).get(row.id)?.byGrade ?? null : null
  const name = row.buyer?.split(' ')[0] ?? 'the buyer'
  const nameless = namelessWords(desk)
  const channelLine: Happens = row.channel === 'EBAY' ? (canTell({ channel: 'EBAY', channelReturnId: desk.ret.channelReturnId, orderKnown: true }, 'HERE') === true ? { icon: 'clock', words: 'eBay hears: it is here', sub: 'The clock stops when the money is paid' } : { icon: 'clock', words: 'eBay does not hear it from Nexus', sub: 'It sees the scan of the carrier' }) : { icon: 'clock', words: `${row.channelName} has no “it is here”`, sub: 'We note the time and the photos' }
  const effect = (rule: { grade: GradeId; place: PlaceId; offPercent: number }, i: number): GradeEffect => {
    const toPay = pay.mode === 'NOW' || pay.mode === 'THERE' ? amountWith(desk, rule.offPercent) : null
    const off = offOf(desk.reason, rule.offPercent)
    const less = row.paid && toPay ? row.paid.cents - toPay.cents : 0
    const money: Happens = pay.mode === 'SWAP' ? { icon: 'truck', words: pay.words, sub: 'It was kept for this buyer' } : pay.mode === 'PAID' || pay.mode === 'NONE' ? { icon: 'money', words: pay.words, sub: 'Nothing to pay' }
      : { icon: pay.mode === 'THERE' ? 'open' : 'money', words: pay.mode === 'THERE' ? `Pay ${name} ${toPay ? cash(toPay) : ''} in ${canOf(row.channel).page}?` : `Pay ${name} ${toPay ? cash(toPay) : ''} back now?`, sub: `${!toPay ? 'Nexus does not know the price. Type the amount.' : off && less > 0 ? `${off} % off for wear: ${cash({ cents: less, currency: toPay.currency })}.` : 'All of it: nothing is taken off.'} ${toPay && nameless ? `${nameless} Is it the shipping? Then pay later, in the return.` : pay.words}` }
    const done = pay.mode === 'NOW' && toPay ? `Done, pay ${cash(toPay)}` : pay.mode === 'THERE' ? `Done, open ${canOf(row.channel).page}` : 'Done'
    return { grade: rule.grade, place: rule.place, offPercent: rule.offPercent, photoNeeded: PHOTO_FROM.includes(rule.grade), toPay, ...(costs ? { costEur: costs[i].total, costWords: costs[i].words } : {}), happens: [goodsHappens(desk, rule.place, stock, listed), money, channelLine], done }
  }
  const piece = row.pieces[0]
  const here = piece?.productId ? stock.get(piece.productId) ?? 0 : null
  const amazon = row.channel === 'AMAZON'
  const moneyComes = pay.mode === 'NOW'
  return {
    row, teamNotes: notes.map((n) => n.body), swap: swapSays(desk), waits: row.pieces.filter((p) => !p.grade && !p.odd).reduce((n, p) => n + p.quantity, 0), held: viewer.can('returns.process') ? checkHeld(desk) : 'You need the right: work on returns.', stock: here,
    grades: GRADES.map(({ id: grade }) => { const i = grades.findIndex((g) => g.grade === grade); return effect(grades[i], i) }), pay,
    odd: {
      happens: [
        { icon: 'no_stock', words: 'No stock, no sale', sub: `The item goes on the shelf “Set aside”.${piece && here !== null ? ` ${piece.name}${piece.size ? ` ${piece.size}` : ''} stays ${here}.` : ''}` },
        { icon: 'money', words: pay.mode === 'PAID' ? pay.words : 'No money back now', sub: amazon ? 'Amazon asks for the grade and photos in Seller Central. Both are ready to copy.' : pay.mode === 'PAID' ? 'Nothing to pay' : 'You decide it in the return' },
        ...(amazon ? [{ icon: 'claim' as const, words: 'A claim is made ready', sub: `If Amazon pays the buyer all the same, you have 60 days${row.paid ? ` to get ${cash(row.paid)} back` : ''}.` }] : []),
      ],
      done: amazon ? 'Set aside, open Seller Central' : 'Set aside',
    },
    note: { mode: note.mode, picked: note.mode === 'SEND' && desk.rule.noteOnArrival, held: viewer.can('messages.send') ? note.held : 'You need the right: write to buyers.', language: languageName(note.language), text: note.mode === 'NONE' ? null : noteText('here', note.language, context.book, desk, { order: await numberInNote(desk), moneyComes: moneyComes && facts.money !== 'paid' }), words: note.words },
  }
}

// ── Done ────────────────────────────────────────────────────────────

interface Part { itemId: string; pieces: number; grade: GradeId | null; place: PlaceId; odd: OddId | null; found: string | null; note: string | null | undefined; checks: string[] | null; scrapReason: string | null }
/** The answer of the person, for every piece, or why it is not one. PURE. */
export function readParts(desk: Pick<Desk, 'row'>, book: Pick<DeskContext['book'], 'grade'>, given: CheckRequest['pieces']): Part[] | { code: string; error: string } {
  const bad = (code: string, error: string) => ({ code, error: `${error} Nothing was saved.` })
  if (!Array.isArray(given) || !given.length) return bad('NOTHING_GRADED', 'Pick a grade first.')
  const parts: Part[] = []
  for (const g of given) {
    const piece = desk.row.pieces.find((p) => p.id === g.itemId)
    if (!piece) return bad('ITEM_NOT_FOUND', 'One of these pieces is not in the return any more. Look again.')
    const pieces = g.pieces ?? piece.quantity
    if (!Number.isInteger(pieces) || pieces < 1) return bad('BAD_QUANTITY', 'Say how many pieces.')
    const odd = g.odd ?? null
    if (odd && !(odd in ODDS)) return bad('BAD_INPUT', 'Say what was in the box.')
    const grade = g.grade ?? null
    if (!odd && !GRADES.some((x) => x.id === grade)) return bad('BAD_GRADE', 'Pick a grade from 1 to 5 for every piece.')
    // The wrong thing always waits on its own shelf.
    const place = odd ? 'QUARANTINE' : g.place ?? book.grade(grade!).place
    if (!PLACES.some((x) => x.id === place)) return bad('BAD_PLACE', 'Say where it goes.')
    if (place === 'SELLABLE' && !(SELLABLE_GRADES as readonly string[]).includes(grade ?? '')) return bad('NOT_FOR_STOCK', `${gradeName(grade)} goods do not go into the stock that is sold.`)
    parts.push({ itemId: piece.id, pieces, grade: odd ? null : grade, place, odd, found: odd ? g.foundProductId ?? null : null, note: g.note === undefined ? undefined : g.note?.trim().slice(0, 1_000) || null, checks: Array.isArray(g.checks) ? g.checks.filter((c) => CHECKS.some((x) => x.id === c)) : null, scrapReason: g.scrapReason?.trim().slice(0, 300) || null })
  }
  for (const piece of desk.row.pieces) {
    const sum = parts.filter((p) => p.itemId === piece.id).reduce((n, p) => n + p.pieces, 0)
    if (sum !== piece.quantity) return bad('PIECES', `${piece.name}${piece.size ? ` ${piece.size}` : ''}: ${piece.quantity} ${piece.quantity === 1 ? 'piece' : 'pieces'} in the return, ${sum} ${sum === 1 ? 'has' : 'have'} an answer. A piece that did not come is “Nothing”.`)
  }
  return parts
}

/** Grades and places in one step. Two pieces of one line with two grades become two lines. */
async function writeGoods(desk: Desk, parts: readonly Part[], body: CheckRequest, who: ReturnWho, now: Date): Promise<{ ok: true } | { ok: false; code: string; error: string }> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${desk.row.id} FOR UPDATE`
    const ret = await tx.return.findUniqueOrThrow({ where: { id: desk.row.id }, include: { items: true } })
    if (ret.version !== desk.ret.version) return { ok: false as const, code: 'CHANGED', error: 'Somebody changed this return a moment ago. Look again. Nothing was saved.' }
    const closed = gradingClosed(ret)
    if (closed) return { ok: false as const, ...closed }
    for (const item of ret.items) {
      const own = parts.filter((p) => p.itemId === item.id)
      for (const [i, part] of own.entries()) {
        const data = {
          quantity: part.pieces, conditionGrade: part.grade, disposition: part.place, oddKind: part.odd, foundProductId: part.found, scrapReason: part.place === 'SCRAP' ? part.scrapReason : null,
          ...(part.note !== undefined ? { notes: part.note } : {}), ...(part.checks ? { inspectionChecklist: { ...((item.inspectionChecklist as object | null) ?? {}), ...Object.fromEntries(CHECKS.map((c) => [c.id, part.checks!.includes(c.id)])) } as Prisma.InputJsonValue } : {}),
        }
        if (i === 0) await tx.returnItem.update({ where: { id: item.id }, data })
        else await tx.returnItem.create({ data: { returnId: ret.id, sku: item.sku, orderItemId: item.orderItemId, productId: item.productId, photoUrls: item.photoUrls, lotId: item.lotId, ...data } })
      }
    }
    await tx.return.update({
      where: { id: ret.id },
      data: {
        // A return that was refused or closed, and whose goods came all the same, is open again: its money must be decided.
        ...(ret.closedAt ? { closedAt: null, closedBy: null, closedWhy: null } : {}),
        status: statusAfterGoods(ret.status, 'INSPECTING'), inspectedAt: now, checkedBy: who.userId, receivedAt: ret.receivedAt ?? now, authorizedAt: ret.authorizedAt ?? now, arrivalFrom: 'US', offPercent: Number.isInteger(body.offPercent) && body.offPercent! >= 0 && body.offPercent! <= 100 ? body.offPercent : null,
        conditionGrade: parts.find((p) => p.grade)?.grade ?? null, version: { increment: 1 },
      },
    })
    await tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: ret.id, action: 'check', before: { status: ret.status }, after: { pieces: parts.map((p) => ({ itemId: p.itemId, pieces: p.pieces, grade: p.grade, place: p.place, odd: p.odd })) } as Prisma.InputJsonValue } })
    return { ok: true as const }
  })
}

/** POST /api/returns/desk/:id/check */
export async function checkReturn(id: string, body: CheckRequest, viewer: Viewer, who: ReturnWho, log: RouteLog, key: string): Promise<Answer> {
  const read = await deskById(id)
  if (!read) return NOT_HERE
  const { desk, context } = read
  const held = checkHeld(desk)
  if (held) return no('HELD', held)
  const parts = readParts(desk, context.book, body.pieces)
  if (!Array.isArray(parts)) return no(parts.code, parts.error, 400)
  if (body.pay === 'NOW') {
    // Everything that would stop the payment is asked before the first part is done.
    if (!viewer.can('orders.refund')) return no('NO_RIGHT', `${NO_REFUND_RIGHT} Nothing was saved.`, 403)
    if (canOf(desk.row.channel).pay !== true) return no('PAY_THERE', `${canOf(desk.row.channel).pay as string} Nothing was saved.`)
    if (parts.some((p) => p.odd)) return no('ODD', 'Something was wrong in the box: no money leaves by itself. Nothing was saved.')
    if (!Number.isInteger(body.expect) || body.expect! <= 0) return no('BAD_AMOUNT', 'Say the amount that the button showed. Nothing was saved.', 400)
    const holds = payHeld(desk)
    if (holds) return no('HELD', `${holds} Nothing was saved.`)
  }
  const now = new Date()
  const wrote = await writeGoods(desk, parts, body, who, now)
  if (wrote.ok === false) return no(wrote.code, wrote.error)

  const done: CheckDone['done'] = []
  const odd = parts.some((p) => p.odd)
  const words = parts.map((p) => (p.odd ? ODDS[p.odd].toLowerCase() : gradeName(p.grade)!.toLowerCase()))
  done.push({ part: 'goods', ok: true, words: `${desk.row.pieces[0]?.name ?? 'The goods'}: ${[...new Set(words)].join(', ')}.` })

  let safeToPay = true
  const toStock = parts.filter((p) => p.place === 'SELLABLE' && !p.odd)
  if (toStock.length) {
    const answer = await restockReturn(id, {}, who, log)
    const out = answer.body as { restocked?: Array<{ qty: number }>; skipped?: Array<{ sku: string; reason: string }>; error?: string }
    const back = out.restocked?.reduce((n, r) => n + r.qty, 0) ?? 0
    const missing = toStock.reduce((n, p) => n + p.pieces, 0) - back
    done.push(answer.ok && missing <= 0 ? { part: 'stock', ok: true, words: `${back} ${back === 1 ? 'piece is' : 'pieces are'} in stock again.` } : { part: 'stock', ok: false, words: answer.ok ? `${back} in stock, ${missing} not: ${out.skipped?.map((s) => s.reason).join(', ')}.` : out.error ?? 'The stock was not changed.' })
    safeToPay = answer.ok && missing <= 0
  } else if (parts.every((p) => p.place === 'SCRAP')) {
    const answer = await scrapReturn(id, who, log)
    done.push(answer.ok ? { part: 'stock', ok: true, words: 'It is written off.' } : { part: 'stock', ok: false, words: (answer.body as { error?: string }).error ?? 'It was not written off.' })
  } else done.push({ part: 'stock', ok: true, words: `Not in the stock: ${[...new Set(parts.filter((p) => p.place !== 'SELLABLE').map((p) => placeOf(p.place)!.name.toLowerCase()))].join(', ')}.` })

  const claim = await claimForReturn(id)
  if (claim.words) done.push({ part: 'claim', ok: true, words: claim.words })

  const tell = canTell({ channel: desk.row.channel, channelReturnId: desk.ret.channelReturnId, orderKnown: true }, 'HERE')
  if (tell === true && !odd) {
    const step = await prisma.$transaction((tx) => addStep(tx, { returnId: id, channel: desk.row.channel, kind: 'HERE', tell, payload: {}, actor: who.userId, now }))
    startStep(step)
    done.push({ part: 'channel', ok: true, words: `${desk.row.channelName} hears in 10 seconds that it is here.` })
  }

  if (desk.facts.swap?.state === 'KEPT') {
    const moved = odd ? null : await swapMoves(id, who.userId)
    done.push({ part: 'swap', ok: !!moved?.ok, words: moved?.words ?? (odd ? `Size ${desk.facts.swap.toSize} stays here: the wrong thing came back.` : `Size ${desk.facts.swap.toSize} is still kept.`) })
  }

  const first = desk.ret.order?.replacesReturnId
  if (first && !odd && (await newSizeCameBack(first, who))) done.push({ part: 'swap', ok: true, words: 'The new size came back too. The first return waits for its money now.' })

  let paid = false
  if (body.pay === 'NOW') {
    if (!safeToPay) done.push({ part: 'money', ok: false, words: 'No money was sent: first look at the stock. Then press Pay in the return.' })
    else {
      const answer = await payReturn(id, { expect: body.expect!, ...(Number.isInteger(body.offPercent) ? { offPercent: body.offPercent } : {}) }, who, log)
      const out = answer.body as { channelOutcome?: string; error?: string; channelMessage?: string }
      paid = answer.ok && out.channelOutcome === 'OK'
      done.push({ part: 'money', ok: paid, words: paid ? `${cash({ cents: body.expect!, currency: desk.row.paid?.currency ?? 'EUR' })} is paid back.` : out.channelOutcome === 'DRY_RUN' ? 'Test only: no money left. Refunds are switched off here.' : out.error ?? 'No money was sent.' })
    }
  }

  const fresh = await deskById(id)
  const after = fresh?.desk ?? desk
  const canCopy = desk.row.channel === 'ETSY'
  let copy: string | null = null
  if (body.sendNote) {
    const state = await noteState(after)
    const text = noteText(odd ? 'odd' : 'here', state.language, context.book, after, { order: await numberInNote(after), moneyComes: paid })
    if (canCopy) { copy = text; done.push({ part: 'note', ok: true, words: 'The note is ready to copy.' }) } else if (!viewer.can('messages.send')) done.push({ part: 'note', ok: false, words: 'No note: you need the right to write to buyers.' })
    else { const sent = await sendNote(after, text, state.language, `return-check:${id}:${key}`, who.userId); done.push({ part: 'note', ok: sent.ok, words: sent.words }) }
  }
  const there = !paid && canOf(desk.row.channel).pay !== true && ['open', 'to_be_paid'].includes(after.facts.money) ? payPage(after) : null
  if (there && !copy) copy = factsToCopy(after, after.amount, after.start.offPercent, noteLanguage(after))
  return { ok: true, body: { returnId: id, done, undoUntil: new Date(now.getTime() + 10_000).toISOString(), checkId: now.toISOString(), row: after.row, there, copy } satisfies CheckDone as unknown as Record<string, unknown> }
}

/**
 * Undo of a check: the grades go, and what the check put into stock comes out again. Money that left stays left. Refused when a
 * piece is sold already, when it went back into shared stock, or when the return was worked on since.
 */
export async function undoCheck(id: string, checkId: string, who: ReturnWho, now = new Date()): Promise<Answer> {
  const moved: Array<{ input: StockMovementInput; result: Awaited<ReturnType<typeof applyStockMovementInTx>> }> = []
  let answer: Answer
  try {
    answer = await prisma.$transaction(async (tx): Promise<Answer> => {
      await tx.$queryRaw`SELECT id FROM "Return" WHERE id = ${id} FOR UPDATE`
      const ret = await tx.return.findUnique({ where: { id }, include: { items: true, refunds: { select: { channelStatus: true } }, swaps: { select: { state: true } } } })
      if (!ret) return NOT_HERE
      if (!ret.inspectedAt || ret.inspectedAt.toISOString() !== checkId) return no('CHANGED', 'This return was checked again, or taken back already. Look again.')
      if (now.getTime() - ret.inspectedAt.getTime() > UNDO_FOR_MS) return no('TOO_LATE', goodsOf(ret) === 'in_stock' ? 'It is too late to take this back. Is a piece wrong in stock? Take it out in Stock.' : 'It is too late to take this back. Press “Check again” in the return.')
      if (ret.swaps.some((s) => s.state === 'SENT')) return no('HELD', 'The new size is in Outbound already. Look at the return.')
      if (goodsOf(ret) === 'in_stock') {
        const booked = await tx.stockMovement.groupBy({ by: ['productId', 'locationId'], where: { referenceType: 'Return', referenceId: id, reason: 'RETURN_RESTOCKED' }, _sum: { change: true } })
        const units = booked.filter((b) => (b._sum.change ?? 0) > 0)
        const own = new Set(units.map((b) => b.productId))
        if (ret.items.some((i) => i.productId && i.disposition === 'SELLABLE' && !i.oddKind && !own.has(i.productId))) return no('IN_SHARED_STOCK', 'It went back into the stock you share with another business. Nexus cannot take it out again.')
        for (const row of units) {
          const input: StockMovementInput = { productId: row.productId, ...(row.locationId ? { locationId: row.locationId } : { warehouseId: ret.restockWarehouseId ?? undefined }), change: -row._sum.change!, reason: 'RETURN_RESTOCKED', referenceType: 'Return', referenceId: id, actor: 'return-check-undo', notes: 'The check was taken back' }
          moved.push({ input, result: await applyStockMovementInTx(tx, input) })
        }
      }
      for (const item of ret.items) await tx.returnItem.update({ where: { id: item.id }, data: { conditionGrade: null, disposition: null, oddKind: null, foundProductId: null, scrapReason: null } })
      const paid = moneyOf(ret) === 'paid'
      await tx.return.update({ where: { id }, data: { status: paid ? 'REFUNDED' : 'RECEIVED', inspectedAt: null, restockedAt: null, scrappedAt: null, restockWarehouseId: null, conditionGrade: null, checkedBy: null, offPercent: null, version: { increment: 1 } } })
      // The channel does not hear it, when it has not left yet.
      await tx.returnChannelStep.updateMany({ where: { returnId: id, kind: 'HERE', state: 'WAITS' }, data: { state: 'TAKEN_BACK' } })
      await tx.auditLog.create({ data: { userId: who.userId, ip: who.ip, entityType: 'Return', entityId: id, action: 'check-undo', after: { takenOut: moved.length } } })
      return { ok: true, body: { id, words: paid ? 'Grade and stock are taken back. The money stays paid.' : 'Grade and stock are taken back.' } }
    })
  } catch (error) {
    if (error instanceof InsufficientStockError) return no('SOLD', 'One of these pieces is sold already. It stays in stock.')
    throw error
  }
  if (answer.ok) {
    for (const m of moved) await afterStockMovementCommit(m.input, m.result)
    await claimForReturn(id)
  }
  return answer
}

/** "Check again": the goods are judged already, but not in stock and not written off. A piece in stock is changed by Undo or in Stock. */
export const canCheckAgain = (step: StepId, desk: Desk): string | null => (step === 'amazon' ? 'Amazon checks this return.' : checkHeld(desk))
