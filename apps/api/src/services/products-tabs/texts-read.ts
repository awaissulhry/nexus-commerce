/**
 * Products › AI texts, step 1: where are texts empty? Every product (a family counts once) against every place where the business
 * sells, one number each: how many of the texts that place takes are empty. The words come from the one content store
 * (`content-resolver.ts`): a listing's own text, else the shared text in the language of the place. A text that shows only
 * because another language fills in is EMPTY here.
 */
import prisma from '../../db.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { contentAiProblem } from '../content/content-ai.js'
import { convertCentsToEur } from '../fx-rate.service.js'
import { estimateCallCostUSD } from '../ai/budget.service.js'
import { effectiveGlossary } from '../ai/terminology.service.js'
import { getProviderForFeature, resolveModelForFeature } from '../ai/model-resolver.service.js'
import { contentListing } from '../pim/content-read.js'
import { resolveContentBatch, type ContentProduct } from '../pim/content-resolver.js'
import { coloursOf, readUnits, sameSize, sizeWord, type Unit } from './units.js'
import { FIELD_OF, placesOf, readSpots, TEXT_KINDS, type Place, type TextKind } from './places.js'
import { isDraft } from './facts-read.js'

/** What stands at one place for one field: the text a buyer sees, and the listings that show none. */
export interface Standing { text: string; missing: boolean; /** The listing has this text of its own; else it is the shared one. */ own: boolean }
export const asText = (kind: TextKind, value: unknown, channel = ''): string => {
  if (Array.isArray(value)) return value.map((v) => String(v ?? '').trim()).filter(Boolean).join(kind === 'bullets' ? '\n' : channel === 'ETSY' ? ', ' : ' ')
  return typeof value === 'string' ? value.trim() : ''
}
const words = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()

const PRODUCT = { id: true, workspaceId: true, parentId: true, name: true, description: true, bulletPoints: true, keywords: true, categoryAttributes: true, variantAttributes: true, translations: true } as const
const LISTING = { id: true, productId: true, workspaceId: true, channel: true, marketplace: true, region: true, channelConnectionId: true, aliasId: true, aliasKey: true, listingStatus: true, title: true, description: true, titleOverride: true, descriptionOverride: true, bulletPointsOverride: true, followMasterTitle: true, followMasterDescription: true, followMasterBulletPoints: true, translations: true } as const

export type ContentRow = Awaited<ReturnType<typeof contentRows>>['products'] extends Map<string, infer R> ? R : never
export async function contentRows(ids: readonly string[]) {
  const [products, listings] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: [...ids] } }, select: PRODUCT }),
    prisma.channelListing.findMany({ where: { productId: { in: [...ids] }, aliasKey: '' }, select: LISTING }),
  ])
  const byProduct = new Map<string, typeof listings>()
  for (const l of listings) byProduct.set(l.productId, [...(byProduct.get(l.productId) ?? []), l])
  return { products: new Map(products.map((p) => [p.id, p])), listings: byProduct }
}
export type ContentRows = Awaited<ReturnType<typeof contentRows>>
export const listingAt = (rows: ContentRows, productId: string, place: Pick<Place, 'channel' | 'market' | 'accountId'>) => {
  const all = (rows.listings.get(productId) ?? []).filter((l) => l.channel === place.channel && l.marketplace === place.market)
  return all.find((l) => l.channelConnectionId === place.accountId) ?? all[0] ?? null
}

