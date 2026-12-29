/**
 * The pages of a price list or of product sheets as a plain list of marks (box, words, picture, bars), in points. Two painters draw
 * it: the PDF (`sheet-pdf.ts`) and the window (SVG). So what a person sees is what comes out of the printer. Pure; how wide a word
 * is comes from outside (the font).
 */
import { eanBits, eanOf } from './ean13.js'
import { packCards } from './sheet-pack.js'
import type { Both, SheetLang, SheetProduct, SheetSize } from './sheet-data.js'

export type Mark =
  | { k: 'box'; x: number; y: number; w: number; h: number; r?: number; fill?: string; line?: string; lw?: number }
  | { k: 'text'; x: number; y: number; t: string; z: number; b?: 1; c: string; a?: 'end' | 'middle' }
  | { k: 'photo'; x: number; y: number; w: number; h: number; r: number; src: string }
  | { k: 'bars'; x: number; y: number; w: number; h: number; bits: string }
  | { k: 'qr'; x: number; y: number; w: number; n: number; bits: string }
export interface SheetPage { w: number; h: number; lang: SheetLang; label: string; marks: Mark[] }
export interface SheetAsk {
  kind: 'LIST' | 'SHEET'; who: 'SHOPS' | 'INSIDE' | 'PUBLIC'; lang: SheetLang | 'both'; photo: boolean; price: boolean; codes: boolean; papers: boolean
  /** % less than the buyers' price without VAT. */
  percent: number; paper: 'A4' | 'LETTER' | 'A5'; title: string; until: string | null; minOrder: string; delivery: string
}
export interface SheetHouse { name: string; mail: string | null; logo: string | null }
export type Measure = (text: string, size: number, bold: boolean) => number
export type QrOf = (url: string) => { n: number; bits: string }

