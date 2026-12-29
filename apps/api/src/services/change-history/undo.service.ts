/**
 * Change history › Undo. `lookUndo` says what the press would do and what must be asked first; `runUndo` does it, through the
 * same door that made the change: prices through Pricing (floor, ceiling and "somebody was faster"), stock through the stock
 * movement (its lock; never Amazon's own stock), cells through the product sheet's save, settings through their revert, a
 * deleted product through Restore. Each Undo leaves one row (`Undo`, the id of the change), so a change goes back only once.
 * A step of the stock ADDS up, so two presses at one moment would take it back twice: there the look, the movement and the row
 * stand in one transaction under the stock lock of the product (`undoStock`). Every other door writes a value, not a step.
 *
 * When something changed since, nothing is written before a yes: the answer is the question (`changed: true`).
 */
import prisma from '../../db.js'
import { randomUUID } from 'node:crypto'
import { placeName } from '@nexus/shared/listing-readiness'
import { listEditsOf, listChangedSince, saveSizes, saveValues } from '../channel-desk/values.js'
import { channelName } from '../channel-desk/cause.js'
import { namesOf } from '../channel-desk/people.js'
import { CHANGE, changeBehind, planUndo, savePrices, undoPrices, type UndoAnswer, type Yes } from '../pricing/prices/price-change.js'
import type { ProductBulkContext } from '../products/bulk-edit.service.js'
import { applyProductBulkSave } from '../products/bulk-save.service.js'
import { restoreProducts } from '../products/deleted-products.service.js'
import { applySettingsRevert, settingsChangedSince } from '../settings/settings-revert.service.js'
import { lockProductStock } from '../stock-lock.js'
import { afterStockMovementCommit, applyStockMovementInTx, InsufficientStockError, type StockMovementInput } from '../stock-movement.service.js'
import { familyLineProducts, productOf } from '../supply/inbound-line-product.js'
import { writeSettingsAudit, type SettingsAuditKey } from '../../utils/settings-audit.js'
import { fieldName, valueWords } from './history-words.js'
import { cellFacts, cellOf, undoStates, type UndoViewer } from './undo-state.js'

export interface UndoQuestion {
  title: string
  /** Who sees it, and when. */
  sub: string
  line: { name: string; detail: string; photo: string | null; label: string; from: string | null; to: string | null; currency: string | null } | null
  notes: string[]
  /** The words of the button: "Put £49.00 back". */
  yes: string
  /** Somebody changed something since. */
  changed: boolean
}
export type UndoLook = { ok: true; asks: false } | { ok: true; asks: true; question: UndoQuestion } | { ok: false; status: 403 | 404 | 409; words: string }
export type UndoResult = { ok: true; words: string } | { ok: false; status: 403 | 404 | 409; words: string; question?: UndoQuestion }

const SIGN: Record<string, string> = { EUR: '€', GBP: '£', USD: '$' }
const money = (value: string, currency: string) => (SIGN[currency] ? `${SIGN[currency]}${value}` : `${value} ${currency}`)
const when = (at: Date) => `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' })}, ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })}`
const refuse = (status: 403 | 404 | 409, words: string) => ({ ok: false as const, status, words })
const GONE = refuse(404, 'This change is not in the history any more.')

async function read(id: string) {
  const at = id.indexOf(':'), source = id.slice(0, at), key = id.slice(at + 1)
  if (source === 'price') { const row = await prisma.priceChangeEvent.findUnique({ where: { id: key } }); return row && { source: 'price' as const, row } }
  if (source === 'stock') { const row = await prisma.stockMovement.findUnique({ where: { id: key }, include: { location: { select: { type: true, name: true } } } }); return row && { source: 'stock' as const, row } }
  if (source === 'audit') { const row = await prisma.auditLog.findUnique({ where: { id: key } }); return row && { source: 'audit' as const, row } }
  return null
}
type Found = NonNullable<Awaited<ReturnType<typeof read>>>

async function stateOf(id: string, found: Found, viewer: UndoViewer) {
  const states = await undoStates({ prices: found.source === 'price' ? [found.row] : [], moves: found.source === 'stock' ? [found.row] : [], audits: found.source === 'audit' ? [found.row] : [] }, viewer)
  return states.get(id)!
}
const refusal = (words: string | null, viewer: UndoViewer) => refuse(words?.startsWith('You do not have the right') || !viewer ? 403 : 409, words ?? 'This change has no Undo.')
const nameOfPerson = async (id: string | null, viewer: UndoViewer) => (id && id === viewer.userId ? 'You' : (await namesOf([id])).get(id ?? '') ?? 'Nexus')

