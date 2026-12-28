/**
 * A listing preset fills the DRAFT LISTING of a product at one place (28 December 2026; before, it filled a draft of the old list
 * wizard that nobody opens any more). A person sees every value first, old → new, and what is left out and why. Only what is empty is
 * filled, once, in Nexus; nothing is sent, and Undo brings it back.
 *
 *   the kind of variants   the variation theme (Amazon), the variant fields and their order (eBay), through the studio's own writer
 *   the SKUs               "one for each market" gives the listing of Amazon the SKU of the product with the market behind it
 *
 * A listing that stands at the shop is never touched: there a new SKU or another kind of variants is a new listing.
 */
import { createHash } from 'node:crypto'
import { isStillDraftListing } from '@nexus/shared/push-lock'
import { channelLabel } from '@nexus/shared/channel-label'
import prisma from '../../db.js'
import { activeDatabaseTransaction, inDatabaseTransaction, inSavepoint } from '../../lib/database-context.js'
import { channelSkuProblem, setChannelSku } from '../listings/channel-sku.js'
import { reusablePresetDefaults } from '../listing-wizard/preset-defaults.js'
import { ensureDraftListingsInTransaction } from '../pim/draft-listing.service.js'
import { getProjectionRead, previewProjectionMapping, validateProjectionChange, writeProjectionMapping, type ProjectionRead } from '../pim/family-projection.service.js'
import { canonicalVariantAxis } from '../pim/variant-attribute-keys.js'
import { COPYABLE, CopyError, dropUntouched, inOneStep, lastChange, logCopy, takenBackAlready, told, type At, type Who } from './copy-markets.js'
import { readSpots, type Spot } from './places.js'
import { readUnits, type Unit } from './units.js'

export interface PresetAsk { productId: string; channel: string; market: string; accountId: string }
/** `NEW` is filled; the others only say why not. */
export interface PresetLine { key: string; what: string; /** A size: its SKU here. */ sku: string | null; was: string; value: string; state: 'NEW' | 'SAME' | 'KEEPS' | 'LEFT'; note: string | null }
export interface PresetPlan {
  preset: { id: string; name: string }; product: { id: string; name: string; sku: string }; place: { name: string; account: string }
  /** What stands at this place now. */ listing: 'NONE' | 'DRAFT' | 'LIVE'
  lines: PresetLine[]; left: string[]; token: string
}
interface Theme { was: string; value: string; mapping: Array<{ axisKey: string; target: string; order: number }>; code: string | null; version: number }
interface Row { id: string; productId: string; channelSku: string | null; version: number }

const bag = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
/** SIZE_COLOR, SIZE/COLOR and SIZE_NAME/COLOR_NAME say the same thing. */
export const partsOf = (theme: string) => theme.split(/[^\p{L}]+/u).filter((w) => w && !/^(?:name|type)$/i.test(w)).map(canonicalVariantAxis)
export const sameTheme = (a: string, b: string) => { const x = partsOf(a), y = partsOf(b); return x.length > 0 && x.join('|') === y.join('|') }
/** What a preset may hold that no listing of the studio takes. */
const LEFT: Record<string, string> = { pricing: 'Prices', identifiers: 'Bar codes', attributes: 'Facts', productType: 'The category', images: 'Photos', content: 'Texts', 'variations.includedSkus': 'The chosen sizes' }

export const mapped = (read: ProjectionRead) => read.mapping.filter((m) => m.target).map((m, order) => ({ axisKey: m.axisKey, target: m.target!, order }))
const themeWords = (read: ProjectionRead) => (read.coordinate.channel === 'AMAZON' ? read.theme?.value ?? '' : mapped(read).map((m) => m.target).join(', '))

