/**
 * What a price list and a product sheet say about a product, in Italian and in English. Nothing is made up: a text that is not
 * there in a language is named (`lacks`), and the other language stands in its place. Costs are read only for "Inside".
 */
import prisma from '../../db.js'
import { DEFAULT_VAT } from '../fiscal-paper.js'
import { readVatRates, vatPercentOn } from '../numbers/vat.js'
import { contentRows, type ContentRow } from './texts-read.js'
import { newest, isTestPaper, protectorsOf, type Certificate } from './papers-need.js'
import { coloursOf, readUnits, type Unit } from './units.js'

export type SheetLang = 'it' | 'en'
export type Both = Record<SheetLang, string>
export interface SheetSize { size: string; sku: string; code: string | null; here: number }
export interface SheetProduct {
  id: string; name: Both; sku: string; kind: Both | null; photo: string | null; colours: Array<{ name: Both | null; photo: string | null; sizes: SheetSize[] }>
  priceCents: number | null; costCents: number | null; vat: number; ce: string | null
  lead: Both; bullets: Record<SheetLang, string[]>; boxes: Array<{ head: Both; sub: Both }>; url: string | null
  /** Languages without a name or a text of their own. */
  lacks: SheetLang[]
}
/** The words of colours that stand on most clothes; another colour keeps its own word. */
const COLOURS: Array<[string, string]> = [['nero', 'black'], ['bianco', 'white'], ['grigio', 'grey'], ['rosso', 'red'], ['blu', 'blue'], ['azzurro', 'light blue'], ['verde', 'green'], ['giallo', 'yellow'], ['giallo fluo', 'neon yellow'], ['arancione', 'orange'], ['marrone', 'brown'], ['beige', 'beige'], ['sabbia', 'sand'], ['rosa', 'pink'], ['viola', 'purple'], ['oro', 'gold'], ['argento', 'silver'], ['antracite', 'anthracite'], ['bordeaux', 'burgundy'], ['multicolore', 'multicolour']]
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
export function colourIn(name: string): Both {
  const word = (part: string, to: SheetLang) => { const low = part.trim().toLowerCase().replace(/^gray$/, 'grey'), hit = COLOURS.find((c) => c.includes(low)); return hit ? cap(hit[to === 'it' ? 0 : 1]) : part.trim() }
  const all = (to: SheetLang) => name.split(/(\s*[/+,-]\s*)/).map((p, i) => (i % 2 ? p : word(p, to))).join('')
  return { it: all('it'), en: all('en') }
}
const KINDS: Array<[RegExp, Both]> = [
  [/ONE_PIECE|SUIT|RACING/i, { it: 'Tuta', en: 'Suit' }], [/PANT|TROUSER|JEAN/i, { it: 'Pantaloni', en: 'Trousers' }], [/GLOVE/i, { it: 'Guanti', en: 'Gloves' }], [/BOOT|SHOE|FOOTWEAR/i, { it: 'Stivali', en: 'Boots' }], [/PROTECTIVE|PROTECTOR|ARMOR|ARMOUR/i, { it: 'Protezione', en: 'Protector' }], [/HELMET/i, { it: 'Casco', en: 'Helmet' }], [/COAT|JACKET|OUTERWEAR/i, { it: 'Giacca', en: 'Jacket' }], [/VEST/i, { it: 'Gilet', en: 'Vest' }], [/BACKPACK|BAG|LUGGAGE/i, { it: 'Borsa', en: 'Bag' }], [/SHIRT/i, { it: 'Maglia', en: 'Shirt' }],
]
export const kindIn = (type: string | null): Both | null => (type ? KINDS.find(([re]) => re.test(type))?.[1] ?? null : null)
const plain = (html: string) => html.replace(/<(?:br|\/p|\/li|\/div|\/h\d)[^>]*>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, '’').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
/** The first sentences, at most `max` letters, never cut in a word. */
export function firstWords(text: string, max: number): string {
  const all = plain(text)
  if (all.length <= max) return all
  const cut = all.slice(0, max + 1), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  return end > max * 0.45 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:]$/, '')}…`
}
interface Words { name: string; description: string; bullets: string[] }
function wordsIn(row: ContentRow | undefined, lang: SheetLang): Words {
  const of = lang === 'it' ? row : row?.translations.find((t) => t.language.toLowerCase().split('-')[0] === lang)
  const list = (of as { bulletPoints?: unknown } | undefined)?.bulletPoints
  return { name: (of?.name ?? '').trim(), description: plain(of?.description ?? ''), bullets: (Array.isArray(list) ? list : []).map((b) => plain(String(b ?? ''))).filter(Boolean) }
}
const ZONES: Array<[RegExp, Both]> = [[/should|spall/i, { it: 'spalle', en: 'shoulders' }], [/elbow|gomit/i, { it: 'gomiti', en: 'elbows' }], [/back|schien/i, { it: 'schiena', en: 'back' }], [/knee|ginocch/i, { it: 'ginocchia', en: 'knees' }], [/hip|fianc|anch/i, { it: 'fianchi', en: 'hips' }], [/chest|petto|torac/i, { it: 'petto', en: 'chest' }]]
const zone = (z: string | undefined): Both => ZONES.find(([re]) => re.test(z ?? ''))?.[1] ?? { it: z ?? '', en: z ?? '' }
const AMAZON: Record<string, string> = { IT: 'it', DE: 'de', FR: 'fr', ES: 'es', UK: 'co.uk' }
/** The public page of the product: the Italian one first. Only an address that is really known. */
function pageOf(unit: Unit): string | null {
  const live = [...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].filter((l) => l.live && l.externalId)
  const amazon = live.filter((l) => l.channel === 'AMAZON' && /^[A-Z0-9]{10}$/.test(l.externalId!) && AMAZON[l.market]).sort((a, b) => Number(b.market === 'IT') - Number(a.market === 'IT'))[0]
  if (amazon) return `https://www.amazon.${AMAZON[amazon.market]}/dp/${amazon.externalId}`
  const ebay = live.filter((l) => l.channel === 'EBAY' && /^\d{9,15}$/.test(l.externalId!)).sort((a, b) => Number(b.market === 'IT') - Number(a.market === 'IT'))[0]
  return ebay ? `https://www.ebay.${ebay.market === 'IT' ? 'it' : ebay.market === 'UK' ? 'co.uk' : ebay.market.toLowerCase()}/itm/${ebay.externalId}` : null
}