async function lineOf(productId: string, place: string | null, change: { label: string; from: string | null; to: string | null; currency?: string | null }): Promise<UndoQuestion['line']> {
  const [faces, product] = await Promise.all([familyLineProducts([productId]), prisma.product.findUnique({ where: { id: productId }, select: { sku: true } })])
  const face = productOf(faces, productId)
  return { name: face.title ?? product?.sku ?? '', detail: [product?.sku, face.variant, place].filter(Boolean).join(' · '), photo: face.thumbnailUrl, currency: null, ...change }
}

const prices = (n: number) => `${n} ${n === 1 ? 'price' : 'prices'}`
/** "1 price stays as it is. RV-1 on eBay Italy: It is €99.00 now: somebody changed it after you." */
const leftWords = (left: UndoAnswer['left']) => [`${prices(left.length)} ${left.length === 1 ? 'stays as it is' : 'stay as they are'}.`, ...left.slice(0, 3).map((l) => `${l.sku} on ${l.where}: ${l.words}`), ...(left.length > 3 ? [`And ${left.length - 3} more.`] : [])].join(' ')
/** The one listing that still holds the price of this row of the price log; a product can have more than one listing in a market. */
async function listingOf(p: { productId: string; channel: string; marketplace: string; newPrice: { toNumber(): number } | null }) {
  const listings = (await prisma.channelListing.findMany({ where: { productId: p.productId, channel: p.channel, marketplace: p.marketplace }, select: { id: true, price: true } })).filter((l) => l.price?.toNumber() === p.newPrice!.toNumber())
  return listings.length === 1 ? listings[0].id : null
}

