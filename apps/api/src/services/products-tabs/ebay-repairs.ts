/**
 * Three repairs of one eBay item, in the window of a listing (before: the right-click menu of the old eBay page).
 *
 *   skus    read the true SKUs again   reads eBay, saves in Nexus which SKU each size has there; has Undo
 *   names   change size names on eBay  "Size" becomes "Taglia"; buyers see it. Only for eBay Italy: only its words are known
 *   labels  change SKUs there          eBay gets the SKUs of Nexus, also a size without one, and the item itself
 * Each shows old → new first and asks. `names` and `labels` write to eBay: they stay OFF until NEXUS_ENABLE_EBAY_REPAIRS=true.
 * No price goes out, and no stock (a rename sends back the pieces eBay says are left, or stops).
 */
import { createHash } from 'node:crypto'
import prisma from '../../db.js'
import type { Actor } from '../pim/family-moves.service.js'
import { tryResolveConnection } from '../connection-resolver.service.js'
import { convertListingAxesToItalian, GET_XML, italianAxisName, parseVariationsForRename } from '../ebay-axes-convert.service.js'
import { ebayAuthService } from '../ebay-auth.service.js'
import { itemParentSku, sendItemSkus } from '../ebay-item-skus.service.js'
import { itemLabelWanted, itemSkuOf, parseLiveVariations, reconcileMembershipsFromEbay, specificsKey } from '../ebay-membership-reconcile.service.js'
import { callTradingApi, siteIdForMarket } from '../ebay-trading-api.service.js'
import { doubledSkus } from '../ebay-variation-relabel.service.js'
import { ebayRowsOnItem } from '../listings/ebay-send-sku.js'
import { assertWriteAccount, isWrongAccountWriteError } from '../write-account-guard.js'

export class RepairError extends Error { constructor(message: string, readonly statusCode = 409) { super(message) } }
export type RepairKind = 'skus' | 'names' | 'labels'
export const REPAIR_KINDS: readonly RepairKind[] = ['skus', 'names', 'labels']
export const repairsMaySend = () => process.env.NEXUS_ENABLE_EBAY_REPAIRS === 'true'
export const REPAIRS_OFF = 'Sending this to eBay is still switched off. You can look, but not send.'

export interface RepairRow { what: string; from: string | null; to: string | null; note: string | null }
export interface RepairPlan { kind: RepairKind; item: string; market: string; rows: RepairRow[]; same: number; /** Nothing can be done, and why. */ stop: string | null; /** It could be done, but sending is off. */ held: string | null; note: string | null; token: string }
type Raw = string
interface Item { listingId: string; productId: string; item: string; market: string; ctx: { oauthToken: string; connectionId: string } }

async function itemOf(listingId: string): Promise<Item> {
  const listing = await prisma.channelListing.findUnique({ where: { id: listingId }, select: { id: true, productId: true, channel: true, marketplace: true, externalListingId: true } })
  if (!listing) throw new RepairError('This listing is not here any more.', 404)
  if (listing.channel !== 'EBAY') throw new RepairError('This works only for eBay.', 400)
  const item = listing.externalListingId?.trim() ?? ''
  if (!/^\d+$/.test(item)) throw new RepairError('This listing has no item number at eBay yet.')
  const connection = await tryResolveConnection({ listingId })
  if (!connection) throw new RepairError('This eBay account is not connected. Sign in again under Channels.', 503)
  try { await assertWriteAccount('EBAY', connection.id, { itemIds: [item] }) } catch (error) { if (isWrongAccountWriteError(error)) throw new RepairError((error as Error).message); throw error }
  const oauthToken = await ebayAuthService.getValidToken(connection.id).catch(() => { throw new RepairError('eBay does not let Nexus in at the moment. Sign in again under Channels.', 503) })
  return { listingId, productId: listing.productId, item, market: listing.marketplace.toUpperCase(), ctx: { oauthToken, connectionId: connection.id } }
}
async function readItem(it: Item, xml: string): Promise<Raw> {
  const answer = await callTradingApi('GetItem', xml, { oauthToken: it.ctx.oauthToken, siteId: siteIdForMarket(it.market), connectionId: it.ctx.connectionId, market: it.market })
  if (!/<Item>/.test(answer.raw ?? '')) throw new RepairError('eBay did not answer with this item. Nothing was changed.', 502)
  return answer.raw
}
const words = (specifics: Record<string, string>) => Object.values(specifics).filter(Boolean).join(', ') || 'A size without a name'
const membersOf = (it: Item) => prisma.sharedListingMembership.findMany({ where: { marketplace: it.market, itemId: it.item }, orderBy: { sku: 'asc' } })
const skusOf = async (ids: Array<string | null | undefined>) => new Map((await prisma.product.findMany({ where: { id: { in: [...new Set(ids.filter((x): x is string => !!x))] } }, select: { id: true, sku: true } })).map((p) => [p.id, p.sku]))