/** White between two codes: a scanner needs it to see where one begins. A code is then as wide as the smallest one shops can read. */
const QUIET = 2.4
const INK = '#1c2530', SOFT = '#5b6573', RULE = '#dfe4ea', WASH = '#f3f5f8', ACCENT = '#164a9e', RED = '#7d2621', WHITE = '#ffffff'
const T = {
  it: { SHOPS: 'Listino per i negozi', INSIDE: 'Listino interno', PUBLIC: 'I nostri prodotti', until: 'valido fino al', net: 'per il negozio, senza IVA', rrp: 'consigliato al pubblico', vat: 'IVA inclusa', cost: 'costo', here: 'pezzi qui', page: 'Pagina', of: 'di', size: 'Taglia', sizes: 'Taglie', colour: 'Colore', code: 'Codice', bar: 'Codice a barre', min: 'Ordine minimo', way: 'Consegna', only: 'SOLO PER NOI', products: ['prodotto', 'prodotti'], sizeCount: ['taglia', 'taglie'], none: 'manca', unknown: 'non noto', onPage: 'pagina', see: 'Vedi online', one: 'unica' },
  en: { SHOPS: 'Price list for shops', INSIDE: 'Inside price list', PUBLIC: 'Our products', until: 'good until', net: 'for the shop, without VAT', rrp: 'price for buyers', vat: 'with VAT', cost: 'cost', here: 'pieces here', page: 'Page', of: 'of', size: 'Size', sizes: 'Sizes', colour: 'Colour', code: 'SKU', bar: 'Bar code', min: 'Smallest order', way: 'Delivery', only: 'ONLY FOR US', products: ['product', 'products'], sizeCount: ['size', 'sizes'], none: 'missing', unknown: 'not known', onPage: 'page', see: 'See it online', one: 'one size' },
  de: { SHOPS: 'Preisliste für Händler', INSIDE: 'Interne Preisliste', PUBLIC: 'Unsere Produkte', until: 'gültig bis', net: 'Händlerpreis, netto', rrp: 'UVP', vat: 'inkl. MwSt.', cost: 'Einkaufspreis', here: 'Stück hier', page: 'Seite', of: 'von', size: 'Größe', sizes: 'Größen', colour: 'Farbe', code: 'Artikelnr.', bar: 'Strichcode', min: 'Mindestbestellung', way: 'Lieferung', only: 'NUR FÜR UNS', products: ['Produkt', 'Produkte'], sizeCount: ['Größe', 'Größen'], none: 'fehlt', unknown: 'nicht bekannt', onPage: 'Seite', see: 'Online ansehen', one: 'Einheitsgröße' },
  fr: { SHOPS: 'Tarif pour les magasins', INSIDE: 'Tarif interne', PUBLIC: 'Nos produits', until: 'valable jusqu’au', net: 'pour le magasin, hors TVA', rrp: 'prix public conseillé', vat: 'TVA comprise', cost: 'coût', here: 'pièces ici', page: 'Page', of: 'sur', size: 'Taille', sizes: 'Tailles', colour: 'Couleur', code: 'Réf.', bar: 'Code-barres', min: 'Commande minimum', way: 'Livraison', only: 'POUR NOUS SEULEMENT', products: ['produit', 'produits'], sizeCount: ['taille', 'tailles'], none: 'manque', unknown: 'inconnu', onPage: 'page', see: 'Voir en ligne', one: 'taille unique' },
  es: { SHOPS: 'Lista de precios para tiendas', INSIDE: 'Lista de precios interna', PUBLIC: 'Nuestros productos', until: 'válida hasta el', net: 'para la tienda, sin IVA', rrp: 'PVP recomendado', vat: 'IVA incluido', cost: 'coste', here: 'piezas aquí', page: 'Página', of: 'de', size: 'Talla', sizes: 'Tallas', colour: 'Color', code: 'Ref.', bar: 'Código de barras', min: 'Pedido mínimo', way: 'Entrega', only: 'SOLO PARA NOSOTROS', products: ['producto', 'productos'], sizeCount: ['talla', 'tallas'], none: 'falta', unknown: 'no se conoce', onPage: 'página', see: 'Ver en línea', one: 'talla única' },
} as const
const LOCALE: Record<SheetLang, string> = { it: 'it-IT', en: 'en-IE', de: 'de-DE', fr: 'fr-FR', es: 'es-ES' }
/** The language of the title, the file and the mail: "both" is Italian with English behind it. */
export const firstLang = (lang: SheetAsk['lang']): SheetLang => (lang === 'both' ? 'it' : lang)
export const titleFor = (who: SheetAsk['who'], lang: SheetLang) => T[lang][who]
export const money = (cents: number, lang: SheetLang) => new Intl.NumberFormat(LOCALE[lang], { style: 'currency', currency: 'EUR', useGrouping: true }).format(cents / 100).replace(/[\u00a0\u202f]/g, ' ')
/** Without VAT, less the percent, to 10 cents. */
export const shopPrice = (cents: number, vat: number, percent: number) => Math.round((cents / (1 + vat / 100)) * (1 - percent / 100) / 10) * 10
/** "Inverno 2027": December belongs to the winter of the next year. */
export function seasonOf(now: Date, lang: SheetLang): string {
  const m = now.getUTCMonth(), y = now.getUTCFullYear() + (m === 11 ? 1 : 0), i = m === 11 || m < 2 ? 0 : m < 5 ? 1 : m < 8 ? 2 : 3
  return `${{ it: ['Inverno', 'Primavera', 'Estate', 'Autunno'], en: ['Winter', 'Spring', 'Summer', 'Autumn'], de: ['Winter', 'Frühling', 'Sommer', 'Herbst'], fr: ['Hiver', 'Printemps', 'Été', 'Automne'], es: ['Invierno', 'Primavera', 'Verano', 'Otoño'] }[lang][i]} ${y}`
}
const dayIn = (iso: string, lang: SheetLang) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-GB' : LOCALE[lang], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const count = (n: number, words: readonly [string, string] | readonly string[]) => `${n} ${words[n === 1 ? 0 : 1]}`

/** The sizes that cost other money than the family, each price once, the lowest first. A colour stands beside a size only where the colours differ. */
export function pricesBeside(p: SheetProduct, lang: SheetLang): Array<{ cents: number; sizes: string[] }> {
  const all = p.colours.flatMap((c) => c.sizes.map((z) => ({ cents: z.priceCents, size: z.size || T[lang].one, colour: c.name?.[lang] ?? '' }))), out = new Map<number, string[]>()
  for (const z of all) {
    if (z.cents === null || z.cents === p.priceCents) continue
    const word = all.every((o) => o.size !== z.size || o.cents === z.cents) ? z.size : [z.colour, z.size].filter(Boolean).join(' '), names = out.get(z.cents) ?? []
    out.set(z.cents, names.includes(word) ? names : [...names, word])
  }
  return [...out].sort((a, b) => a[0] - b[0]).map(([cents, sizes]) => ({ cents, sizes }))
}

