/**
 * "Save as preset…" (28 December 2026; before, only the last step of the old list wizard saved one): how ONE listing is made, kept
 * under a name for other products. The other half of `copy-preset.ts`, which fills a draft listing from a preset; both read the kind
 * of variants and "one SKU for each market" by the same rules, so what is saved here is what is filled there.
 *
 *   the kind of variants   as the listing has it now, whether a person chose it or the rule of the shop did
 *   the SKUs               the same as the product, or with the market behind it; a listing with SKUs of its own follows no rule
 *
 * Only what `reusablePresetDefaults` keeps goes in: never a price, stock, a bar code, a text or a photo. Nothing is sent and no
 * listing changes. A name stands for one preset: a second one of the same name replaces the first, when a person says so.
 */
import { createHash } from 'node:crypto'
import { isStillDraftListing } from '@nexus/shared/push-lock'
import prisma from '../../db.js'
import { inDatabaseTransaction, transactionMustRestart } from '../../lib/database-context.js'
import { liveChannelSku, wantedChannelSku } from '../listings/channel-sku.pure.js'
import { CHANNEL_SKU_LISTING_SELECT, type ChannelSkuListingRow } from '../listings/channel-sku.js'
import { reusablePresetDefaults } from '../listing-wizard/preset-defaults.js'
import { getProjectionRead } from '../pim/family-projection.service.js'
import { canonicalVariantAxis } from '../pim/variant-attribute-keys.js'
import { COPYABLE, CopyError, type Who } from './copy-markets.js'
import { mapped, marketSku, partsOf, sameTheme, type PresetAsk } from './copy-preset.js'
import { readSpots, type Spot } from './places.js'
import { readUnits } from './units.js'

type SkuWay = 'shared' | 'per-marketplace'
export interface SavePlan {
  product: { id: string; name: string; sku: string }; place: { key: string; name: string; account: string }
  /** What stands at this place now; `NONE` has nothing to save. */ listing: 'NONE' | 'DRAFT' | 'LIVE'
  /** Exactly what the preset will hold. */ defaults: { variations?: { commonTheme: string }; skuStrategy?: { parentSku?: SkuWay; childSku?: SkuWay } }
  /** One SKU of this listing for each rule: the product's own → the one here. */ examples: { parentSku?: { of: string; here: string }; childSku?: { of: string; here: string } }
  /** What cannot go in, and why. */ left: Array<{ what: string; why: string }>
  /** Every place a preset can count for. */ places: Array<{ key: string; name: string }>
  token: string
}
export interface SaveWant { name: string; places: string[]; token: string; /** The preset of the same name that a person saw and wants to replace. */ replace: { id: string; updatedAt: string } | null }

export const PRESET_NAME_MAX = 120
const tidy = (name: string) => name.replace(/\s+/g, ' ').trim()
const fold = (name: string) => tidy(name).toLowerCase()
/** Every preset with this name; capitals and spaces do not make another one. */
export const presetsNamed = async (name: string) => (await prisma.wizardTemplate.findMany({ select: { id: true, name: true, builtIn: true, updatedAt: true }, orderBy: { createdAt: 'asc' } })).filter((p) => fold(p.name) === fold(name))

/** The kind of variants as a preset keeps it, or why it cannot. */
async function kindHere(root: string, at: Spot): Promise<{ value: string } | { why: string }> {
  const read = await getProjectionRead({ productId: root, channel: at.channel, market: at.market, accountId: at.accountId, includeOrder: false })
  if (at.channel === 'AMAZON') {
    const value = read.theme?.value, options = read.theme?.options ?? []
    if (!value) return { why: 'Nobody chose one for this listing yet' }
    // A kind that Amazon takes no more would be left out by every draft that is filled from this preset.
    return options.some((o) => !o.deprecated && (o.code === value || sameTheme(o.code, value))) || !options.length ? { value } : { why: `Amazon does not take “${value}” for new listings any more` }
  }
  const parts = mapped(read).map((m) => canonicalVariantAxis(m.axisKey)), value = parts.map((p) => p.toUpperCase()).join('/')
  if (!parts.length) return { why: 'Nobody chose one for this listing yet' }
  return new Set(parts).size === parts.length && partsOf(value).join('|') === parts.join('|') ? { value } : { why: `A preset cannot hold “${mapped(read).map((m) => m.target).join(', ')}”` }
}

/** The one rule behind the SKUs of these rows, or a row that follows none of the two. */
function skuRule(rows: ReadonlyArray<ChannelSkuListingRow>, market: string): { way: SkuWay; of: string; here: string } | { why: string } {
  const seen = rows.map((r) => {
    // At the shop: what the shop holds. A draft: what Nexus will send.
    const of = r.product.sku, here = (liveChannelSku(r, of) ?? wantedChannelSku(r, of)).sku
    return { of, here, way: here === of ? 'shared' as const : here === marketSku(of, market) ? 'per-marketplace' as const : null }
  })
  const own = seen.find((x) => !x.way)
  if (own) return { why: own.here ? `${own.of} is “${own.here}” here, a SKU of its own` : `${own.of} has more than one SKU here` }
  if (new Set(seen.map((x) => x.way)).size > 1) return { why: 'Some are the same as the product, some have the market behind them' }
  return { way: seen[0].way!, of: seen[0].of, here: seen[0].here! }
}