/** Tries a step and takes it back before anybody sees it. */
async function tried<T>(work: () => Promise<T>): Promise<T> {
  let value: { is: T } | null = null
  const outcome = await inDatabaseTransaction(prisma, () => inSavepoint(async () => { value = { is: await work() }; throw new Error('only tried') }), { restarts: 2 })
  if (value) return (value as { is: T }).is
  throw (outcome as { error: unknown }).error
}
async function themeLine(wanted: string, at: Spot, root: string): Promise<{ line: PresetLine; theme: Theme | null }> {
  const input = { productId: root, channel: at.channel, market: at.market, accountId: at.accountId, includeOrder: false }, read = await getProjectionRead(input), was = themeWords(read)
  const say = (state: PresetLine['state'], value: string, note: string | null, theme: Theme | null = null) => ({ line: { key: 'theme', what: 'The kind of variants', sku: null, was, value, state, note }, theme })
  if (read.variation?.source.kind === 'override') return say(sameTheme(was, wanted) ? 'SAME' : 'KEEPS', was, sameTheme(was, wanted) ? null : 'It was chosen for this listing. It stays')
  const parts = partsOf(wanted)
  let ask: { theme?: string; mapping?: Array<{ axisKey: string; target: string; order: number }> }
  if (at.channel === 'AMAZON') {
    const options = (read.theme?.options ?? []).filter((o) => !o.deprecated), option = options.find((o) => o.code === wanted) ?? options.find((o) => sameTheme(o.code, wanted))
    if (!options.length) return say('LEFT', wanted, read.targetOptionsReason ?? 'Nexus does not know the kinds of variants here yet. Choose the category first')
    if (!option) return say('LEFT', wanted, `${at.name} has no such kind of variants for this category`)
    ask = { theme: option.code }
  } else {
    const picked = parts.map((part) => read.mapping.find((m) => m.target && canonicalVariantAxis(m.axisKey) === part)), missing = parts.find((_, i) => !picked[i])
    if (!parts.length || missing) return say('LEFT', wanted, missing ? `This product has no “${missing}” for ${at.name}` : 'The preset names no kind of variants')
    ask = { mapping: picked.map((m, order) => ({ axisKey: m!.axisKey, target: m!.target!, order })) }
  }
  try {
    const see = (expectedVersion: number) => previewProjectionMapping({ ...input, ...ask, expectedVersion })
    // The studio's writer weighs a new kind of variants only on a listing. Where there is none, one is made for the look and taken back.
    const next = read.parent.listing.listingId ? await see(read.version) : { ...await tried(async () => { const [parent] = await ensureDraftListingsInTransaction({ channel: at.channel, market: at.market, accountId: at.accountId, productIds: [root], family: true }); return see(parent.version) }), version: read.version }, mapping = mapped(next)
    if (themeWords(next) === was) return say('SAME', was, null)
    validateProjectionChange(read, next, mapping)
    return say('NEW', themeWords(next), was ? 'Until now the rule of the shop decides' : null, { was, value: themeWords(next), mapping, code: at.channel === 'AMAZON' ? ask.theme! : null, version: read.version })
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode
    if (!status || status >= 500) throw error
    return say('LEFT', at.channel === 'AMAZON' ? ask.theme! : wanted, (error as Error).message)
  }
}

/** "One for each market": the SKU of the product with the market behind it. Saving a preset reads it by the same rule (`save-preset.ts`). */
export const marketSku = (sku: string, market: string) => `${sku}-${market}`

/** The SKU each row of the listing would get. A size that a person left out of the listing gets none. */
async function skuLines(strategy: Record<string, unknown>, at: Spot, unit: Unit, id: string, rows: readonly Row[]): Promise<PresetLine[]> {
  const family = unit.kind === 'family', members = family ? [{ id: unit.id, sku: unit.sku, what: 'SKU of the product', way: strategy.parentSku }, ...unit.sizes.filter((s) => !unit.sizes.some((x) => rows.some((r) => r.productId === x.id)) || rows.some((r) => r.productId === s.id)).map((s) => ({ id: s.id, sku: s.sku, what: 'SKU of a size', way: strategy.childSku }))]
    : unit.sizes.filter((s) => s.id === id).map((s) => ({ id: s.id, sku: s.sku, what: 'SKU of the product', way: strategy.parentSku }))
  const wanted = new Map(members.filter((m) => m.way === 'per-marketplace').map((m) => [m.id, marketSku(m.sku, at.market)]))
  const taken = wanted.size ? new Map((await prisma.product.findMany({ where: { sku: { in: [...wanted.values()], mode: 'insensitive' } }, select: { id: true, sku: true } })).map((p) => [p.sku.toLowerCase(), p.id])) : new Map<string, string>()
  return members.flatMap((m): PresetLine[] => {
    const own = rows.find((r) => r.productId === m.id)?.channelSku?.trim() || null, base = { key: m.id, what: m.what, sku: m.sku, was: own ?? m.sku }
    if (m.way === 'shared') return own && own !== m.sku ? [{ ...base, value: own, state: 'KEEPS', note: 'It has its own SKU here. It stays' }] : [{ ...base, value: base.was, state: 'SAME', note: null }]
    const value = wanted.get(m.id)
    if (!value) return []
    if (own) return [{ ...base, value: own, state: own === value ? 'SAME' : 'KEEPS', note: own === value ? null : 'It has its own SKU here. It stays' }]
    const other = taken.get(value.toLowerCase()), problem = channelSkuProblem(value) ?? (other && other !== m.id ? 'Another product has this SKU' : null)
    return [{ ...base, value, state: problem ? 'LEFT' : 'NEW', note: problem }]
  })
}