/** The four texts of one product row at one place, in its language. */
export function standingOf(rows: ContentRows, productId: string, place: Place, spotLanguages: readonly string[]): Record<TextKind, Standing> {
  const product = rows.products.get(productId)!, parent = product.parentId ? rows.products.get(product.parentId) ?? null : null
  const row = listingAt(rows, productId, place)
  const coordinate = { channel: place.channel, market: place.market, ...(row?.channelConnectionId ? { accountId: row.channelConnectionId } : {}) }
  const listing = row ? contentListing(product, row, coordinate, spotLanguages) : null
  const fields = TEXT_KINDS.map((k) => FIELD_OF[k])
  const [found] = resolveContentBatch({ members: [{ product: product as unknown as ContentProduct, parent: parent as unknown as ContentProduct | null, listing, localizableKeys: fields }], fields, addresses: [{ requested: place.language, ...(listing ? { coordinate } : {}) }] })
  return Object.fromEntries(TEXT_KINDS.map((k) => {
    const content = found.fields[FIELD_OF[k]], text = asText(k, content?.value, place.channel)
    // Another language fills in: nothing stands there in the language of the buyers.
    const own = content?.language === place.language
    return [k, { text: own ? text : '', missing: !own || !words(text), own: own && content?.tier === 'pin' }]
  })) as Record<TextKind, Standing>
}

/** The product rows whose words a buyer sees at a place: on Amazon every listed size has its own page, elsewhere the family is one page. */
export function speakersAt(unit: Unit, place: Pick<Place, 'channel' | 'market' | 'accountId'>, rows: ContentRows): string[] {
  const sizes = unit.sizes.map((s) => s.id)
  if (unit.kind === 'loose') return place.channel === 'AMAZON' || sizes.length === 1 ? sizes : [sizes[0]]
  if (place.channel !== 'AMAZON') return [unit.id]
  const listed = sizes.filter((id) => { const l = listingAt(rows, id, place); return l && l.listingStatus !== 'ENDED' })
  return [unit.id, ...listed]
}
/** What stands there for the whole product: the family's own text, else the text of its first size; missing when one of its pages has none. */
export function unitStanding(unit: Unit, place: Place, rows: ContentRows, languages: readonly string[]): Record<TextKind, Standing> {
  const all = speakersAt(unit, place, rows).map((id) => standingOf(rows, id, place, languages))
  // The parent of a family has no page of its own on Amazon: when every size has its text, nothing is empty.
  const pages = place.channel === 'AMAZON' && unit.kind === 'family' && all.length > 1 ? all.slice(1) : all
  return Object.fromEntries(TEXT_KINDS.map((k) => [k, { text: all.find((a) => a[k].text)?.[k].text ?? '', missing: pages.some((a) => a[k].missing), own: all.some((a) => a[k].own) }])) as Record<TextKind, Standing>
}

export interface TextRow { id: string; kind: Unit['kind']; name: string; sku: string; colours: string; photo: string | null; isNew: boolean; held: string | null; /** By place: how many of its texts are empty; null = not sold there. */ empty: Array<number | null> }
export interface TextsPage {
  places: Array<Pick<Place, 'key' | 'channel' | 'market' | 'language' | 'languageName' | 'kinds'>>
  rows: TextRow[]
  ai: { problem: string | null; /** Euro cents and seconds for one text; null = the price of this model is not known. */ centsPerText: number | null; secondsPerPlace: number; atOnce: number }
  voice: { brand: string | null; text: string | null; never: number }
  /** Texts that are written and wait for a person. */
  open: { runId: string; read: number; all: number; at: string } | null
  at: string
}

/** One request writes the four texts of one place, with the English lines: about this much goes in and comes out. */
const PROMPT_LETTERS = 3_600, ANSWER_TOKENS = 1_500
export const AT_ONCE = 3
async function price() {
  const problem = await contentAiProblem('listing-content')
  if (problem) return { problem, centsPerText: null }
  const provider = await getProviderForFeature('listing-content').catch(() => null)
  if (!provider) return { problem: 'There is no AI key on this server.', centsPerText: null }
  const usd = estimateCallCostUSD({ prompt: 'x'.repeat(PROMPT_LETTERS), maxOutputTokens: ANSWER_TOKENS, provider: provider.name, model: await resolveModelForFeature('listing-content', provider) })
  const eur = await convertCentsToEur(prisma as never, 'USD', 100).then((c) => c / 100).catch(() => null)
  return { problem: null, centsPerText: eur === null || !(eur > 0) ? null : (usd * 100 * eur) / 4 }
}