export async function savePresetPlan(ask: PresetAsk): Promise<SavePlan> {
  const [spots, units] = await Promise.all([readSpots(true), readUnits({ ids: [ask.productId] })]), unit = units[0]
  if (!unit) throw new CopyError('This product is not here any more.', 404)
  if (!COPYABLE.includes(ask.channel)) throw new CopyError('Presets work for Amazon and eBay.', 400)
  const spot = spots.find((s) => s.channel === ask.channel && s.market === ask.market && s.accountId === ask.accountId)
  if (!spot) throw new CopyError('This account is not connected any more.')
  const family = unit.kind === 'family', root = family ? unit.id : ask.productId, alone = unit.sizes.find((s) => s.id === root)
  const rows = await prisma.channelListing.findMany({ where: { productId: { in: family ? [unit.id, ...unit.sizes.map((s) => s.id)] : [root] }, channel: spot.channel, marketplace: spot.market, channelConnectionId: spot.accountId, aliasKey: '' }, select: CHANNEL_SKU_LISTING_SELECT, orderBy: { id: 'asc' } })
  const picked: SavePlan['defaults'] = {}, examples: SavePlan['examples'] = {}, left: SavePlan['left'] = []
  if (rows.length) {
    if (family && unit.sizes.length) { const kind = await kindHere(root, spot); if ('value' in kind) picked.variations = { commonTheme: kind.value }; else left.push({ what: 'The kind of variants', why: kind.why }) } else left.push({ what: 'The kind of variants', why: 'This product has no sizes' })
    for (const [key, what, mine] of [['parentSku', 'SKU of the product', rows.filter((r) => r.productId === root)], ['childSku', 'SKU of a size', rows.filter((r) => r.productId !== root)]] as const) {
      if (!mine.length) { if (key === 'childSku' && family && unit.sizes.length) left.push({ what, why: 'No size is in this listing' }); continue }
      const rule = skuRule(mine, spot.market)
      if ('why' in rule) left.push({ what, why: rule.why })
      else { picked.skuStrategy = { ...picked.skuStrategy, [key]: rule.way }; examples[key] = { of: rule.of, here: rule.here } }
    }
  }
  // The one list of what a preset may hold. Something that is not on it is a fault of this file, never a preset.
  const { defaults, excluded } = reusablePresetDefaults(picked)
  if (excluded.length) throw new Error(`A preset cannot hold ${excluded.join(', ')}`)
  const places = [...new Map(spots.filter((s) => COPYABLE.includes(s.channel)).map((s) => [`${s.channel}:${s.market}`, { key: `${s.channel}:${s.market}`, name: s.name }])).values()], key = `${spot.channel}:${spot.market}`
  return {
    product: { id: root, name: (family ? unit.name : alone?.name ?? unit.name).trim(), sku: family ? unit.sku : alone?.sku ?? unit.sku }, place: { key, name: spot.name, account: spot.account },
    listing: !rows.length ? 'NONE' : rows.some((r) => !isStillDraftListing(r)) ? 'LIVE' : 'DRAFT', defaults: defaults as SavePlan['defaults'], examples, left, places, token: createHash('sha256').update(JSON.stringify([root, spot.key, defaults, left])).digest('hex'),
  }
}

type Json = Record<string, unknown>
interface SaveUndo { /** `updatedAt` as the save left it. */ at: string; /** Null: the preset is new. */ was: { name: string; channels: unknown; defaults: unknown } | null }
const log = (id: string, action: string, actor: Who, before: Json, after: Json, metadata: Json) => prisma.auditLog.create({ data: { entityType: 'WizardTemplate', entityId: id, action, userId: actor.id, ip: actor.ip ?? null, before: before as never, after: after as never, metadata: metadata as never } })
/** How a preset reads in the change history. */
const inWords = (name: string, places: unknown, defaults: unknown): Json => {
  const { variations, skuStrategy } = reusablePresetDefaults(defaults).defaults as { variations?: Json; skuStrategy?: Json }, way = (v: unknown) => (v === 'shared' ? 'The same as the product' : v === 'per-marketplace' ? 'With the market behind it' : undefined)
  const all: Json = { name, places: (Array.isArray(places) ? places : []).map((p) => `${(p as Json).platform} ${(p as Json).marketplace}`), kindOfVariants: variations?.commonTheme, skuOfTheProduct: way(skuStrategy?.parentSku), skuOfTheSizes: way(skuStrategy?.childSku) }
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined))
}
const together = <T>(work: () => Promise<T>) => inDatabaseTransaction(prisma, work, { restarts: 4 }).catch((error: unknown) => { throw transactionMustRestart(error) ? new CopyError('Somebody else saves a preset at the same moment. Try again.') : error })

