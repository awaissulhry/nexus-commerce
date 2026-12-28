/**
 * What a price list and a product sheet say about a product, in five languages. Nothing is made up: a text that is not there in a
 * language is named (`lacks`), and the English one stands in its place, else the Italian one. Costs are read only for "Inside".
 */
import prisma from '../../db.js'
import { DEFAULT_VAT } from '../fiscal-paper.js'
import { readVatRates, vatPercentOn } from '../numbers/vat.js'
import { contentRows, type ContentRow } from './texts-read.js'
import { daysTo, newest, isTestPaper, protectorsOf, type Certificate } from './papers-need.js'
import { coloursOf, readUnits, type Unit } from './units.js'

export const SHEET_LANGS = ['it', 'en', 'de', 'fr', 'es'] as const
export type SheetLang = (typeof SHEET_LANGS)[number]
/** The same words in every language of the sheets. */
export type Both = Record<SheetLang, string>
const say = (it: string, en: string, de: string, fr: string, es: string): Both => ({ it, en, de, fr, es })
const inAll = (make: (lang: SheetLang) => string): Both => say(make('it'), make('en'), make('de'), make('fr'), make('es'))
export interface SheetSize { size: string; sku: string; code: string | null; here: number; /** Its price for buyers; null = nobody gave it one. */ priceCents: number | null }
export interface SheetProduct {
  id: string; name: Both; sku: string; kind: Both | null; photo: string | null; colours: Array<{ name: Both | null; photo: string | null; sizes: SheetSize[] }>
  priceCents: number | null; costCents: number | null; vat: number; ce: string | null
  lead: Both; bullets: Record<SheetLang, string[]>; boxes: Array<{ head: Both; sub: Both }>; url: string | null
  /** Languages without a name or a text of their own. */
  lacks: SheetLang[]
}
/** The words of colours that stand on most clothes; another colour keeps its own word. */
const COLOURS: ReadonlyArray<Both> = [
  say('nero', 'black', 'schwarz', 'noir', 'negro'),
  say('bianco', 'white', 'weiß', 'blanc', 'blanco'),
  say('grigio', 'grey', 'grau', 'gris', 'gris'),
  say('rosso', 'red', 'rot', 'rouge', 'rojo'),
  say('blu', 'blue', 'blau', 'bleu', 'azul'),
  say('azzurro', 'light blue', 'hellblau', 'bleu clair', 'azul claro'),
  say('verde', 'green', 'grün', 'vert', 'verde'),
  say('giallo', 'yellow', 'gelb', 'jaune', 'amarillo'),
  say('giallo fluo', 'neon yellow', 'neongelb', 'jaune fluo', 'amarillo flúor'),
  say('arancione', 'orange', 'orange', 'orange', 'naranja'),
  say('marrone', 'brown', 'braun', 'marron', 'marrón'),
  say('beige', 'beige', 'beige', 'beige', 'beige'),
  say('sabbia', 'sand', 'sand', 'sable', 'arena'),
  say('rosa', 'pink', 'rosa', 'rose', 'rosa'),
  say('viola', 'purple', 'lila', 'violet', 'morado'),
  say('oro', 'gold', 'gold', 'or', 'dorado'),
  say('argento', 'silver', 'silber', 'argent', 'plateado'),
  say('antracite', 'anthracite', 'anthrazit', 'anthracite', 'antracita'),
  say('bordeaux', 'burgundy', 'bordeaux', 'bordeaux', 'burdeos'),
  say('multicolore', 'multicolour', 'mehrfarbig', 'multicolore', 'multicolor'),
]
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
export function colourIn(name: string): Both {
  // Italian and English first: "orange" and "rosa" are words of several languages.
  const find = (low: string) => COLOURS.find((c) => c.it === low || c.en === low) ?? COLOURS.find((c) => c.de === low || c.fr === low || c.es === low)
  const word = (part: string, to: SheetLang) => { const hit = find(part.trim().toLowerCase().replace(/^gray$/, 'grey')); return hit ? cap(hit[to]) : part.trim() }
  return inAll((to) => name.split(/(\s*[/+,-]\s*)/).map((p, i) => (i % 2 ? p : word(p, to))).join(''))
}
const KINDS: Array<[RegExp, Both]> = [
  [/ONE_PIECE|SUIT|RACING/i, say('Tuta', 'Suit', 'Kombi', 'Combinaison', 'Mono')], [/PANT|TROUSER|JEAN/i, say('Pantaloni', 'Trousers', 'Hose', 'Pantalon', 'Pantalón')], [/GLOVE/i, say('Guanti', 'Gloves', 'Handschuhe', 'Gants', 'Guantes')], [/BOOT|SHOE|FOOTWEAR/i, say('Stivali', 'Boots', 'Stiefel', 'Bottes', 'Botas')], [/PROTECTIVE|PROTECTOR|ARMOR|ARMOUR/i, say('Protezione', 'Protector', 'Protektor', 'Protection', 'Protección')], [/HELMET/i, say('Casco', 'Helmet', 'Helm', 'Casque', 'Casco')], [/COAT|JACKET|OUTERWEAR/i, say('Giacca', 'Jacket', 'Jacke', 'Blouson', 'Chaqueta')], [/VEST/i, say('Gilet', 'Vest', 'Weste', 'Gilet', 'Chaleco')], [/BACKPACK|BAG|LUGGAGE/i, say('Borsa', 'Bag', 'Tasche', 'Sac', 'Bolsa')], [/SHIRT/i, say('Maglia', 'Shirt', 'Shirt', 'Maillot', 'Camiseta')],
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
const CLASS = say('Classe', 'Class', 'Klasse', 'Classe', 'Clase'), LEVEL = say('Livello', 'Level', 'Stufe', 'Niveau', 'Nivel'), CATEGORY = say('Categoria', 'Category', 'Kategorie', 'Catégorie', 'Categoría')
const PADS = say('protezioni', 'protectors', 'Protektoren', 'protections', 'protecciones'), PPE = say('DPI, UE 2016/425', 'PPE, EU 2016/425', 'PSA, EU 2016/425', 'EPI, UE 2016/425', 'EPI, UE 2016/425')
const ZONES: Array<[RegExp, Both]> = [[/should|spall/i, say('spalle', 'shoulders', 'Schultern', 'épaules', 'hombros')], [/elbow|gomit/i, say('gomiti', 'elbows', 'Ellbogen', 'coudes', 'codos')], [/back|schien/i, say('schiena', 'back', 'Rücken', 'dos', 'espalda')], [/knee|ginocch/i, say('ginocchia', 'knees', 'Knie', 'genoux', 'rodillas')], [/hip|fianc|anch/i, say('fianchi', 'hips', 'Hüften', 'hanches', 'caderas')], [/chest|petto|torac/i, say('petto', 'chest', 'Brust', 'poitrine', 'pecho')]]
const zone = (z: string | undefined): Both => ZONES.find(([re]) => re.test(z ?? ''))?.[1] ?? inAll(() => z ?? '')
const AMAZON: Record<string, string> = { IT: 'it', DE: 'de', FR: 'fr', ES: 'es', UK: 'co.uk' }
/** The public page of the product: the Italian one first. Only an address that is really known. */
function pageOf(unit: Unit): string | null {
  const live = [...unit.listings, ...unit.sizes.flatMap((s) => s.listings)].filter((l) => l.live && l.externalId)
  const amazon = live.filter((l) => l.channel === 'AMAZON' && /^[A-Z0-9]{10}$/.test(l.externalId!) && AMAZON[l.market]).sort((a, b) => Number(b.market === 'IT') - Number(a.market === 'IT'))[0]
  if (amazon) return `https://www.amazon.${AMAZON[amazon.market]}/dp/${amazon.externalId}`
  const ebay = live.filter((l) => l.channel === 'EBAY' && /^\d{9,15}$/.test(l.externalId!)).sort((a, b) => Number(b.market === 'IT') - Number(a.market === 'IT'))[0]
  return ebay ? `https://www.ebay.${ebay.market === 'IT' ? 'it' : ebay.market === 'UK' ? 'co.uk' : ebay.market.toLowerCase()}/itm/${ebay.externalId}` : null
}

/**
 * The price that stands for the whole family: always one that a size really has. The one of the main product, else the most frequent
 * (the lower of two). The sizes with another price are named beside it (`pricesBeside` in `sheet-pages.ts`).
 */
export function familyPrice(main: number | null, sizes: ReadonlyArray<number | null>): number | null {
  const times = new Map<number, number>()
  for (const cents of sizes) if (cents !== null) times.set(cents, (times.get(cents) ?? 0) + 1)
  if (!times.size || (main !== null && times.has(main))) return main
  return [...times].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]
}
/** Only sizes of a family were ticked, not the family: the sheet is about these sizes, with their own price. */
export const onlyTicked = <U extends Pick<Unit, 'id' | 'kind' | 'sizes'>>(u: U, wanted: ReadonlyMap<string, unknown>): U => (u.kind !== 'family' || wanted.has(u.id) ? u : { ...u, sizes: u.sizes.filter((s) => wanted.has(s.id)) })