async function look(presetId: string, ask: PresetAsk): Promise<{ plan: PresetPlan; spot: Spot; unit: Unit; root: string; theme: Theme | null; presetAt: Date }> {
  const [preset, spots, units] = await Promise.all([prisma.wizardTemplate.findUnique({ where: { id: presetId } }), readSpots(true), readUnits({ ids: [ask.productId] })]), unit = units[0]
  if (!preset) throw new CopyError('This preset is not here any more.', 404)
  if (!unit) throw new CopyError('This product is not here any more.', 404)
  if (!COPYABLE.includes(ask.channel)) throw new CopyError('Presets work for Amazon and eBay.', 400)
  const spot = spots.find((s) => s.channel === ask.channel && s.market === ask.market && s.accountId === ask.accountId)
  if (!spot) throw new CopyError('This account is not connected any more.')
  if (!(Array.isArray(preset.channels) ? preset.channels : []).some((c) => String(bag(c).platform).toUpperCase() === spot.channel && String(bag(c).marketplace).toUpperCase() === spot.market)) throw new CopyError(`This preset is not for ${spot.name}.`)
  const root = unit.kind === 'family' ? unit.id : ask.productId, members = unit.kind === 'family' ? [unit.id, ...unit.sizes.map((s) => s.id)] : [root]
  const rows = await prisma.channelListing.findMany({ where: { productId: { in: members }, channel: spot.channel, marketplace: spot.market, channelConnectionId: spot.accountId, aliasKey: '' }, select: { id: true, productId: true, channelSku: true, version: true, listingStatus: true, isPublished: true, externalListingId: true }, orderBy: { id: 'asc' } })
  const live = rows.some((r) => !isStillDraftListing(r)), { defaults, excluded } = reusablePresetDefaults(preset.defaults), strategy = bag(defaults.skuStrategy), variations = bag(defaults.variations), byPlace = bag(variations.themeByChannel), key = `${spot.channel}:${spot.market}`
  const wanted = byPlace[key] ?? variations.commonTheme, left = [...new Set(excluded.map((x) => LEFT[x]).filter(Boolean))].map((x) => `${x}: a preset never brings them`)
  let lines: PresetLine[] = [], theme: Theme | null = null
  if (live) left.unshift(`This listing stands at ${channelLabel(spot.channel)} already. Its SKUs and its kind of variants stay as they are.`)
  else {
    if (typeof wanted === 'string' && wanted.trim()) {
      if (unit.kind === 'family' && unit.sizes.length) { const seen = await themeLine(wanted.trim(), spot, root); lines = [seen.line]; theme = seen.theme } else left.push('The kind of variants: this product has no sizes')
    }
    if (spot.channel === 'AMAZON') lines.push(...await skuLines(strategy, spot, unit, root, rows))
    else if (strategy.parentSku === 'per-marketplace' || strategy.childSku === 'per-marketplace') left.push('A SKU for each market: this preset does it only at Amazon')
    if (strategy.fbaFbm === 'suffixed') left.push('An ending for FBA and FBM: Nexus keeps one SKU for both')
    if (Array.isArray(bag(variations.customAttributesByChannel)[key]) && (bag(variations.customAttributesByChannel)[key] as unknown[]).length) left.push('Own variant fields: set them in Variants')
  }
  const token = createHash('sha256').update(JSON.stringify([preset.id, preset.updatedAt, spot.key, lines, left, rows.map((r) => [r.id, r.version])])).digest('hex')
  return { spot, unit, root, theme, presetAt: preset.updatedAt, plan: { preset: { id: preset.id, name: preset.name }, product: { id: root, name: unit.kind === 'family' ? unit.name.trim() : unit.sizes.find((s) => s.id === root)?.name.trim() ?? unit.name.trim(), sku: unit.kind === 'family' ? unit.sku : unit.sizes.find((s) => s.id === root)?.sku ?? unit.sku }, place: { name: spot.name, account: spot.account }, listing: live ? 'LIVE' : rows.length ? 'DRAFT' : 'NONE', lines, left, token } }
}
export const presetPlan = async (presetId: string, ask: PresetAsk): Promise<PresetPlan> => (await look(presetId, ask)).plan