/** Saves what the person saw: the listing is read again, and two people with one name get one preset. `undo`: the line of the log. */
export async function savePreset(ask: PresetAsk, want: SaveWant, actor: Who): Promise<{ id: string; name: string; replaced: boolean; undo: string }> {
  const name = tidy(want.name)
  if (!name) throw new CopyError('Give the preset a name.', 400)
  if (name.length > PRESET_NAME_MAX) throw new CopyError(`The name is too long. It can have ${PRESET_NAME_MAX} letters.`, 400)
  if (!want.places.length) throw new CopyError('Tick at least one place.', 400)
  const plan = await savePresetPlan(ask)
  if (plan.token !== want.token) throw new CopyError('The listing changed while you looked. Look again.')
  if (plan.listing === 'NONE' || !Object.keys(plan.defaults).length) throw new CopyError('There is nothing here that a preset can hold.')
  if (want.places.some((p) => !plan.places.some((x) => x.key === p))) throw new CopyError('A place is not connected any more. Look again.')
  const channels = plan.places.filter((p) => want.places.includes(p.key)).map((p) => { const [platform, marketplace] = p.key.split(':'); return { platform, marketplace } }), made = { name, channels, defaults: plan.defaults as object }, after = inWords(name, channels, plan.defaults)
  return together(async () => {
    const same = await presetsNamed(name)
    if (!want.replace) {
      if (same.length) throw new CopyError(`A preset “${same[0].name}” is there already.`)
      const row = await prisma.wizardTemplate.create({ data: { ...made, builtIn: false, createdBy: actor.id } }), undo: SaveUndo = { at: row.updatedAt.toISOString(), was: null }
      return { id: row.id, name, replaced: false, undo: (await log(row.id, 'create', actor, {}, after, { reason: 'listing-preset-save', from: { product: plan.product.id, place: plan.place.key }, undo })).id }
    }
    if (same.some((p) => p.builtIn)) throw new CopyError('A preset from Nexus stays as it is. Take another name.')
    if (same.length !== 1 || same[0].id !== want.replace.id || same[0].updatedAt.toISOString() !== want.replace.updatedAt) throw new CopyError('The preset with this name changed while you looked. Look again.')
    const old = await prisma.wizardTemplate.findUniqueOrThrow({ where: { id: same[0].id } }), row = await prisma.wizardTemplate.update({ where: { id: old.id }, data: made }), undo: SaveUndo = { at: row.updatedAt.toISOString(), was: { name: old.name, channels: old.channels, defaults: old.defaults } }
    return { id: row.id, name, replaced: true, undo: (await log(row.id, 'update', actor, inWords(old.name, old.channels, old.defaults), after, { reason: 'listing-preset-save', from: { product: plan.product.id, place: plan.place.key }, undo })).id }
  })
}

/** The new preset goes away, or the replaced one is back as it was. Changed since by somebody: it is theirs and stays. */
export async function savePresetUndo(id: string, actor: Who): Promise<{ back: 'gone' | 'old' }> {
  const line = await prisma.auditLog.findFirst({ where: { id, entityType: 'WizardTemplate' } }), about = line?.metadata as { reason?: string; undo?: SaveUndo } | null
  if (!line || about?.reason !== 'listing-preset-save' || !about.undo) throw new CopyError('This cannot be taken back.', 404)
  const { at, was } = about.undo, done = { reason: 'listing-preset-save-undo', of: id }
  return together(async () => {
    if (await prisma.auditLog.findFirst({ where: { entityType: 'WizardTemplate', entityId: line.entityId, metadata: { path: ['of'], equals: id } }, select: { id: true } })) throw new CopyError('It is taken back already.', 410)
    const now = await prisma.wizardTemplate.findUnique({ where: { id: line.entityId } })
    if (!now) throw new CopyError('Somebody deleted this preset already.', 410)
    if (now.updatedAt.toISOString() !== at) throw new CopyError('Somebody changed this preset after you. It stays as it is.')
    const words = inWords(now.name, now.channels, now.defaults)
    if (!was) { await prisma.wizardTemplate.delete({ where: { id: now.id } }); await log(now.id, 'delete', actor, words, {}, done); return { back: 'gone' as const } }
    // Another preset took the old name meanwhile: two of one name could not be told apart.
    if ((await presetsNamed(was.name)).some((p) => p.id !== now.id)) throw new CopyError(`Another preset has the name “${was.name}” now. Both stay as they are.`)
    await prisma.wizardTemplate.update({ where: { id: now.id }, data: { name: was.name, channels: was.channels as object, defaults: (was.defaults ?? {}) as object } })
    await log(now.id, 'update', actor, words, inWords(was.name, was.channels, was.defaults), done)
    return { back: 'old' as const }
  })
}