export async function sheetProducts(ids: readonly string[], withCost: boolean): Promise<SheetProduct[]> {
  const direct = await readUnits({ ids }), wanted = new Map(ids.map((id, i) => [id, i])), found = direct.some((u) => u.kind === 'loose') ? (await readUnits()).filter((u) => wanted.has(u.id) || u.sizes.some((s) => wanted.has(s.id))) : direct
  const place = (u: Unit) => Math.min(...[u.id, ...u.sizes.map((s) => s.id)].map((id) => wanted.get(id) ?? Infinity)), units = [...found].sort((a, b) => place(a) - place(b)).map((u) => onlyTicked(u, wanted)), roots = units.map((u) => (u.kind === 'family' ? u.id : u.sizes[0].id))
  const every = units.flatMap((u) => [u.id, ...u.sizes.map((s) => s.id)])
  const [rows, products, papers, rates] = await Promise.all([contentRows([...new Set(roots)]), prisma.product.findMany({ where: { id: { in: roots } }, select: { id: true, garmentClass: true, impactProtectors: true, ppeCategory: true } }), prisma.productCertificate.findMany({ where: { productId: { in: every }, deletedAt: null, replacedAt: null } }), readVatRates()])
  const facts = new Map(products.map((p) => [p.id, p])), now = new Date()
  // The price list is for shops at home: the rate of Italy that a person set, else the usual one.
  const vat = vatPercentOn(rates, 'IT', null, now.toISOString().slice(0, 10)).percent ?? DEFAULT_VAT
  return units.map((u, i): SheetProduct => {
    const row = rows.products.get(roots[i]), p = facts.get(roots[i]), own = Object.fromEntries(SHEET_LANGS.map((lang) => [lang, wordsIn(row, lang)])) as Record<SheetLang, Words>, mine = new Set([u.id, ...u.sizes.map((s) => s.id)])
    // A paper that ended is no promise to print.
    const valid = papers.filter((c) => mine.has(c.productId) && (!c.expiresAt || daysTo(c.expiresAt, now) >= 0)) as Certificate[], test = newest(valid.filter(isTestPaper)), level = test?.level ?? p?.garmentClass ?? null, rule = test?.standard?.replace(/:\d{4}$/, '') ?? (p?.garmentClass ? 'EN 17092' : null)
    const pads = p ? protectorsOf(p) : [], levels = [...new Set(pads.map((x) => String(x.level ?? '').replace(/^level\s*/i, '')).filter(Boolean))].sort()
    const boxes: SheetProduct['boxes'] = []
    if (level && rule) boxes.push({ head: inAll((lang) => (/^level/i.test(level) ? level.replace(/^level/i, LEVEL[lang]) : `${CLASS[lang]} ${level}`)), sub: inAll(() => rule) })
    else if (rule) boxes.push({ head: inAll(() => 'CE'), sub: inAll(() => rule) })
    for (const l of levels) { const where = pads.filter((x) => String(x.level ?? '').replace(/^level\s*/i, '') === l && x.zone).map((x) => zone(x.zone)); boxes.push({ head: inAll((lang) => `${LEVEL[lang]} ${l}`), sub: inAll((lang) => where.map((z) => z[lang]).join(', ') || PADS[lang]) }) }
    if (p?.ppeCategory) { const c = p.ppeCategory.replace(/^CAT_/, ''); boxes.push({ head: inAll((lang) => `${CATEGORY[lang]} ${c}`), sub: PPE }) }
    // Its own words, else the English ones, else the Italian ones.
    const pick = <T extends string | string[]>(lang: SheetLang, part: (w: Words) => T): T => { const all = ([lang, 'en', 'it'] as const).map((l) => part(own[l])); return all.find((w) => w.length) ?? all[0] }
    return {
      id: u.id, name: inAll((lang) => pick(lang, (w) => w.name) || u.name.trim()), sku: u.sku, kind: kindIn(u.type), photo: u.photo,
      colours: coloursOf(u).map((c) => ({ name: c.name ? colourIn(c.name) : null, photo: c.photo, sizes: c.sizes.map((s) => ({ size: s.size ?? '', sku: s.sku, code: s.code, here: Math.max(0, s.stockHere), priceCents: s.priceCents })) })),
      priceCents: familyPrice(u.priceCents, u.sizes.map((s) => s.priceCents)), costCents: withCost ? u.sizes.map((s) => s.costCents).filter((c): c is number => c !== null).sort((a, b) => b - a)[0] ?? null : null, vat,
      ce: rule ? `CE ${rule}${level ? `, ${level}` : ''}` : test ? 'CE' : null, boxes: boxes.slice(0, 4), url: pageOf(u),
      lead: inAll((lang) => firstWords(pick(lang, (w) => w.description), 170)), bullets: Object.fromEntries(SHEET_LANGS.map((lang) => [lang, pick(lang, (w) => w.bullets).slice(0, 5)])) as Record<SheetLang, string[]>,
      lacks: SHEET_LANGS.filter((lang) => !own[lang].name || !(own[lang].description || own[lang].bullets.length)),
    }
  })
}