interface PresetUndo extends At { drafts: string[]; at: Record<string, string>; skus: Array<{ listingId: string; wrote: string }>; theme: { wrote: string } | null }

/** Fills what the person saw, and only that: when something moved meanwhile, a person looks again. */
export async function presetDo(presetId: string, ask: PresetAsk, token: string, actor: Who): Promise<{ saved: number; undo: string }> {
  const { root, spot } = await look(presetId, ask)
  return inOneStep(root, spot, async () => {
    const { plan, theme, presetAt } = await look(presetId, ask), fresh = plan.lines.filter((l) => l.state === 'NEW')
    if (plan.token !== token) throw new CopyError('Something changed while you looked. Look again.')
    if (!fresh.length) throw new CopyError('There is nothing to fill.')
    const place: PresetUndo = { channel: spot.channel, market: spot.market, accountId: spot.accountId, drafts: [], at: {}, skus: [], theme: null }
    const members = await ensureDraftListingsInTransaction({ channel: spot.channel, market: spot.market, accountId: spot.accountId, productIds: [root], family: true }), listing = new Map(members.map((m) => [m.productId, m]))
    place.drafts = members.filter((m) => m.created).map((m) => m.id)
    if (theme) {
      await writeProjectionMapping({ productId: root, channel: spot.channel, market: spot.market, accountId: spot.accountId, includeOrder: false, expectedVersion: listing.get(root)!.version, ...(theme.code ? { theme: theme.code } : {}), mapping: theme.mapping, userId: actor.id })
      place.theme = { wrote: theme.value }
    }
    for (const line of fresh.filter((l) => l.key !== 'theme')) {
      const row = listing.get(line.key)
      if (!row) throw new CopyError(`${line.sku} is not part of the listing on ${spot.name}. Look again.`)
      await setChannelSku(activeDatabaseTransaction()!, { listingId: row.id, sku: line.value, actorId: actor.id, reason: `Preset “${plan.preset.name}”` })
      place.skus.push({ listingId: row.id, wrote: line.value })
    }
    // Used is not changed: the preset keeps its own date.
    await prisma.wizardTemplate.updateMany({ where: { id: presetId, updatedAt: presetAt }, data: { usageCount: { increment: 1 }, lastUsedAt: new Date(), updatedAt: presetAt } })
    place.at = await lastChange(place.drafts)
    return { saved: fresh.length, undo: (await logCopy(root, actor, [place], fresh.length, { reason: 'listing-preset', preset: plan.preset, undo: place })).id }
  }).catch(told)
}

/** Empty again, as before the preset. A SKU or a kind of variants that somebody chose since is theirs: it stays, and it is counted. */
export async function presetUndo(id: string, actor: Who): Promise<{ back: number; kept: number }> {
  const line = await prisma.auditLog.findFirst({ where: { id, entityType: 'Product' } }), about = line?.metadata as { reason?: string; undo?: PresetUndo } | null
  if (!line || about?.reason !== 'listing-preset' || !about.undo) throw new CopyError('This cannot be taken back.', 404)
  const place = about.undo, root = line.entityId, all = place.skus.length + (place.theme ? 1 : 0)
  return inOneStep(root, place, async () => {
    if (await takenBackAlready(root, id)) throw new CopyError('It is taken back already.', 410)
    let back = 0
    if (await dropUntouched(place.drafts, place.at)) back = all
    else {
      for (const { listingId, wrote } of place.skus) {
        const now = await prisma.channelListing.findUnique({ where: { id: listingId }, select: { channelSku: true, listingStatus: true, isPublished: true, externalListingId: true } })
        // Sent meanwhile: the shop knows it by this SKU.
        if (!now || now.channelSku !== wrote || !isStillDraftListing(now)) continue
        await setChannelSku(activeDatabaseTransaction()!, { listingId, sku: null, actorId: actor.id, reason: 'Undo of a preset' }); back++
      }
      if (place.theme) {
        const input = { productId: root, channel: place.channel, market: place.market, accountId: place.accountId, includeOrder: false }, read = await getProjectionRead(input)
        if (!read.locked && read.variation?.source.kind === 'override' && themeWords(read) === place.theme.wrote) { await writeProjectionMapping({ ...input, expectedVersion: read.version, reset: true, userId: actor.id }); back++ }
      }
    }
    await logCopy(root, actor, [place], back, { reason: 'listing-preset-undo', of: id })
    return { back, kept: all - back }
  }).catch(told)
}
