/**
 * "Ready" means: Publish would take it. The answer is the one that Publish itself gives for every field — the readiness index is
 * written by the same judge (`publish-cell-verdict.ts`, `publish-review-gate.ts`): an entry with `blocks` stops a publish. Until 25
 * December 2026 "Not listed yet", "Make ready" and "Ready per market" counted only text, photo, price, stock and codes; the publish
 * window then refused what they called ready (a condition, a text nobody had read, rules that were not here).
 *
 * One question to the database for any number of products and places.
 */
import prisma from '../../db.js'
import { languageName } from '../content/content-ai.js'
import { mediaPlanProducts } from '../images/media-plan-switch.js'
import { READINESS_RULES_VERSION } from '../pim/readiness-model.js'
import type { Spot } from './places.js'
import type { Unit } from './units.js'

export type BlockId = 'category' | 'text' | 'photo' | 'code' | 'price' | 'review' | 'rules' | 'asked' | 'ship' | 'check'
/** One thing that stops a publish. `words`: Publish's own sentence. */
export interface Block { id: BlockId; label: string; words: string; field: string }
interface Entry { field?: string; label?: string; reason?: string; kind?: string; rule?: string }

const CHANNEL: Record<string, string> = { AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy' }
const TEXT = /^(title|name|description|bulletPoints|bullet_point|keywords|tags)/
const PHOTO = /^(images?$|photos?$|main_)/, CODE = /^(gtin|ean|upc|barcode|externally_assigned)/, PRICE = /^(price|basePrice)$/, CATEGORY = new Set(['categoryId', 'taxonomy_id', 'productType'])

/** What one entry of the index is about, in the words of these pages. */
export function blockOf(e: Entry, spot: Pick<Spot, 'channel' | 'languages'>): Block {
  const field = e.field ?? '', name = e.label || field, language = languageName(spot.languages[0] ?? 'en')
  const say = (id: BlockId, label: string): Block => ({ id, label, words: e.reason || `${label} is missing`, field })
  if (e.kind === 'rules-missing') return say('rules', `Rules of ${CHANNEL[spot.channel] ?? spot.channel}`)
  if (e.kind === 'category-unset' || CATEGORY.has(field)) return say('category', 'Category')
  if (e.rule === 'nexus' && TEXT.test(field)) return say('review', `Read the ${language} text`)
  if (TEXT.test(field)) return say('text', `${language} text`)
  if (PHOTO.test(field)) return say('photo', 'Photo')
  if (CODE.test(field)) return say('code', 'Bar code')
  if (PRICE.test(field)) return say('price', 'Price')
  return say('asked', name)
}
/** One entry for each thing: twelve sizes that lack one fact are one fact. */
export function blocksOf(entries: readonly Entry[], spot: Pick<Spot, 'channel' | 'languages'>): Block[] {
  const seen = new Map<string, Block>()
  for (const e of entries) { const b = blockOf(e, spot), key = b.id === 'asked' ? `asked:${b.label.toLowerCase()}` : b.id; if (!seen.has(key)) seen.set(key, b) }
  // Without a category, or without the rules of it, nobody knows what else is asked.
  return [...seen.values()]
}

const CHECKING: Block = { id: 'check', label: 'Checking…', words: 'Nexus is still looking at what the channel asks. Look again in a minute.', field: '' }
const NOBODY_SENDS = 'Nobody has chosen who sends it: Amazon or you.'

/** What would stop a publish of these products on these places. */
export async function readBlocks(units: readonly Unit[], spots: readonly Spot[]): Promise<(unit: Unit, spot: Spot) => Block[]> {
  const ids = [...new Set(units.flatMap((u) => [u.id, ...u.sizes.map((s) => s.id)]))]
  if (!ids.length || !spots.length) return () => []
  const amazon = spots.some((s) => s.channel === 'AMAZON') ? units.flatMap((u) => u.sizes.map((s) => s.id)) : []
  const [rows, senders] = await Promise.all([
    prisma.$queryRaw<Array<{ productId: string; channel: string; market: string; accountId: string | null; old: boolean; blocks: Entry[] | null }>>`
      SELECT r."productId", r.channel, r.market, r."accountId", (r."pendingSince" IS NOT NULL OR r."rulesVersion" IS DISTINCT FROM ${READINESS_RULES_VERSION}) AS old,
             jsonb_path_query_array(r.missing, '$[*] ? (@.blocks == true)') AS blocks
        FROM "ReadinessIndex" r
       WHERE r."productId" = ANY(${ids}::text[]) AND r.channel = ANY(${[...new Set(spots.map((s) => s.channel))]}::text[]) AND r.market = ANY(${[...new Set(spots.map((s) => s.market))]}::text[])
         AND r."aliasId" IS NULL AND r.standing IS DISTINCT FROM 'leftOut'`,
    amazon.length ? prisma.product.findMany({ where: { id: { in: amazon }, fulfillmentMethod: null }, select: { id: true, channelListings: { where: { channel: 'AMAZON', aliasKey: '', fulfillmentMethod: { not: null } }, select: { marketplace: true } } } }) : [],
  ])
  const at = new Map<string, typeof rows>()
  for (const r of rows) { const key = `${r.productId}|${r.channel}:${r.market}`; const list = at.get(key); if (list) list.push(r); else at.set(key, [r]) }
  const nobody = new Map(senders.map((p) => [p.id, new Set<string>(p.channelListings.map((l) => l.marketplace))] as const))
  return (unit, spot) => {
    const mine = [...new Set([unit.id, ...unit.sizes.map((s) => s.id)])].flatMap((id) => at.get(`${id}|${spot.key}`) ?? []).filter((r) => !r.accountId || r.accountId === spot.accountId)
    if (!mine.length || mine.some((r) => r.old)) return [CHECKING]
    const blocks = blocksOf(mine.flatMap((r) => r.blocks ?? []), spot)
    if (spot.channel === 'AMAZON' && unit.sizes.some((s) => { const typed = nobody.get(s.id); return typed && !typed.has(spot.market) })) blocks.push({ id: 'ship', label: 'Who sends it', words: NOBODY_SENDS, field: 'fulfillmentMethod' })
    return blocks
  }
}

/** Products at one time: each one reads its photos and its plan. */
const AT_ONCE = 6
/**
 * What Publish would say about the photos: the plan of the product as this place gets it (eBay wants one photo for all colours, an
 * address that everybody can open, …). It reads one product at a time, so a list asks it only for the ones that lack nothing else.
 */
export async function readPhotoBlocks(units: readonly Unit[], spot: Spot): Promise<Map<string, Block[]>> {
  const out = new Map<string, Block[]>(), rootOf = (u: Unit) => (u.kind === 'family' ? u.id : u.sizes[0].id)
  const planned = await mediaPlanProducts(units.map(rootOf)), todo = units.filter((u) => planned.has(rootOf(u)))
  if (!todo.length) return out
  const { mediaLayoutFor } = await import('../images/media-plan.service.js')
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, async () => {
    for (let unit = todo.shift(); unit; unit = todo.shift()) {
      const wrong = await mediaLayoutFor({ productId: rootOf(unit), channel: spot.channel as never, marketplace: spot.market, accountId: spot.accountId })
        .then((read) => (read?.layout.checks ?? []).filter((c) => c.severity === 'error').map((c) => ({ words: c.message, common: c.code === 'no-common' })), (error: unknown) => {
          // The place gets no photos of this product in this state: its own sentence. Anything else is no answer about the photos.
          if ((error as { statusCode?: number }).statusCode) return [{ words: (error as Error).message, common: false }]
          throw error
        })
      if (wrong.length) out.set(unit.id, [{ id: 'photo', label: wrong[0].common ? 'A photo for all colours' : 'Photo', words: wrong[0].words, field: 'images' }])
    }
  }))
  return out
}
