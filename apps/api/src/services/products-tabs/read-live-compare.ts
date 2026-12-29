/**
 * "Read from the shop": what stands at Amazon or eBay beside what Nexus holds for the same listing. Pure: no database, no channel.
 *
 * A field is compared with the column of the product sheet that holds the same fact. Never a line here:
 *   stock          Nexus counts it itself, and the pieces at Amazon (FBA) are Amazon's
 *   offers, ids    a bar code, a category, a policy, a photo, the variations, colour and size: they have pages of their own
 *   an empty field the channel holds nothing: Nexus never loses a text because of it
 * A price is a line of its own kind: a person ticks it by itself (`read-live-price.ts`).
 */
export type LiveKind = 'text' | 'fact' | 'price'
export type LiveValue = string | number | boolean | string[]
export interface LiveLine {
  key: string; fact: string; kind: LiveKind; label: string
  productIds: string[]; skus: string[]; /** The row of the whole family is one of them. */ whole: boolean
  /** What Nexus holds now, and what stands there: in words. */ was: string; there: string
  /** What would come into Nexus; null = it cannot, and `stop` says why. */ value: LiveValue | null
  stop: string | null; note: string | null
}

/** What this file needs of a column and a cell of the product sheet. */
export interface LiveColumn { key: string; label: string; channelLabel?: string | null; group?: string; storage?: string; shape?: string; kind?: string; mode?: string; options?: string[]; optionLabels?: Record<string, string>; slot?: { of: string; index: number; max: number; label?: string }; unitOptions?: string[]; axis?: boolean; channels?: Record<string, { attribute: string; path: string[]; label?: string }> }
export interface LiveCell { value?: unknown; mapped?: unknown; editable?: boolean; writable?: boolean; writeTarget?: string | null; writeField?: string | null; writeBlockedReason?: string | null; formula?: string; linkGroupId?: string | null; pinned?: boolean; contentAddress?: unknown; contentAcknowledgement?: unknown }

const GROUPS = /offer|variation|image|photo|media|shipping|polic|publish/i
const NEVER = /^(?:__|sku$|name__|listing|variation_?theme|child_parent|purchasable_offer|fulfillment_|fulfilment|list_price|price|sale|stock|business_|quantity|externally_|gtin|ean|upc|image|picture|photo|main_product|swatch|other_product|product_?type|category|recommended_browse|merchant|condition|supplier_declared_has|item_package|status|policy|payment|return|shipping|vat|handling|best_?offer|item_?location|item_?postal|package|dimension|video|subtitle|descriptionTheme|colou?r|size)/i
export const fold = (t: string) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '')
const TEXTS = new Set(['name', 'description', 'bulletPoints', 'keywords'])

/** Where the channel itself keeps the fact of a column. */
const factsOf = (c: LiveColumn) => Object.values(c.channels ?? {})[0]
/** A field of the sheet: one column, or the numbered columns of one list (Bullet 1 … 10). */
export interface LiveField { fact: string; label: string; kind: 'text' | 'fact'; list: boolean; columns: LiveColumn[] }
export function fieldsOf(columns: readonly LiveColumn[]): LiveField[] {
  const out = new Map<string, LiveField>()
  for (const c of columns) {
    const fact = c.slot?.of ?? c.key
    if (NEVER.test(fact) || c.axis || c.storage === 'column' || c.shape === 'axes' || c.kind === 'stockControl' || (GROUPS.test(c.group ?? '') && !TEXTS.has(fact))) continue
    const known = out.get(fact)
    if (known) { known.columns.push(c); continue }
    out.set(fact, { fact, label: fact === 'bulletPoints' ? 'Bullet points' : c.slot?.label ?? c.label, kind: TEXTS.has(fact) ? 'text' : 'fact', list: !!c.slot || c.shape === 'list', columns: [c] })
  }
  for (const f of out.values()) f.columns.sort((a, b) => (a.slot?.index ?? 0) - (b.slot?.index ?? 0))
  return [...out.values()]
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────
const CODE = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?\/?>/i
/** A whole page and not a text: the theme that Nexus or another tool puts around the description on eBay. */
export const isWholePage = (t: string) => /<(?:!doctype|html|head|body|style|script|input)\b/i.test(t)
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€' }
const LETTER: Record<string, string> = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308' }
const decoded = (t: string) => t.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, name: string) => {
  if (name[0] === '#') { const n = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1)); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all }
  const accent = /^([A-Za-z])(grave|acute|circ|tilde|uml)$/.exec(name)
  return NAMED[name] ?? (accent ? accent[1] + LETTER[accent[2]] : all)
})
/** The words alone: two texts that a buyer reads the same are the same, whatever their code. */
export const plainWords = (t: string) => decoded(CODE.test(t) ? t.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<\/?[a-z][^<>]*>/gi, ' ') : t).normalize('NFC').replace(/[•\s\u00a0]+/g, ' ').replace(/ (?=[:;,.!?])/g, '').trim()