const kept = new WorkspaceCache<string, { until: number; page: Promise<{ units: Unit[]; rows: ContentRows }> }>(4)
export const forgetTexts = () => kept.clear()
export async function catalogue() {
  const now = Date.now(), there = kept.get('all')
  if (there && there.until > now) return there.page
  const page = readUnits().then(async (units) => ({ units, rows: await contentRows([...new Set(units.flatMap((u) => [u.id, ...u.sizes.map((s) => s.id)]))]) }))
  kept.set('all', { until: now + 15_000, page })
  page.catch(() => kept.delete('all'))
  return page
}

/** `also`: places that a person asked for ("Not listed yet" sends a product here), although it is not listed there. */
export async function textsPage(also: ReadonlyArray<{ productId: string; spot: string }> = []): Promise<TextsPage> {
  const [spots, { units, rows }, no, cost, open] = await Promise.all([readSpots(), catalogue(), prisma.productPlaceNo.findMany({ select: { productId: true, channel: true, marketplace: true } }), price(), openRun()])
  const places = placesOf(spots), languages = new Map(spots.map((s) => [s.key, s.languages])), never = new Set(no.map((n) => `${n.productId}|${n.channel}:${n.marketplace}`)), asked = new Set(also.map((a) => `${a.productId}|${a.spot}`))
  const list = units.map((u): TextRow => {
    const listed = new Set([...u.listings, ...u.sizes.flatMap((s) => s.listings)].filter((l) => l.status !== 'ENDED').map((l) => `${l.channel}:${l.market}`))
    const isNew = !listed.size || isDraft(u)
    const held = u.name.trim() ? null : 'It has no name yet. Give it a name first.'
    return {
      id: u.id, kind: u.kind, name: u.name.trim(), sku: u.sku, colours: coloursOf(u).map((c) => c.name).filter(Boolean).join(', '), photo: u.photo, isNew, held,
      empty: places.map((p) => {
        const spot = `${p.channel}:${p.market}`
        if (!asked.has(`${u.id}|${spot}`) && (never.has(`${u.id}|${spot}`) || !(isNew || listed.has(spot)))) return null
        const now = unitStanding(u, p, rows, languages.get(spot)!)
        return p.kinds.filter((k) => now[k].missing).length
      }),
    }
  })
  const brands = new Map<string, number>()
  for (const u of units) if (u.brand) brands.set(u.brand, (brands.get(u.brand) ?? 0) + 1)
  const brand = [...brands].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  const [voices, glossary] = await Promise.all([
    prisma.brandVoice.findMany({ where: { isActive: true, OR: [{ brand }, { brand: null }] }, select: { brand: true, body: true, english: true }, orderBy: { updatedAt: 'desc' } }),
    prisma.terminologyPreference.findMany({ where: { OR: [{ brand: null }, ...(brand ? [{ brand }] : [])] } }),
  ])
  const voice = voices.find((v) => v.brand === brand) ?? voices[0] ?? null
  return {
    places: places.map(({ key, channel, market, language, languageName: name, kinds }) => ({ key, channel, market, language, languageName: name, kinds })),
    rows: list.filter((r) => asked.size ? also.some((a) => a.productId === r.id) || r.empty.some((n) => n) : r.empty.some((n) => n)).sort((a, b) => Number(!!a.held) - Number(!!b.held) || Number(b.isNew) - Number(a.isNew) || a.name.localeCompare(b.name)),
    ai: { problem: cost.problem, centsPerText: cost.centsPerText, secondsPerPlace: 14, atOnce: AT_ONCE },
    voice: { brand: voice?.brand ?? brand, text: voice?.english ?? voice?.body ?? null, never: new Set(effectiveGlossary(glossary, brand).flatMap((g) => g.avoid)).size },
    open, at: new Date().toISOString(),
  }
}