export async function lookUndo(id: string, viewer: UndoViewer): Promise<UndoLook> {
  const found = await read(id)
  if (!found) return GONE
  const state = await stateOf(id, found, viewer)
  if (!state.can) return refusal(state.words, viewer)
  if (found.source === 'price') {
    const p = found.row, from = p.newPrice!.toFixed(2), to = p.oldPrice!.toFixed(2)
    const listingId = await listingOf(p)
    const change = listingId ? await changeBehind(listingId, Math.round(p.newPrice!.toNumber() * 100), p.changedAt) : null
    return { ok: true, asks: true, question: {
      title: 'Put the old price back?', sub: `Buyers on ${placeName(p.channel, p.marketplace)} see it in a few minutes.`, changed: false, yes: `Put ${money(to, p.currency)} back`,
      line: await lineOf(p.productId, placeName(p.channel, p.marketplace), { label: 'Price', from, to, currency: p.currency }),
      notes: [`${p.ruleId ? 'A rule' : await nameOfPerson(p.actor, viewer)} changed it: ${when(p.changedAt)}. Nobody changed it again after that.`, ...(change?.follow ? ['It follows the master price again.'] : []), 'The channel can still say no. You see the answer in Activity.'],
    } }
  }
  if (found.source === 'stock') {
    const m = found.row
    const [after, newest] = await Promise.all([
      prisma.stockMovement.count({ where: { productId: m.productId, locationId: m.locationId, createdAt: { gt: m.createdAt }, change: { not: 0 } } }),
      prisma.stockMovement.findFirst({ where: { productId: m.productId, locationId: m.locationId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { balanceAfter: true } }),
    ])
    const now = newest?.balanceAfter ?? m.balanceAfter
    return { ok: true, asks: true, question: {
      title: 'Take this step of the stock back?', sub: 'All channels that sell it get the new number.', changed: after > 0, yes: `Put it to ${now - m.change}`,
      line: await lineOf(m.productId, m.location?.name ?? null, { label: 'Stock', from: String(now), to: String(now - m.change) }),
      notes: [after > 0 ? `The stock moved ${after} more ${after === 1 ? 'time' : 'times'} since then. Only this step (${m.change > 0 ? '+' : ''}${m.change}) goes back, the others stay.` : 'Nothing moved since then.'],
    } }
  }
  const a = found.row
  if (a.entityType === CHANGE) {
    const plan = await planUndo(a.entityId)
    if (!plan?.goes.length) return refuse(409, plan?.left.length ? leftWords(plan.left) : 'These prices are back already.')
    const n = plan.goes.length, follow = plan.goes.filter((l) => l.follow).length
    return { ok: true, asks: true, question: {
      title: `Put ${prices(n)} back?`, sub: `Buyers see ${n === 1 ? 'it' : 'them'} in a few minutes.`, line: null, changed: plan.left.length > 0, yes: `Put ${prices(n)} back`,
      notes: [...(plan.left.length ? [leftWords(plan.left)] : []), `${await nameOfPerson(a.userId, viewer)} changed them: ${when(a.createdAt)}.${follow ? ` ${follow === n ? (n === 1 ? 'It follows' : 'All of them follow') : `${follow} of them ${follow === 1 ? 'follows' : 'follow'}`} the master price again.` : ''}`, 'The channel can still say no. You see the answer in Activity.'],
    } }
  }
  const cell = cellOf(a)
  if (cell) {
    const fact = (await cellFacts([a.id])).get(a.id)!
    const place = cell.channel ? placeName(cell.channel, cell.marketplace) : null
    return { ok: true, asks: true, question: {
      title: 'Put the old value back?', changed: fact.sizeAfter, yes: 'Put it back', sub: place ? `It is saved for ${place}. Buyers see it after the next Publish.` : 'The shared product changes. Listings that follow it change too.',
      line: await lineOf(a.entityId, place, { label: fieldName(cell.field), from: valueWords((a.after as { value?: unknown }).value), to: valueWords(fact.before) }),
      notes: [`${await nameOfPerson(a.userId, viewer)} changed it: ${when(a.createdAt)}. ${fact.sizeAfter ? 'Another size of this product got a new value here after that. If both show one value, your Undo writes over the newer one.' : 'Nobody changed it again in the product sheet after that.'}`],
    } }
  }
  if (a.entityType === 'Settings') {
    const fields = Object.keys((a.after ?? {}) as object)
    const changed = await settingsChangedSince(a.entityId as SettingsAuditKey, a.after as Record<string, unknown> | null)
    if (changed?.length === 0 || (changed === null && a.entityId === 'notifications')) return { ok: true, asks: false }
    return { ok: true, asks: true, question: { title: 'Put the old setting back?', sub: 'Only we see it.', line: null, changed: true, yes: 'Put it back', notes: [changed ? `Somebody changed ${changed.map(fieldName).join(', ')} again after this. Your Undo writes over it.` : `Nexus does not know if somebody changed ${fields.map(fieldName).join(', ') || 'it'} again after this.`] } }
  }
  const list = listEditsOf(a)
  if (list && await listChangedSince(list)) return { ok: true, asks: true, question: { title: 'Put the old words back?', sub: 'The next sending uses them.', line: null, changed: true, yes: 'Put them back', notes: ['Somebody changed one of these words again after this. Your Undo takes that away too.'] } }
  return { ok: true, asks: false }
}

/** Takes one step of the stock back, once: whoever comes second finds the Undo of the first. */
async function undoStock(id: string, m: Extract<Found, { source: 'stock' }>['row'], actor: string | null): Promise<UndoResult> {
  const input = { productId: m.productId, variationId: m.variationId ?? undefined, locationId: m.locationId ?? undefined, change: -m.change, reason: 'MANUAL_ADJUSTMENT', referenceType: 'Undo', referenceId: m.id, notes: 'Undo in Change history', actor: actor ?? undefined } as StockMovementInput
  try {
    const result = await prisma.$transaction(async (tx) => {
      await lockProductStock(tx, [m.productId])
      if (await tx.stockMovement.count({ where: { referenceType: 'Undo', referenceId: m.id } })) return null
      const moved = await applyStockMovementInTx(tx, input)
      await tx.auditLog.create({ data: { userId: actor, entityType: 'Undo', entityId: id, action: 'undo', metadata: { words: `The stock is ${moved.movement.balanceAfter} now.` } } })
      return moved
    })
    if (!result) return refuse(409, 'Somebody took this step back a moment ago. The stock is right already.')
    await afterStockMovementCommit(input, result)
    return { ok: true, words: `The stock is ${result.movement.balanceAfter} now.` }
  } catch (error) {
    if (error instanceof InsufficientStockError) return refuse(409, 'The stock would fall under 0. Count it instead.')
    throw error
  }
}

/** `said` = the person answered the question. Without it, a change that must ask is answered with its question. */
export async function runUndo(id: string, viewer: UndoViewer & { bulk: ProductBulkContext }, said: boolean): Promise<UndoResult> {
  const look = await lookUndo(id, viewer)
  if (look.ok === false) return look
  if (look.asks === true && !said) return { ...refuse(409, look.question.title), question: look.question }
  const found = (await read(id))!
  const actor = viewer.userId
  const done = async (words: string): Promise<UndoResult> => {
    await prisma.auditLog.create({ data: { userId: actor, entityType: 'Undo', entityId: id, action: 'undo', metadata: { words } } })
    return { ok: true, words }
  }
  if (found.source === 'price') {
    const p = found.row
    const listingId = await listingOf(p)
    if (!listingId) return refuse(409, 'This product has more than one listing here with this price. Change it in Pricing.')
    // Pricing kept what the listing had: its own price, or the master price and the follow. That goes back as it was.
    const change = await changeBehind(listingId, Math.round(p.newPrice!.toNumber() * 100), p.changedAt)
    if (change) {
      const undone = await undoPrices(change.changeId, actor, new Date(), [listingId])
      if (undone?.back !== 1) return refuse(409, undone?.left[0]?.words ?? 'It is back already.')
      return done(`${money(p.oldPrice!.toFixed(2), p.currency)} goes to ${placeName(p.channel, p.marketplace)} now.`)
    }
    // The two questions about a small margin and a far number were answered: the price stood there before.
    const answer = await savePrices([{ listingId, priceCents: Math.round(p.oldPrice!.toNumber() * 100), seenCents: Math.round(p.newPrice!.toNumber() * 100) }], { by: actor, what: 'Undo', yes: ['LOW', 'COMMA'] satisfies Yes[] })
    if (answer.saved !== 1) return refuse(409, answer.refused[0]?.words ?? 'The price was not put back.')
    return done(answer.held.length ? `${money(p.oldPrice!.toFixed(2), p.currency)} is saved. ${answer.held[0].words}` : `${money(p.oldPrice!.toFixed(2), p.currency)} goes to ${placeName(p.channel, p.marketplace)} now.`)
  }
  if (found.source === 'stock') return undoStock(id, found.row, actor)
  const a = found.row
  if (a.entityType === CHANGE) {
    const answer = await undoPrices(a.entityId, actor)
    if (!answer?.back) return refuse(409, answer?.left.length ? leftWords(answer.left) : 'These prices are back already.')
    return done(`${prices(answer.back)} ${answer.back === 1 ? 'goes' : 'go'} back now.${answer.left.length ? ` ${leftWords(answer.left)}` : ''}`)
  }
  const cell = cellOf(a)
  if (cell) {
    const fact = (await cellFacts([a.id])).get(a.id)!
    const result = await applyProductBulkSave({ operationId: randomUUID(), startDrafts: false, units: [{
      key: id, changes: [{ id: a.entityId, field: cell.field, value: fact.before ?? null, target: cell.layer, intent: fact.before === null || fact.before === undefined ? (cell.layer === 'channel' ? 'reset' : 'set') : 'set' }],
      ...(cell.layer === 'channel' ? { marketplaceContexts: [{ channel: cell.channel, marketplace: cell.marketplace, accountId: cell.accountId, aliasKey: cell.aliasKey, ...(cell.language ? { locale: cell.language } : {}) }] } : {}),
    }] as never }, viewer.bulk)
    const body = result.units[0]?.body as { error?: string; errors?: Array<{ error: string }> } | undefined
    const wrong = body?.errors?.[0]?.error ?? (result.failed ? body?.error ?? 'It was not put back.' : null)
    return wrong ? refuse(409, wrong) : done(cell.channel ? `Saved. ${channelName(cell.channel)} gets it with the next Publish.` : 'The old value is back.')
  }
  if (a.entityType === 'Settings') {
    const back = await applySettingsRevert(a.entityId as SettingsAuditKey, a.before as Record<string, unknown>)
    if (!back.ok) return refuse(409, back.error ?? 'The setting was not put back.')
    await writeSettingsAudit({ key: a.entityId as SettingsAuditKey, action: 'update', before: back.before ?? null, after: back.after ?? null, metadata: { event: 'reverted', fromAuditId: a.id } })
    return done('The old setting is back.')
  }
  const list = listEditsOf(a)
  if (list) {
    if (list.kind === 'values') await saveValues(a.entityId, list.before, actor, true)
    else await saveSizes(a.entityId, list.before, actor, true)
    return done('The old words are back. The next sending uses them.')
  }
  const answer = await restoreProducts([a.entityId], { withSizes: true, actor })
  if (answer.changed === 0) return refuse(409, answer.refused[0]?.reason ?? 'It is back already.')
  return done('The product is back. It is still off on the channels.')
}