/** A number with its unit is one word here: "1.2 kilograms". */
export const measureWords = (v: { value?: unknown; unit?: unknown }) => (v.value === null || v.value === undefined || v.value === '' || !v.unit || !Number.isFinite(Number(v.value)) ? '' : `${Number(v.value)} ${String(v.unit).trim()}`)
const one = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? measureWords(v as { value?: unknown; unit?: unknown }) : String(v).trim())
const flat = (v: unknown) => (Array.isArray(v) ? v.map(one) : [one(v)]).filter(Boolean)
type Cells = Readonly<Record<string, LiveCell | undefined>>
/** What a rule would send for this field, when a rule makes another word of the stored one ("Pelle" → "leather"). */
const ruledLines = (field: LiveField, cells: Cells) => field.columns.flatMap((c) => flat((cells[c.key]?.mapped as { value?: unknown } | null | undefined)?.value))
/** What the sheet shows for a field of one row: the stored value, else the one a rule gives. A list is its lines. */
export function nexusLines(field: LiveField, cells: Cells): string[] {
  const own = field.columns.flatMap((c) => flat(cells[c.key]?.value))
  return own.length ? own : ruledLines(field, cells)
}
export const wordsOf = (lines: readonly string[], field: Pick<LiveField, 'fact'> & { columns: readonly LiveColumn[] }) => { const labels = field.columns[0]?.optionLabels; return lines.map((l) => labels?.[l] ?? l).join(field.fact === 'bulletPoints' ? '\n' : ', ') }

// ── What the channel said, by field of the sheet ─────────────────────────────────────────────────
/** The values of one field there. */
export interface Found { values: Array<string | number | boolean> }
export type LiveDoc = (field: LiveField) => Found | null
type Json = Record<string, any>
const scalar = (v: unknown): v is string | number | boolean => typeof v === 'string' ? v.trim() !== '' : typeof v === 'number' || typeof v === 'boolean'
const found = (list: readonly unknown[]): Found | null => { const values = list.filter(scalar); return values.length ? { values } : null }

const AMAZON_TEXTS: Record<string, string> = { name: 'item_name', description: 'product_description', bulletPoints: 'bullet_point', keywords: 'generic_keyword' }
/** One Amazon SKU: its attributes, for one market and one language. A text without a language counts for the first language of the market. */
export function amazonDoc(attributes: Json, at: { marketplaceId: string; tag: string }): LiveDoc {
  const entries = (root: string): Json[] => (Array.isArray(attributes[root]) ? attributes[root] as Json[] : []).filter((e) => e && typeof e === 'object' && (!e.marketplace_id || e.marketplace_id === at.marketplaceId) && (!e.language_tag || e.language_tag === at.tag))
  return (field) => {
    const text = AMAZON_TEXTS[field.fact]
    if (text) { const list = entries(text).map((e) => e.value).filter(scalar).map(String); return found(field.fact === 'bulletPoints' ? list : field.fact === 'keywords' ? [list.join(' ')] : list.slice(0, 1)) }
    const known = factsOf(field.columns[0]), [root, ...leaf] = known ? [known.attribute, ...known.path] : field.fact.split('__')
    return found(entries(root).map((e) => {
      let node: any = e
      for (const k of leaf) node = Array.isArray(node?.[k]) ? node[k][0] : node?.[k]
      return node && typeof node === 'object' ? ('unit' in node ? measureWords(node) : node.value) : node
    }))
  }
}
/** One eBay item: title, description and the item specifics, by the names a buyer reads. */
export function ebayDoc(content: Readonly<Record<string, { state: string; value?: unknown }>>): LiveDoc {
  const list = (v: { state: string; value?: unknown } | undefined) => (v?.state === 'value' ? [v.value].flat() : [])
  const specifics = new Map(Object.entries(content).filter(([k]) => k.startsWith('aspect:')).map(([k, v]) => [fold(k.slice(7)), list(v)]))
  return (field) => {
    if (field.fact === 'name') return found(list(content.title))
    if (field.fact === 'description') return found(list(content.description))
    if (TEXTS.has(field.fact)) return null
    const c = field.columns[0], known = factsOf(c)
    for (const name of [known?.label, c.channelLabel, known?.attribute.replace(/^aspect_/, ''), field.fact, c.label]) { const hit = name ? specifics.get(fold(name)) : undefined; if (hit) return found(hit) }
    return null
  }
}