export async function sheetProducts(ids: readonly string[], withCost: boolean): Promise<SheetProduct[]> {
  const direct = await readUnits({ ids }), wanted = new Map(ids.map((id, i) => [id, i])), found = direct.some((u) => u.kind === 'loose') ? (await readUnits()).filter((u) => wanted.has(u.id) || u.sizes.some((s) => wanted.has(s.id))) : direct
  const place = (u: Unit) => Math.min(...[u.id, ...u.sizes.map((s) => s.id)].map((id) => wanted.get(id) ?? Infinity)), units = [...found].sort((a, b) => place(a) - place(b)), roots = units.map((u) => (u.kind === 'family' ? u.id : u.sizes[0].id))
  const every = units.flatMap((u) => [u.id, ...u.sizes.map((s) => s.id)])
  const [rows, products, papers, rates] = await Promise.all([contentRows([...new Set(roots)]), prisma.product.findMany({ where: { id: { in: roots } }, select: { id: true, garmentClass: true, impactProtectors: true, ppeCategory: true } }), prisma.productCertificate.findMany({ where: { productId: { in: every }, deletedAt: null, replacedAt: null } }), readVatRates()])
  const facts = new Map(products.map((p) => [p.id, p])), now = new Date()
  // The price list is for shops at home: the rate of Italy that a person set, else the usual one.
  const vat = vatPercentOn(rates, 'IT', null, now.toISOString().slice(0, 10)).percent ?? DEFAULT_VAT
  return units.map((u, i): SheetProduct => {
    const row = rows.products.get(roots[i]), p = facts.get(roots[i]), it = wordsIn(row, 'it'), en = wordsIn(row, 'en'), mine = new Set([u.id, ...u.sizes.map((s) => s.id)])
    // A paper that ended is no promise to print.
    const own = papers.filter((c) => mine.has(c.productId) && (!c.expiresAt || c.expiresAt > now)) as Certificate[], test = newest(own.filter(isTestPaper)), level = test?.level ?? p?.garmentClass ?? null, rule = test?.standard?.replace(/:\d{4}$/, '') ?? (p?.garmentClass ? 'EN 17092' : null)
    const pads = p ? protectorsOf(p) : [], levels = [...new Set(pads.map((x) => String(x.level ?? '').replace(/^level\s*/i, '')).filter(Boolean))].sort()
    const boxes: SheetProduct['boxes'] = []
    if (level && rule) boxes.push({ head: { it: /^level/i.test(level) ? level.replace(/^level/i, 'Livello') : `Classe ${level}`, en: /^level/i.test(level) ? cap(level) : `Class ${level}` }, sub: { it: rule, en: rule } })
    else if (rule) boxes.push({ head: { it: 'CE', en: 'CE' }, sub: { it: rule, en: rule } })
    for (const l of levels) { const where = pads.filter((x) => String(x.level ?? '').replace(/^level\s*/i, '') === l && x.zone).map((x) => zone(x.zone)); boxes.push({ head: { it: `Livello ${l}`, en: `Level ${l}` }, sub: { it: where.map((z) => z.it).join(', ') || 'protezioni', en: where.map((z) => z.en).join(', ') || 'protectors' } }) }
    if (p?.ppeCategory) { const c = p.ppeCategory.replace(/^CAT_/, ''); boxes.push({ head: { it: `Categoria ${c}`, en: `Category ${c}` }, sub: { it: 'DPI, UE 2016/425', en: 'PPE, EU 2016/425' } }) }
    const pick = <T extends string | string[]>(own: T, other: T): T => (own.length ? own : other)
    return {
      id: u.id, name: { it: it.name || en.name || u.name.trim(), en: en.name || it.name || u.name.trim() }, sku: u.sku, kind: kindIn(u.type), photo: u.photo,
      colours: coloursOf(u).map((c) => ({ name: c.name ? colourIn(c.name) : null, photo: c.photo, sizes: c.sizes.map((s) => ({ size: s.size ?? '', sku: s.sku, code: s.code, here: Math.max(0, s.stockHere) })) })),
      priceCents: u.priceCents, costCents: withCost ? u.sizes.map((s) => s.costCents).filter((c): c is number => c !== null).sort((a, b) => b - a)[0] ?? null : null, vat,
      ce: rule ? `CE ${rule}${level ? `, ${level}` : ''}` : test ? 'CE' : null, boxes: boxes.slice(0, 4), url: pageOf(u),
      lead: { it: firstWords(pick(it.description, en.description), 170), en: firstWords(pick(en.description, it.description), 170) }, bullets: { it: pick(it.bullets, en.bullets).slice(0, 5), en: pick(en.bullets, it.bullets).slice(0, 5) },
      lacks: [...(it.name && (it.description || it.bullets.length) ? [] : ['it' as const]), ...(en.name && (en.description || en.bullets.length) ? [] : ['en' as const])],
    }
  })
}