/** The newest run that still has a text nobody read. */
async function openRun(): Promise<TextsPage['open']> {
  const run = await prisma.aiTextRun.findFirst({ where: { expiresAt: { gt: new Date() }, drafts: { some: { state: { in: ['WAITS', 'WRITING', 'READY', 'FAILED'] } } } }, orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true, drafts: { select: { state: true } } } })
  return run ? { runId: run.id, read: run.drafts.filter((d) => d.state === 'TAKEN' || d.state === 'LEFT').length, all: run.drafts.length, at: run.createdAt.toISOString() } : null
}

// ── what the AI may say ─────────────────────────────────────────────────────────────────────────────────────────

export interface Fact { key: string; label: string; value: string }
/** Keys that are plumbing of a channel or of Nexus, not facts for a buyer. */
const NOT_FACTS = /^(?:variations|model_number|supplier_declared|batteries|list_price|condition|gift|item_package|package_|number_of_items|unit_count|externally_|merchant_|fulfil|ghs|hazmat|parentage|child_parent|recommended_browse|.*_url$|.*_id$|.*_gpsr.*)/i
const label = (key: string) => { const t = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().trim(); return t[0].toUpperCase() + t.slice(1) }
const valueText = (value: unknown): string => {
  if (value === null || value === undefined || value === false || value === '') return ''
  if (value === true) return 'yes'
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join(', ')
  if (typeof value === 'object') { const o = value as Record<string, unknown>; return valueText(o.value ?? o.name ?? (o.amount !== undefined ? `${String(o.amount)} ${valueText(o.unit)}` : '')) }
  return String(value).trim()
}
export async function factsOf(unit: Unit): Promise<{ facts: Fact[]; /** Everything the product says about itself: a claim is looked up here. */ said: string }> {
  const p = await prisma.product.findUniqueOrThrow({ where: { id: unit.id }, include: { certificates: { where: { deletedAt: null, replacedAt: null } }, family: { select: { label: true } } } })
  const attributes = (p.categoryAttributes ?? {}) as Record<string, unknown>, facts: Fact[] = []
  const add = (key: string, name: string, value: unknown) => { const v = valueText(value); if (v && !facts.some((f) => f.key === key)) facts.push({ key, label: name, value: v.length > 300 ? `${v.slice(0, 299)}…` : v }) }
  add('brand', 'Brand', unit.brand); add('kind', 'Kind', unit.type ? label(unit.type) : null)
  for (const [key, value] of Object.entries(attributes)) if (!NOT_FACTS.test(key)) add(key, label(key), value)
  const colours = coloursOf(unit).map((c) => c.name).filter(Boolean), sizes = unit.sizes.map((s) => s.size).filter((s): s is string => !!s).filter((s, i, all) => all.findIndex((x) => sameSize(x, s)) === i)
  add('colours', 'Colours', colours); add('sizes', 'Sizes', sizes.length > 3 ? `${sizes[0]} to ${sizes[sizes.length - 1]}` : sizes.map((s) => sizeWord(s)))
  add('garmentClass', 'Class', p.garmentClass ? `EN 17092 class ${p.garmentClass}` : null)
  add('protectors', 'Protectors', Array.isArray(p.impactProtectors) ? (p.impactProtectors as Array<Record<string, unknown>>).map((x) => [x.zone, x.standard, x.level ? `level ${String(x.level)}` : ''].filter(Boolean).join(' ')) : null)
  add('certificates', 'Certificates', p.certificates.map((c) => [c.certType, c.standard].filter(Boolean).join(' ')))
  if (p.weightValue) add('weight', 'Weight', `${Number(p.weightValue)} ${p.weightUnit ?? ''}`)
  const said = [p.name, p.description, ...p.bulletPoints, ...p.keywords, ...facts.map((f) => f.value), ...unit.sizes.map((s) => s.size)].filter(Boolean).join('\n')
  return { facts, said: p.certificates.length || p.garmentClass || p.notifiedBodyNumber ? `${said}\nCE` : said }
}