export function sheetPages(products: readonly SheetProduct[], ask: SheetAsk, house: SheetHouse, measure: Measure, qrOf: QrOf, now: Date): SheetPage[] {
  // A5 is the same A4 page, smaller: nothing moves.
  const W = ask.paper === 'LETTER' ? 612 : 595.28, H = ask.paper === 'LETTER' ? 792 : 841.89, u = W / 100, X = 5.6 * u, Y = 5.2 * u, R = W - X, IN = R - X, FOOT = H - Y - 3.8 * u
  const pages: SheetPage[] = []
  const wrap = (text: string, w: number, z: number, b = false, max = 99): string[] => {
    const lines: string[] = []; let line = ''
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (measure(next, z, b) <= w || !line) { line = next; continue }
      lines.push(line); line = word
      if (lines.length === max) break
    }
    if (lines.length < max && line) lines.push(line)
    const all = lines.join(' ').length >= text.replace(/\s+/g, ' ').trim().length
    return lines.map((l, i) => (measure(l, z, b) > w || (!all && i === lines.length - 1) ? short(all ? l : `${l}…`, w, z, b) : l))
  }
  const short = (t: string, w: number, z: number, b = false) => { if (measure(t, z, b) <= w) return t; let s = t.replace(/…$/, ''); while (s && measure(`${s}…`, z, b) > w) s = s.slice(0, -1); return `${s.trimEnd()}…` }
  /** Smaller letters before a cut one: "14 de febrero de…" would lose the year of the price list. */
  const fitting = (t: string, w: number, z: number, least: number) => Math.max(least, Math.min(z, (z * w * 0.998) / Math.max(1, measure(t, z, true)))) // a hair less, or the sum of the letters rounds over the edge
  const say = (m: Mark[], x: number, y: number, t: string, z: number, c = INK, more: { b?: boolean; a?: 'end' | 'middle' } = {}) => { m.push({ k: 'text', x, y, t, z, c, ...(more.b ? { b: 1 as const } : {}), ...(more.a ? { a: more.a } : {}) }) }
  const photo = (m: Mark[], x: number, y: number, w: number, src: string | null, r: number, ground = WASH) => { m.push({ k: 'box', x, y, w, h: w, r, fill: ground }); if (src) m.push({ k: 'photo', x, y, w, h: w, r, src }) }
  const page = (lang: SheetLang, label: string, wash = 0): Mark[] => {
    const m: Mark[] = [{ k: 'box', x: 0, y: 0, w: W, h: H, fill: WHITE }], t = T[lang]
    if (wash) m.push({ k: 'box', x: 0, y: 0, w: W, h: wash, fill: WASH })
    if (house.logo) m.push({ k: 'photo', x: X, y: Y, w: 4.4 * u, h: 4.4 * u, r: 0.8 * u, src: house.logo })
    else { m.push({ k: 'box', x: X, y: Y, w: 4.4 * u, h: 4.4 * u, r: 0.8 * u, fill: INK }); say(m, X + 2.2 * u, Y + 3.1 * u, house.name.charAt(0).toUpperCase(), 2.5 * u, WHITE, { b: true, a: 'middle' }) }
    say(m, X + 5.8 * u, Y + 3.1 * u, short(house.name, 48 * u, 2.6 * u, true), 2.6 * u, INK, { b: true })
    const season = seasonOf(now, lang); say(m, R, Y + 2.9 * u, season, 1.9 * u, SOFT, { a: 'end' })
    if (ask.who === 'INSIDE') { const w = measure(t.only, 1.9 * u, true) + 2.4 * u, x = R - measure(season, 1.9 * u, false) - 1.6 * u - w; m.push({ k: 'box', x, y: Y + 0.7 * u, w, h: 3.1 * u, r: 0.6 * u, fill: RED }); say(m, x + w / 2, Y + 2.9 * u, t.only, 1.9 * u, WHITE, { b: true, a: 'middle' }) }
    m.push({ k: 'box', x: X, y: Y + 6.4 * u, w: IN, h: 0.3 * u, fill: INK })
    pages.push({ w: W, h: H, lang, label, marks: m })
    return m
  }
  const TOP = Y + 6.7 * u
  const foot = (from: number) => { const mine = pages.slice(from); mine.forEach((p, i) => { p.marks.push({ k: 'box', x: X, y: FOOT, w: IN, h: 0.7, fill: RULE }); if (house.mail) say(p.marks, X, FOOT + 3 * u, house.mail, 1.65 * u, SOFT); say(p.marks, R, FOOT + 3 * u, `${T[p.lang].page} ${i + 1} ${T[p.lang].of} ${mine.length}`, 1.65 * u, SOFT, { a: 'end' }) }) }
  /** A code with its bars; a number that is no EAN stands alone. */
  const code = (m: Mark[], x: number, y: number, w: number, h: number, z: SheetSize, size: number, lang: SheetLang, middle: boolean) => {
    const ean = eanOf(z.code)
    if (ean) m.push({ k: 'bars', x, y, w, h, bits: eanBits(ean) })
    say(m, middle ? x + w / 2 : x, y + (ean ? h + size * 1.12 : size * 1.5), ean ?? z.code ?? T[lang].none, size, SOFT, middle ? { a: 'middle' } : {})
  }
  const price = (p: SheetProduct, lang: SheetLang): { big: string; bigWords: string; small: string; smallWords: string } => {
    const t = T[lang], full = p.priceCents === null ? t.unknown : money(p.priceCents, lang)
    if (ask.who === 'PUBLIC') return { big: full, bigWords: t.vat, small: '', smallWords: '' }
    if (ask.who === 'INSIDE') return { big: p.costCents === null ? t.unknown : money(p.costCents, lang), bigWords: t.cost, small: String(p.colours.reduce((n, c) => n + c.sizes.reduce((k, s) => k + s.here, 0), 0)), smallWords: t.here }
    return { big: p.priceCents === null ? t.unknown : money(shopPrice(p.priceCents, p.vat, ask.percent), lang), bigWords: t.net, small: full, smallWords: t.rrp }
  }
  /** The other prices as lines under the price: "3XL 88,50 €", and on the right the one for buyers. */
  const beside = (p: SheetProduct, lang: SheetLang, w: number, z: number): Array<{ left: string; right: string }> => (ask.who === 'INSIDE' ? [] : pricesBeside(p, lang).flatMap(({ cents, sizes }) => {
    const shop = ask.who === 'SHOPS', ls = wrap(`${sizes.join(', ')} ${money(shop ? shopPrice(cents, p.vat, ask.percent) : cents, lang)}`, shop ? w * 0.68 : w, z)
    return ls.map((left, i) => ({ left, right: shop && i === ls.length - 1 ? money(cents, lang) : '' }))
  }))
  const colourName = (c: { name: Both | null }, lang: SheetLang) => c.name?.[lang] ?? ''

  // ── the price list ─────────────────────────────────────────────────────────────────────────────
  type Line = { h: number; /** Never the last one on a page: a colour stands with its first sizes. */ keep?: true; draw: (m: Mark[], x: number, y: number, w: number) => void }
  const PAD = 1.4 * u, HALF = (IN - 2.2 * u) / 2
  /** `wide`: over the whole page, six sizes in a row and the price beside the name. */
  function card(p: SheetProduct, lang: SheetLang, wide: boolean): { top: Line[]; lines: Line[]; again: Line } {
    const t = T[lang], inW = (wide ? IN : HALF) - 2 * PAD, per = wide ? 6 : 3, side = wide && ask.price ? HALF - 2 * PAD : 0, pic = ask.photo ? 12 * u : 0, gap = pic ? 1.6 * u : 0, tw = inW - pic - gap - (side ? side + 2 * u : 0)
    const name = wrap(p.name[lang], tw, 2.35 * u, true, 2), subs = [short([p.kind?.[lang], p.sku].filter(Boolean).join(' · '), tw, 1.7 * u), ...(ask.papers && p.ce ? [short(p.ce, tw, 1.7 * u)] : []), ...(p.colours.some((c) => c.name) ? wrap(p.colours.map((c) => colourName(c, lang)).filter(Boolean).join(', '), tw, 1.7 * u, false, 2) : [])], textH = name.length * 2.8 * u + subs.length * 2.3 * u
    const more = ask.price ? beside(p, lang, (side || inW) - 2.6 * u, 1.7 * u) : [], boxH = 6.3 * u + (more.length ? 0.7 * u + more.length * 2.3 * u : 0), topH = Math.max(pic, textH, side ? boxH : 0)
    const top: Line[] = [{ h: topH + 1.1 * u, draw: (m, x, y) => { if (pic) photo(m, x, y, pic, p.photo, 1 * u); let at = y + (topH - textH) / 2; const tx = x + pic + gap; for (const l of name) { say(m, tx, at + 2.2 * u, l, 2.35 * u, INK, { b: true }); at += 2.8 * u } for (const l of subs) { say(m, tx, at + 1.7 * u, l, 1.7 * u, SOFT); at += 2.3 * u } } }]
    if (ask.price) { const v = price(p, lang), draw: Line['draw'] = (m, x, y, iw) => { m.push({ k: 'box', x, y, w: iw, h: boxH, r: 0.8 * u, fill: WASH }); say(m, x + 1.3 * u, y + 3.3 * u, v.big, 2.7 * u, INK, { b: true }); say(m, x + 1.3 * u, y + 5.4 * u, short(v.bigWords, iw * 0.52, 1.6 * u), 1.6 * u, SOFT); if (v.small) { say(m, x + iw - 1.3 * u, y + 3.3 * u, v.small, 2 * u, INK, { b: true, a: 'end' }); say(m, x + iw - 1.3 * u, y + 5.4 * u, short(v.smallWords, iw * 0.44, 1.6 * u), 1.6 * u, SOFT, { a: 'end' }) } more.forEach((l, i) => { const at = y + 8.3 * u + i * 2.3 * u; say(m, x + 1.3 * u, at, l.left, 1.7 * u, INK, { b: true }); if (l.right) say(m, x + iw - 1.3 * u, at, l.right, 1.7 * u, INK, { b: true, a: 'end' }) }) }
      if (side) { const [head] = top; top[0] = { h: head.h, draw: (m, x, y, iw) => { head.draw(m, x, y, iw); draw(m, x + iw - side, y + (topH - boxH) / 2, side) } } } else top.push({ h: boxH + 1.1 * u, draw }) }
    const lines: Line[] = []
    for (const c of p.colours) {
      if (ask.codes) {
        if (c.name) lines.push({ h: 2.3 * u, keep: true, draw: (m, x, y) => say(m, x, y + 1.6 * u, colourName(c, lang), 1.6 * u, INK, { b: true }) })
        for (let i = 0; i < c.sizes.length; i += per) { const row = c.sizes.slice(i, i + per); lines.push({ h: 6.6 * u, draw: (m, x, y, iw) => { const cw = (iw - (per - 1) * QUIET * u) / per; row.forEach((z, k) => { const cx = x + k * (cw + QUIET * u); const wide = ask.who === 'INSIDE' ? cw - measure(String(z.here), 1.6 * u, false) - 0.8 * u : cw, zs = fitting(z.size || t.one, wide, 1.6 * u, 1 * u); say(m, cx, y + 1.6 * u, short(z.size || t.one, wide, zs, true), zs, INK, { b: true }); if (ask.who === 'INSIDE') say(m, cx + cw, y + 1.6 * u, String(z.here), 1.6 * u, SOFT, { a: 'end' }); code(m, cx, y + 2.1 * u, cw, 2.4 * u, z, 1.3 * u, lang, false) }) } }) }
      } else for (const l of wrap(`${colourName(c, lang) ? `${colourName(c, lang)}: ` : ''}${c.sizes.map((z) => z.size || t.one).join(' · ')}`, inW, 1.7 * u)) lines.push({ h: 2.4 * u, draw: (m, x, y) => say(m, x, y + 1.7 * u, l, 1.7 * u, SOFT) })
    }
    return { top, lines, again: { h: 3 * u, draw: (m, x, y, iw) => say(m, x, y + 1.9 * u, short(`${p.name[lang]} · ${p.sku}`, iw, 1.8 * u, true), 1.8 * u, INK, { b: true }) } }
  }
  function list(lang: SheetLang) {
    const t = T[lang], from = pages.length, sizes = products.reduce((n, p) => n + p.colours.reduce((k, c) => k + c.sizes.length, 0), 0)
    const m = page(lang, `${t.page} 1`, H * 0.575), gap = 2 * u, pw = (IN - 2 * gap) / 3, top = TOP + 5 * u, pics = products.filter((p) => p.photo).slice(0, 6)
    if (ask.photo) pics.forEach((p, i) => photo(m, X + (i % 3) * (pw + gap), top + Math.floor(i / 3) * (pw + gap), pw, p.photo, 1.4 * u, WHITE))
    let y = H * 0.575 + 5 * u
    for (const l of wrap(ask.title.trim() || t[ask.who], IN, 7.6 * u, true, 2)) { y += 7.6 * u; say(m, X, y, l, 7.6 * u, INK, { b: true }) }
    y += 5 * u; say(m, X, y, `${seasonOf(now, lang)} · ${count(products.length, t.products)}, ${count(sizes, t.sizeCount)}`, 2.9 * u, SOFT)
    // Only what somebody typed: Nexus does not know the smallest order or the days of delivery.
    const facts = [ask.until ? [dayIn(ask.until, lang), t.until] : null, ask.minOrder.trim() ? [ask.minOrder.trim(), t.min] : null, ask.delivery.trim() ? [ask.delivery.trim(), t.way] : null].filter((f): f is string[] => !!f)
    if (facts.length) { y += 6 * u; m.push({ k: 'box', x: X, y, w: IN, h: 10.6 * u, r: 1.4 * u, fill: WASH }); const cw = (IN - 4.8 * u) / 3; facts.forEach(([a, b], i) => { const z = fitting(a, cw - 2 * u, 2.4 * u, 1.6 * u); say(m, X + 2.4 * u + i * cw, y + 4.6 * u, short(a, cw - 2 * u, z, true), z, INK, { b: true }); say(m, X + 2.4 * u + i * cw, y + 7.8 * u, b, 1.9 * u, SOFT) }) }
    // The cards. Only one that is higher than a whole page (about 80 sizes) goes on in a second card, with its name again.
    const full = FOOT - 2.4 * u - (TOP + 2.4 * u), high = (ls: Line[]) => ls.reduce((n, l) => n + l.h, 0) + 2 * PAD, cards: Array<{ narrow: Line[]; wide: Line[]; h: number; wideH: number }> = []
    for (const p of products) {
      const a = card(p, lang, false), b = card(p, lang, true), narrow = [...a.top, ...a.lines], parts: Line[][] = [[...b.top]]
      b.lines.forEach((l, i) => { const now = parts[parts.length - 1]; if (high(now) + l.h + (l.keep ? b.lines[i + 1]?.h ?? 0 : 0) > full) parts.push([b.again, l]); else now.push(l) })
      if (parts.length === 1) cards.push({ narrow, wide: parts[0], h: high(narrow), wideH: high(parts[0]) })
      else for (const part of parts) cards.push({ narrow: part, wide: part, h: Infinity, wideH: high(part) })
    }
    for (const placed of packCards(cards.map((c) => ({ h: c.h, wide: c.wideH })), full, 2.2 * u)) {
      const marks = page(lang, `${t.page} ${pages.length - from + 1}`)
      for (const c of placed) { const x = X + (c.col === 1 ? HALF + 2.2 * u : 0), w = c.col === 2 ? IN : HALF, top = TOP + 2.4 * u + c.y; marks.push({ k: 'box', x, y: top, w, h: c.h, r: 1.2 * u, line: RULE, lw: 0.8 }); let ly = top + PAD; for (const l of c.col === 2 ? cards[c.i].wide : cards[c.i].narrow) { l.draw(marks, x + PAD, ly, w - 2 * PAD); ly += l.h } }
    }
    foot(from)
  }

  // ── one sheet for each product ─────────────────────────────────────────────────────────────────
  function sheet(p: SheetProduct, lang: SheetLang) {
    const t = T[lang], from = pages.length; let m = page(lang, p.name[lang])
    const pw = ask.photo ? IN * 0.46 : 0, tx = X + (pw ? pw + 3.6 * u : 0), tw = R - tx; let y = TOP + 3 * u
    if (pw) photo(m, X, y, pw, p.photo, 1.4 * u)
    const start = y
    if (p.kind) { say(m, tx, y + 1.9 * u, p.kind[lang], 1.9 * u, ACCENT, { b: true }); y += 2.8 * u }
    for (const l of wrap(p.name[lang], tw, 4.4 * u, true, 4)) { say(m, tx, y + 3.9 * u, l, 4.4 * u, INK, { b: true }); y += 5 * u }
    y += 1.2 * u
    if (p.lead[lang]) { for (const l of wrap(p.lead[lang], tw, 2 * u, false, 5)) { say(m, tx, y + 2 * u, l, 2 * u); y += 2.7 * u } y += 0.8 * u }
    for (const b of p.bullets[lang]) { const ls = wrap(b, tw - 2.2 * u, 2 * u, false, 2); m.push({ k: 'box', x: tx, y: y + 1 * u, w: 0.9 * u, h: 0.9 * u, r: 0.45 * u, fill: ACCENT }); for (const l of ls) { say(m, tx + 2.2 * u, y + 2 * u, l, 2 * u); y += 2.7 * u } y += 0.7 * u }
    if (ask.price) { const v = price(p, lang), bw = measure(v.big, 3.6 * u, true), note = [v.bigWords, ask.who === 'SHOPS' ? `${v.smallWords} ${v.small}` : ''].filter(Boolean).join(' · '), ls = wrap(note, tw - bw - 1.4 * u, 1.8 * u, false, 3); y += 1.4 * u; say(m, tx, y + 3.2 * u, v.big, 3.6 * u, INK, { b: true }); ls.forEach((l, i) => say(m, tx + bw + 1.2 * u, y + 3.2 * u + i * 2.4 * u, l, 1.8 * u, SOFT)); y += 3.8 * u + Math.max(0, ls.length - 1) * 2.4 * u; }
    // Up to three other prices stand under the price; more of them take the whole width, in columns.
    const other = ask.price ? beside(p, lang, tw, 1.9 * u) : [], few = other.length <= 3
    const prices = (lines: typeof other, x: number, w: number, n: number) => { const cw = (w - (n - 1) * 2.4 * u) / n; lines.forEach((l, i) => { const cx = x + (i % n) * (cw + 2.4 * u), at = y + 1.9 * u + Math.floor(i / n) * 2.5 * u; say(m, cx, at, l.left, 1.9 * u, INK, { b: true }); if (l.right) say(m, cx + cw, at, l.right, 1.9 * u, INK, { b: true, a: 'end' }) }); y += Math.ceil(lines.length / n) * 2.5 * u }
    if (few) prices(other, tx, tw, 1)
    y = Math.max(y, start + pw) + 3 * u
    const bottom = FOOT - 3.4 * u, more = ask.price && !few ? beside(p, lang, IN, 1.9 * u) : []
    // On the sheet for everybody: a code that opens the page of the product.
    const qr = ask.who === 'PUBLIC' && p.url ? qrOf(p.url) : null, qrH = qr ? 13 * u : 0
    /** The next page, with the name again. */
    const turn = () => { m = page(lang, p.name[lang]); y = TOP + 2.6 * u; say(m, X, y + 2.4 * u, short(`${p.name[lang]} · ${p.sku}`, IN, 2.6 * u, true), 2.6 * u, INK, { b: true }); y += 5 * u }
    /** Nothing runs over the code, the foot or the edge: what does not fit starts on the next page. */
    const need = (h: number) => { if (y + h > bottom - (pages.length - from === 1 ? qrH : 0)) turn() }
    if (more.length) {
      const widest = Math.max(...more.map((l) => measure(l.left, 1.9 * u, true) + (l.right ? measure(l.right, 1.9 * u, true) + 2 * u : 0))), n = Math.max(1, Math.min(4, Math.floor((IN + 2.4 * u) / (widest + 2.4 * u))))
      for (let i = 0; i < more.length;) { need(2.5 * u); const room = Math.max(1, Math.floor((bottom - (pages.length - from === 1 ? qrH : 0) - y) / (2.5 * u))) * n; prices(more.slice(i, i + room), X, IN, n); i += room }
      y += 2 * u
    }
    if (ask.papers && p.boxes.length) { need(9.8 * u); const bw = (IN - 3 * 1.4 * u) / 4; p.boxes.forEach((b, i) => { const x = X + i * (bw + 1.4 * u); m.push({ k: 'box', x, y, w: bw, h: 7.2 * u, r: 1 * u, fill: WASH }); say(m, x + 1.5 * u, y + 3.3 * u, short(b.head[lang], bw - 3 * u, 2.1 * u, true), 2.1 * u, INK, { b: true }); say(m, x + 1.5 * u, y + 5.7 * u, short(b.sub[lang], bw - 3 * u, 1.6 * u), 1.6 * u, SOFT) }); y += 9.8 * u }
    const named = p.colours.some((c) => c.name), cols = [[t.size, 0.13], ...(named ? [[t.colour, 0.17]] : []), [t.code, ask.codes ? 0.32 : 0.45], ...(ask.who === 'INSIDE' ? [[t.here, 0.12]] : [])] as Array<[string, number]>, codeX = R - 25 * u, rowH = ask.codes ? 7.3 * u : 3.7 * u
    const head = () => { let x = X + 0.8 * u; for (const [label, share] of cols) { say(m, x, y + 1.9 * u, label, 1.7 * u, INK, { b: true }); x += IN * share } if (ask.codes) say(m, codeX, y + 1.9 * u, t.bar, 1.7 * u, INK, { b: true }); y += 2.8 * u; m.push({ k: 'box', x: X, y, w: IN, h: 0.25 * u, fill: INK }); y += 0.25 * u }
    const line = (c: SheetProduct['colours'][number], z: SheetSize) => {
      const mid = y + (ask.codes ? 3.9 : 2.5) * u; let x = X + 0.8 * u
      for (const [label, share] of cols) { const v = label === t.size ? z.size || t.one : label === t.colour ? colourName(c, lang) : label === t.code ? z.sku : String(z.here); say(m, x, mid, short(v, IN * share - 0.8 * u, 1.7 * u, label === t.size), 1.7 * u, INK, { b: label === t.size }); x += IN * share }
      if (ask.codes) code(m, codeX, y + 0.8 * u, 24.2 * u, 3.6 * u, z, 1.35 * u, lang, true)
      y += rowH; m.push({ k: 'box', x: X, y: y - 0.7, w: IN, h: 0.7, fill: RULE })
    }
    need(3.05 * u + rowH + 2.4 * u); head()
    let left = p.colours.filter((c) => c.sizes.length)
    while (left.length) {
      const [c, ...rest] = left, room = Math.floor((bottom - (rest.length ? 2.4 * u : 0) - (pages.length - from === 1 ? qrH : 0) - y) / rowH)
      // A colour starts on this page when it fits as a whole, or when it would not fit on an empty page either.
      const fresh = y < TOP + 9 * u, fits = c.sizes.length <= room, take = fits ? c.sizes.length : fresh || pages.length - from === 1 && c === p.colours[0] ? Math.max(room, 0) : 0
      for (const z of c.sizes.slice(0, take)) line(c, z)
      left = take === c.sizes.length ? rest : [{ ...c, sizes: c.sizes.slice(take) }, ...rest]
      if (left.length && !(fits && left[0].sizes.length <= Math.floor((bottom - (left.length > 1 ? 2.4 * u : 0) - (pages.length - from === 1 ? qrH : 0) - y) / rowH))) {
        const next = [...new Set(left.map((x) => colourName(x, lang)).filter(Boolean))].join(', ')
        say(m, X, y + 2.6 * u, short(`${next || t.sizes}: ${t.onPage} ${pages.length - from + 1}`, IN, 1.5 * u), 1.5 * u, SOFT)
        turn(); head()
      }
    }
    if (qr) { const first = pages[from].marks, qy = FOOT - 12 * u; first.push({ k: 'qr', x: R - 10 * u, y: qy, w: 10 * u, n: qr.n, bits: qr.bits }); say(first, R - 11.4 * u, qy + 5.6 * u, t.see, 1.8 * u, SOFT, { a: 'end' }) }
    foot(from)
  }
  const langs: SheetLang[] = ask.lang === 'both' ? ['it', 'en'] : [ask.lang]
  if (ask.kind === 'LIST') for (const l of langs) list(l)
  else for (const p of products) for (const l of langs) sheet(p, l)
  if (ask.paper === 'A5') return pages.map((p) => ({ ...p, w: 419.53, h: 595.28 }))
  return pages
}