const planned = (it: Item, kind: RepairKind, p: { rows: RepairRow[]; same: number; stop?: string | null; note?: string | null }): RepairPlan => ({
  kind, item: it.item, market: it.market, rows: p.rows, same: p.same, stop: p.stop ?? null, held: kind !== 'skus' && !repairsMaySend() ? REPAIRS_OFF : null, note: p.note ?? null,
  token: createHash('sha256').update(JSON.stringify([kind, it.item, it.market, p.rows])).digest('hex'),
})

async function planSkus(it: Item): Promise<RepairPlan> {
  const [members, own] = await Promise.all([membersOf(it), prisma.channelListing.count({ where: { channel: 'EBAY', marketplace: it.market, externalListingId: it.item, product: { parentId: { not: null } } } })])
  // Sizes with their own listing here are kept by the product sheet: a second link would let two hands send their stock.
  if (!members.length && own > 0) return planned(it, 'skus', { rows: [], same: 0, stop: 'The sizes of this item have their own listing in Nexus. Use “Read live” in the product sheet.' })
  const plan = await reconcileMembershipsFromEbay(it.item, it.market, it.ctx, await itemParentSku(it.item), { planOnly: true }), entries = plan.entries ?? []
  if (!plan.liveVariations) return planned(it, 'skus', { rows: [], same: 0, stop: 'eBay shows no sizes on this item. There is nothing to compare.' })
  const products = await skusOf(entries.map((e) => e.productId)), stale = members.filter((m) => plan.stale?.includes(m.sku)), used = new Set<string>(), rows: RepairRow[] = []
  let same = 0
  for (const e of entries) {
    if (!e.liveSku.trim()) { rows.push({ what: words(e.specifics), from: null, to: null, note: 'It has no SKU at eBay. “Change SKUs there” gives it one' }); continue }
    const now = members.find((m) => m.sku === e.liveSku), linked = e.productId ?? now?.productId ?? null
    if (now && (now.productId ?? null) === linked) { same++; continue }
    const was = now ?? stale.find((m) => !used.has(m.id) && (e.productId && m.productId ? m.productId === e.productId : specificsKey((m.variationSpecifics as Record<string, string>) ?? {}) === specificsKey(e.specifics)))
    if (was) used.add(was.id)
    rows.push({ what: words(e.specifics), from: was?.sku ?? null, to: e.liveSku, note: linked ? (was ? (now ? `It is ${products.get(linked) ?? 'a product'} here` : null) : `New here: it is ${products.get(linked) ?? 'a product'}, and follows its stock from now on`) : 'No product of Nexus fits. Its stock stays as it is' })
  }
  for (const m of stale) if (!used.has(m.id)) rows.push({ what: words((m.variationSpecifics as Record<string, string>) ?? {}), from: m.sku, to: null, note: 'Not at eBay any more. Nexus forgets this link' })
  return planned(it, 'skus', { rows, same, stop: rows.some((r) => r.from || r.to) ? null : rows.length ? 'Nothing to save here. The sizes without a SKU need “Change SKUs there”.' : 'Nexus knows the right SKU of every size.' })
}
async function planNames(it: Item): Promise<RepairPlan> {
  if (it.market !== 'IT') return planned(it, 'names', { rows: [], same: 0, stop: 'Nexus knows the right words only for eBay Italy.' })
  const { vars, axisSet } = parseVariationsForRename(await readItem(it, GET_XML(it.item))), renamed = axisSet.map((a) => ({ from: a.name, to: italianAxisName(a.name), n: a.values.length }))
  const rows = renamed.filter((r) => r.from !== r.to).map((r): RepairRow => ({ what: `${r.n} ${r.n === 1 ? 'value' : 'values'}`, from: r.from, to: r.to, note: null })), unknown = vars.filter((v) => v.quantity === '').length
  const stop = !axisSet.length ? 'eBay shows no sizes on this item.' : !rows.length ? 'The names are right already.' : vars.some((v) => !v.sku) ? 'Some sizes have no SKU at eBay. Change the SKUs first.' : unknown ? `eBay did not say how many pieces are left of ${unknown} ${unknown === 1 ? 'size' : 'sizes'}. Without that Nexus sends nothing.` : null
  return planned(it, 'names', { rows, same: renamed.length - rows.length, stop, note: 'eBay often refuses new names while an item is on sale. Then nothing changes there, and you read it here.' })
}
async function planLabels(it: Item): Promise<RepairPlan> {
  const raw = await readItem(it, `<?xml version="1.0" encoding="utf-8"?><GetItemRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ItemID>${it.item}</ItemID><OutputSelector>Item.SKU</OutputSelector><OutputSelector>Item.Variations.Variation.SKU</OutputSelector><OutputSelector>Item.Variations.Variation.VariationSpecifics</OutputSelector></GetItemRequest>`)
  const live = parseLiveVariations(raw), members = await membersOf(it), liveSkus = new Set(live.map((v) => v.sku).filter(Boolean)), skuless = live.filter((v) => !v.sku.trim())
  if (!members.length && !skuless.length) return planned(it, 'labels', { rows: [], same: 0, stop: 'Nexus does not know the sizes of this item yet. Read the true SKUs again first.' })
  if (members.some((m) => !liveSkus.has(m.sku)) || [...liveSkus].some((sku) => !members.some((m) => m.sku === sku))) return planned(it, 'labels', { rows: [], same: 0, stop: 'Nexus and eBay do not have the same SKUs. Read the true SKUs again first.' })
  const products = [...await skusOf(members.map((m) => m.productId))].map(([id, sku]) => ({ id, sku })), wanted = await ebayRowsOnItem(prisma as never, { itemId: it.item, marketplace: it.market, accountId: it.ctx.connectionId, products })
  const rows: RepairRow[] = [], moves: Array<{ fromSku: string; toSku: string }> = []
  let same = 0
  for (const m of members) {
    const to = m.productId ? wanted.get(m.productId)?.wanted ?? null : null
    if (!to || to === m.sku) { same++; continue }
    moves.push({ fromSku: m.sku, toSku: to }); rows.push({ what: words((m.variationSpecifics as Record<string, string>) ?? {}), from: m.sku, to, note: null })
  }
  for (const v of skuless) rows.push({ what: words(v.specifics), from: null, to: null, note: 'It has no SKU at eBay. It gets the one of its product, when Nexus is sure which one it is' })
  const label = await itemLabelWanted(it.item, it.market, it.ctx.connectionId, members[0]?.parentSku ?? await itemParentSku(it.item) ?? it.item, itemSkuOf(raw))
  if (label) rows.push({ what: 'The item itself', from: itemSkuOf(raw) || null, to: label.target, note: null })
  const twice = doubledSkus(members.map((m) => m.sku), moves)
  return planned(it, 'labels', { rows, same, stop: twice.length ? `Two sizes would get the same SKU (${twice.slice(0, 3).join(', ')}).` : rows.length ? null : 'eBay has the SKUs of Nexus already.', note: 'Buyers do not see a SKU. Orders of before keep the old one.' })
}
const planOf = (it: Item, kind: RepairKind) => (kind === 'skus' ? planSkus(it) : kind === 'names' ? planNames(it) : planLabels(it))
export const repairPlan = async (listingId: string, kind: RepairKind) => planOf(await itemOf(listingId), kind)