// ── One field of one row ─────────────────────────────────────────────────────────────────────────
export type Verdict = { state: 'same' } | { state: 'empty' } | { state: 'none' } | ({ state: 'differs' } & Pick<LiveLine, 'was' | 'there' | 'value' | 'stop' | 'note'>)
const same = (field: LiveField, mine: readonly string[], theirs: readonly string[]) => {
  if (field.fact === 'keywords') { const words = (l: readonly string[]) => [...new Set(l.join(' ').toLocaleLowerCase().split(/[\s,;]+/).filter(Boolean))].sort().join(' '); return words(mine) === words(theirs) }
  if (field.kind === 'text') { const a = mine.map(plainWords).filter(Boolean), b = theirs.map(plainWords).filter(Boolean); return a.length === b.length && a.every((x, i) => x === b[i]) }
  const plain = (l: readonly string[]) => l.map((x) => x.normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase()).filter(Boolean)
  return JSON.stringify(field.list ? plain(mine).sort() : plain(mine)) === JSON.stringify(field.list ? plain(theirs).sort() : plain(theirs))
}
/** The word of a list: exactly it, or the one whose words a person reads the same. */
const inList = (c: LiveColumn, v: string): string | null => c.options?.find((o) => o === v) ?? c.options?.find((o) => o.toLocaleLowerCase() === v.toLocaleLowerCase() || (c.optionLabels?.[o] ?? '').toLocaleLowerCase() === v.toLocaleLowerCase()) ?? null
/** Why this row cannot take the field for itself; null = it can. */
export function heldCell(cells: ReadonlyArray<LiveCell | undefined>): string | null {
  for (const cell of cells) {
    if (!cell || cell.writeTarget !== 'channelListing' || !cell.writeField) return 'It cannot be changed for this listing alone'
    if (cell.formula) return 'A formula makes it in Nexus. Change it in the product sheet'
    if (cell.linkGroupId) return 'It is tied to other places. Change it in the product sheet'
    if (cell.editable === false || cell.writable === false) return cell.writeBlockedReason ?? 'It cannot be changed for this listing alone'
  }
  return null
}
/** Why Nexus cannot hold these words in this field; null = it can. */
export function strangeWord(field: LiveField, lines: readonly string[]): string | null {
  const c = field.columns[0], unknown = c.options?.length && c.mode !== 'open' ? lines.find((v) => !c.options!.includes(v)) : undefined
  if (unknown !== undefined) return `“${unknown}” is not in the list of Nexus`
  if (c.shape === 'measure') { const [, n, unit] = /^(\S+) (.+)$/.exec(lines[0] ?? '') ?? []; return !unit || !Number.isFinite(Number(n)) || (c.unitOptions?.length && !c.unitOptions.includes(unit)) ? `Nexus does not know “${lines[0]}”: another unit` : null }
  if (c.kind === 'number' && lines.some((v) => !Number.isFinite(Number(v)))) return 'It is no number'
  return c.kind === 'boolean' && lines.some((v) => !/^(?:true|false)$/i.test(v)) ? 'It is no Yes or No' : null
}
export function verdictOf(field: LiveField, cells: Cells, live: Found | null): Verdict {
  const mine = nexusLines(field, cells)
  if (!live) return { state: mine.length ? 'empty' : 'none' }
  const c = field.columns[0], raw = live.values.map((v) => (typeof v === 'string' ? v.trim() : v)), known = raw.map((v) => (typeof v === 'string' && c.options?.length ? inList(c, v) ?? v : v)), theirs = known.map(String)
  if (same(field, mine, theirs) || same(field, ruledLines(field, cells), theirs)) return { state: 'same' }
  const row = { was: wordsOf(mine, field), there: wordsOf(theirs, field), note: null }, stop = (why: string): Verdict => ({ state: 'differs', ...row, value: null, stop: why })
  if (field.fact === 'description' && theirs.some(isWholePage)) {
    // Inside a page theme our own text stands as one piece: then nothing is different.
    const ours = plainWords(mine.join(' '))
    return ours && ` ${plainWords(theirs.join(' '))} `.includes(` ${ours} `) ? { state: 'same' } : stop('It stands inside your page theme there, so it cannot be read in')
  }
  const held = heldCell(field.columns.map((x) => cells[x.key]))
  if (held) return stop(held)
  if (!field.list && known.length > 1) return stop(`There are ${known.length} values there, and Nexus holds one`)
  const slots = field.columns.filter((x) => x.slot).length
  if (slots && known.length > slots) return stop(`There are ${known.length} lines there, and Nexus holds ${slots}`)
  const strange = strangeWord(field, theirs)
  if (strange) return stop(strange)
  const typed = (v: string | number | boolean) => (c.shape === 'measure' ? String(v) : c.kind === 'number' ? Number(v) : c.kind === 'boolean' ? String(v).toLowerCase() === 'true' : field.kind === 'text' || typeof v === 'string' ? String(v) : v)
  return { state: 'differs', ...row, value: field.list ? theirs : typed(known[0]), stop: null }
}

/** One line for the sizes that say the same: the same field, the same old and the same new. */
export function groupLines(rows: ReadonlyArray<Omit<LiveLine, 'key' | 'productIds' | 'skus' | 'whole'> & { productId: string; sku: string; whole: boolean }>): LiveLine[] {
  const out = new Map<string, LiveLine>()
  for (const { productId, sku, whole, ...line } of rows) {
    const id = JSON.stringify([line.fact, line.was, line.there, line.stop, line.note]), known = out.get(id)
    if (known) { known.productIds.push(productId); known.skus.push(sku); known.whole ||= whole } else out.set(id, { ...line, key: `${line.fact}|${productId}`, productIds: [productId], skus: [sku], whole })
  }
  const texts = ['name', 'bulletPoints', 'description', 'keywords'], order = (l: LiveLine) => (l.kind === 'text' ? texts.indexOf(l.fact) : l.kind === 'fact' ? 10 : 20)
  return [...out.values()].sort((a, b) => order(a) - order(b) || Number(b.whole) - Number(a.whole))
}