const record = (it: Item, kind: RepairKind, actor: Actor & { ip?: string | null }, before: unknown, after: unknown) => prisma.auditLog.create({ data: { entityType: 'ChannelListing', entityId: it.listingId, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: before as never, after: after as never, metadata: { reason: 'ebay-repair', kind, itemId: it.item, marketplace: it.market } } })
/** Does what the plan showed, and only that: when eBay or Nexus moved meanwhile the token differs, and a person looks again. */
export async function repairDo(listingId: string, kind: RepairKind, token: string, actor: Actor & { ip?: string | null }): Promise<{ words: string; undo: string | null }> {
  if (kind !== 'skus' && !repairsMaySend()) throw new RepairError(REPAIRS_OFF)
  const it = await itemOf(listingId), plan = await planOf(it, kind)
  if (plan.stop) throw new RepairError(plan.stop)
  if (plan.token !== token) throw new RepairError('Something changed while you looked. Look again.')
  if (kind === 'skus') {
    const before = await membersOf(it)
    await reconcileMembershipsFromEbay(it.item, it.market, it.ctx, await itemParentSku(it.item))
    const log = await record(it, kind, actor, { members: before }, { members: (await membersOf(it)).map((m) => [m.id, m.sku]) }), n = plan.rows.filter((r) => r.from || r.to).length
    return { words: `Nexus knows the SKUs again: ${n} ${n === 1 ? 'size' : 'sizes'} changed. Nothing was sent.`, undo: log.id }
  }
  if (kind === 'names') {
    const result = await convertListingAxesToItalian(it.item, it.market, it.ctx)
    await record(it, kind, actor, { names: result.before ?? [] }, { outcome: result.outcome, names: result.after ?? null, message: result.message ?? null })
    if (result.outcome === 'inventory-managed') throw new RepairError('eBay does not take new names for this kind of item this way. “Publish” sends them. Nothing was changed.')
    if (result.outcome !== 'converted') throw new RepairError(`eBay refused it, and nothing was changed there.${result.message ? ` It said: ${result.message}` : ''}`)
    await reconcileMembershipsFromEbay(it.item, it.market, it.ctx)
    return { words: `eBay has the new names: ${(result.after ?? []).join(', ')}.`, undo: null }
  }
  const result = await sendItemSkus(it.item, it.market, it.ctx).catch(async (error: Error) => { await record(it, kind, actor, plan.rows, { outcome: 'failed', message: error.message }); throw new RepairError(`eBay did not take it. It said: ${error.message}`, 502) })
  await record(it, kind, actor, plan.rows, { sizes: result.membershipsRewritten, without: result.skulessAdoption?.adopted ?? 0, left: result.skulessAdoption?.unmatched ?? [], label: result.customLabel ?? null })
  const n = result.membershipsRewritten + (result.skulessAdoption?.adopted ?? 0), left = result.skulessAdoption?.unmatched.length ?? 0
  return { words: [`eBay has the SKUs of Nexus: ${n} ${n === 1 ? 'size' : 'sizes'} changed.`, left ? `${left} without a SKU stay as they are: Nexus is not sure which product they are.` : null, result.customLabel === 'failed' || result.customLabel === 'unsupported' ? 'eBay did not take the SKU of the item itself.' : null].filter(Boolean).join(' '), undo: null }
}
/** Takes "read the true SKUs again" back: the links as they were, when nobody touched them since. */
export async function repairUndo(id: string, actor: Actor & { ip?: string | null }): Promise<void> {
  const log = await prisma.auditLog.findUnique({ where: { id } }), about = log?.metadata as { reason?: string; kind?: string; itemId?: string; marketplace?: string } | null
  if (!log || about?.reason !== 'ebay-repair' || about.kind !== 'skus' || !about.itemId || !about.marketplace) throw new RepairError('This cannot be taken back.', 404)
  const where = { marketplace: about.marketplace, itemId: about.itemId }, now = await prisma.sharedListingMembership.findMany({ where, orderBy: { sku: 'asc' }, select: { id: true, sku: true } })
  if (JSON.stringify(now.map((m) => [m.id, m.sku])) !== JSON.stringify((log.after as { members: unknown }).members)) throw new RepairError('The SKUs changed again since. They stay as they are.')
  type Member = { id: string; sku: string; productId: string | null; parentSku: string; price: string | null; status: string; variationSpecifics: object }
  const before = (log.before as unknown as { members: Array<Member & { workspaceId?: string }> }).members, here = new Set(now.map((m) => m.id)), back = before.filter((m) => here.has(m.id)), table = prisma.sharedListingMembership
  await prisma.$transaction([
    table.deleteMany({ where: { ...where, id: { notIn: before.map((m) => m.id) } } }),
    ...back.map((m) => table.update({ where: { id: m.id }, data: { sku: `~${m.id}` } })),
    // Only what the repair changed: a stock setting somebody made meanwhile stays.
    ...back.map((m) => table.update({ where: { id: m.id }, data: { sku: m.sku, productId: m.productId, parentSku: m.parentSku, price: m.price, status: m.status, variationSpecifics: m.variationSpecifics } })),
    ...before.filter((m) => !here.has(m.id)).map(({ workspaceId: _own, ...m }) => table.create({ data: Object.fromEntries(Object.entries(m).filter(([, v]) => v !== null)) as never })),
  ])
  await prisma.auditLog.create({ data: { entityType: 'ChannelListing', entityId: log.entityId, action: 'update', userId: actor.id, ip: actor.ip ?? null, before: {}, after: {}, metadata: { ...about, reason: 'ebay-repair-undo', of: id } } })
}
