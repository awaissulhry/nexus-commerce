/**
 * Read live (Owner, 2026-09-26: "the ability to read whatever is currently live on the channel") — what the drawer compares.
 *
 * Pure. A live read (`@nexus/shared/live-read`, the same shape the publish review uses) beside what the Information sheet holds
 * for the same destination. Nothing here is stored and nothing is sent: a live read never changes what Publish sends.
 * A value that could not be read says so; it is never shown as a blank that looks like "no change".
 * A text belongs to its language: it is compared with, and taken into, the sheet's text in that language and no other.
 */
import type { LiveRead, LiveReadError, LiveValue } from '@nexus/shared/live-read'
import { languageLabel } from '../scopes'
import { buyerWords, isCode, isWholePage, plainWords } from './buyerWords'

export function formatLiveValue(value: LiveValue): string {
  if (value.state === 'absent') return 'Not on the channel'
  if (value.state === 'unread') return `Could not read: ${readableReason(value.reason)}`
  return text(value.value)
}

function text(value: unknown): string {
  if (value == null) return 'Empty'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(text).join(', ')
  if (typeof value === 'object') {
    const bag = value as Record<string, unknown>
    if ('amount' in bag) return `${text(bag.amount)} ${typeof bag.currency === 'string' ? bag.currency : ''}`.trim()
    // Amazon wraps every value with the market and the language it is for: the page is about one market already.
    const parts = Object.entries(bag).filter(([key, part]) => !WRAPPER_KEYS.has(key) && part != null)
    if ('value' in bag && parts.every(([key]) => key === 'value' || key === 'unit')) return [bag.value, bag.unit].filter(part => part != null).map(text).join(' ')
    return parts.map(([key, part]) => `${fieldWords(key)}: ${text(part)}`).join(', ')
  }
  return String(value)
}

const WRAPPER_KEYS = new Set(['marketplace_id', 'language_tag'])
/** "item_name" as words: "Item name". */
const fieldWords = (key: string) => { const words = key.replace(/_/g, ' ').trim(); return words ? words[0].toUpperCase() + words.slice(1) : key }

/**
 * A failed read in words a person can act on. The reader names the login by its internal id
 * ("Connection cmx… has no credentials — reconnect the account.").
 */
export function readableReason(reason: string): string {
  return /^Connection \S+ has no credentials/.test(reason) ? 'Nexus is not signed in to this account. Sign in again in Settings → Channels, then press “Read again”.' : reason
}

const fold = (key: string) => key.toLowerCase().replace(/[\s_-]/g, '')

/** A channel axis ("Colore") linked to the family axis the sheet stores it under, from the variation theme cell. */
export interface AxisLink { channelName: string; familyKey: string; axisKey: string }
/** One variant as the sheet holds it: its SKU and its axis values under the stored keys. */
export interface NexusVariant { sku: string; values: Record<string, string> }

export interface LiveVariantRow {
  sku: string
  state: 'live' | 'missing' | 'extra'
  cells: Array<{ axis: string; live: string | null; nexus: string | null; differs: boolean }>
  price: string
  stock: string
  differs: boolean
}

export function variationRows(live: LiveRead, links: readonly AxisLink[], nexus: readonly NexusVariant[]): LiveVariantRow[] {
  if (!live.variations) return []
  const axes = live.variations.axes
  return live.variations.variants.map(variant => {
    const mine = variant.state === 'extra' ? undefined : nexus.find(n => n.sku === variant.sku)
    const cells = axes.map(axis => {
      const link = links.find(l => l.channelName === axis)
      const keys = link ? new Set([fold(link.familyKey), fold(link.axisKey)]) : new Set([fold(axis)])
      const nexusValue = mine ? Object.entries(mine.values).find(([key]) => keys.has(fold(key)))?.[1] ?? null : null
      const liveValue = variant.state === 'missing' ? null : variant.values[axis] ?? null
      return { axis, live: liveValue, nexus: nexusValue, differs: liveValue != null && nexusValue != null && liveValue.trim() !== nexusValue.trim() }
    })
    return { sku: variant.sku, state: variant.state, cells, price: formatLiveValue(variant.price), stock: formatLiveValue(variant.stock),
      differs: variant.state !== 'live' || cells.some(c => c.differs) }
  })
}

export interface LiveContentRow {
  field: string
  label: string
  live: string
  nexus: string | null
  /** same / differs: compared with the sheet · not-compared: the sheet holds no field under this key · absent / unread: see `live`. */
  state: 'same' | 'differs' | 'not-compared' | 'absent' | 'unread'
  /** The HTML of both sides, when one of them is HTML: `live` and `nexus` are then the words a buyer reads. */
  code?: { live: string | null; nexus: string | null }
  note?: string
}
export const IN_A_THEME = 'On eBay this text stands in your page theme. It cannot be taken over from there.'

/** A field id as the publish review writes it: `aspect:<key>`, Amazon `<root>:["<marketplaceId>","<language>"]`, or a plain key. */
function parseField(field: string): { root: string; language: string | null; aspect: boolean } {
  if (field.startsWith('aspect:')) return { root: field.slice('aspect:'.length), language: null, aspect: true }
  const amazon = /^([^:[\]]+):(\[.*\])$/.exec(field)
  if (amazon) {
    try {
      const [, language] = JSON.parse(amazon[2]) as unknown[]
      return { root: amazon[1], language: typeof language === 'string' ? language : null, aspect: false }
    } catch { /* not an Amazon id: fall through to a plain key */ }
  }
  return { root: field, language: null, aspect: false }
}

const languageOf = (tag: unknown): string | null => (typeof tag === 'string' && tag.trim() ? tag.toLowerCase().split(/[-_]/, 1)[0] : null)

/** One live value and the language it is in; null: a value without a language. `field` is the live read's own id, also for one of two languages. */
interface Spoken { id: string; field: string; language: string | null; value: LiveValue }
/** Every live value by itself: an attribute that Amazon holds in two languages is two values. */
function spoken(live: LiveRead): Spoken[] {
  return Object.keys(live.content).sort().flatMap((field): Spoken[] => {
    const value = live.content[field], language = languageOf(parseField(field).language)
    const parts = value.state === 'value' && Array.isArray(value.value) ? value.value as unknown[] : []
    const tagOf = (part: unknown) => (part && typeof part === 'object' ? languageOf((part as Record<string, unknown>).language_tag) : null)
    const languages = language ? [] : [...new Set(parts.map(tagOf).filter((tag): tag is string => !!tag))]
    if (languages.length < 2) return [{ id: field, field, language: language ?? languages[0] ?? null, value }]
    return languages.map(tag => ({ id: `${field}@${tag}`, field, language: tag, value: { state: 'value', value: parts.filter(part => (tagOf(part) ?? tag) === tag) } }))
  })
}

/** The sheet's values in one language, and the column each one stands in: `name@fr` where the sheet shows several languages, else `name`. */
interface SheetIn { values: Record<string, unknown>; columnOf: (key: string) => string }
function sheetIn(language: string | null, nexus: Record<string, unknown>, sheetLanguage: string | null | undefined): SheetIn {
  const own = new Map<string, string>()
  if (language) for (const key of Object.keys(nexus)) { const at = key.lastIndexOf('@'); if (at > 0 && languageOf(key.slice(at + 1)) === language) own.set(key.slice(0, at), key) }
  const plain = !language || !sheetLanguage || languageOf(sheetLanguage) === language ? nexus : {}
  return { values: { ...plain, ...Object.fromEntries([...own].map(([key, column]) => [key, nexus[column]])) }, columnOf: key => own.get(key) ?? key }
}

/** A field's name: the sheet's own column name when the sheet has the field, else the channel's name as words. */
function fieldLabel(field: string, nexus: Record<string, unknown>, labels: Readonly<Record<string, string>>): string {
  const { root, aspect } = parseField(field)
  if (aspect) return root
  if (root === 'bullet_point') return 'Bullet points'
  const key = sheetKey(field, nexus, false)
  return (key && labels[key]) || (/^[a-z_]+$/.test(root) ? fieldWords(root) : root)
}

/** Where the sheet keeps a publish-review field when its key is not the field id itself. */
const SHEET_KEYS: Record<string, string> = { title: 'name', pictures: 'imageUrls',
  // Amazon's own names (2026-12-24): without them a listing's title, description and keywords read "—" beside the live text.
  item_name: 'name', product_description: 'description', generic_keyword: 'keywords' }
/** The sheet keeps one column per bullet (`bulletPoints_1` … `_10`); Amazon answers with one list. */
const BULLET = /^bulletPoints_(\d+)$/
/**
 * E5 — the Etsy sheet keys these columns by their Shared name (`channel-specs/etsy.ts` masterKey; `sheet-columns.service.ts`
 * keys a column by it), so without this Etsy's Tags were never compared with the sheet's Search keywords.
 */
const ETSY_SHEET_KEYS: Record<string, string> = { tags: 'keywords', materials: 'material', styles: 'style' }
/** E5 — the Etsy review's equality (`studio-publication-etsy-changes.ts` `etsySame`): these lists are sets, case ignored. */
const ETSY_SET_FIELDS = new Set(['tags', 'materials', 'styles'])
/** Etsy's value + unit objects: the sheet holds the number and the unit in separate columns, so a plain comparison would lie. */
const ETSY_NOT_COMPARED = new Set(['item_weight', 'item_dimensions'])

/** The sheet's key for a live field: same key, then its root, then the sheet's own name for it, then the folded root. */
function sheetKey(field: string, nexus: Record<string, unknown>, etsy: boolean): string | undefined {
  const { root } = parseField(field)
  return [field, root, SHEET_KEYS[root], etsy ? ETSY_SHEET_KEYS[root] : undefined].find(key => key && key in nexus)
    ?? Object.keys(nexus).find(key => fold(key) === fold(root))
}
function sheetValue(field: string, nexus: Record<string, unknown>, etsy = false): unknown {
  const key = sheetKey(field, nexus, etsy)
  if (key !== undefined) return nexus[key]
  if (parseField(field).root !== 'bullet_point') return undefined
  const slots = Object.keys(nexus).filter(k => BULLET.test(k)).sort((a, b) => Number(BULLET.exec(a)![1]) - Number(BULLET.exec(b)![1]))
  return slots.length ? slots.map(k => nexus[k]).filter(v => v != null && v !== '') : undefined
}

/** A list as the Etsy review compares it: each item trimmed and lower-cased, once, sorted (a single value is a list of one). */
const foldedSet = (value: unknown): string[] => [...new Set((Array.isArray(value) ? value : value == null ? [] : [value])
  .map(item => String(item ?? '').trim().toLocaleLowerCase()).filter(Boolean))].sort()
/** Etsy may store a description with Windows line ends and trailing space (the review's own `plain`). */
const plainText = (value: unknown): string => text(value).replace(/\r\n/g, '\n').trim()

const words = (value: unknown) => text(value).toLocaleLowerCase().split(/[\s,;]+/).filter(Boolean).join(' ')

/** Same or different, by the channel's own rule where it has one (Etsy: the review's), else the shown text. */
function sameValue(field: string, live: unknown, mine: unknown, etsy: boolean): boolean {
  if (etsy && ETSY_SET_FIELDS.has(field)) return JSON.stringify(foldedSet(live)) === JSON.stringify(foldedSet(mine))
  if (etsy && field === 'description') return plainText(live) === plainText(mine)
  // Amazon's search keywords are one line of words; the sheet keeps them as a list.
  if (parseField(field).root === 'generic_keyword') return words(live) === words(mine)
  const a = text(live), b = text(mine)
  if (a.trim() === b.trim()) return true
  if (!isCode(a) && !isCode(b)) return false
  // HTML: the words count, not their code. Inside a page theme our own text stands as one piece.
  const theirs = plainWords(a), ours = plainWords(b)
  return theirs === ours || (isWholePage(a) && !!ours && ` ${theirs} `.includes(` ${ours} `))
}

/** How a value is shown: a list of picture links as a count, since the drawer has no room for URLs (the comparison still uses every link). */
const shown = (field: string, value: unknown) => field === 'pictures' && Array.isArray(value) ? `${value.length} ${value.length === 1 ? 'picture' : 'pictures'}` : text(value)

/** Every live content field, compared with the sheet's value for it. */
export function contentRows(live: LiveRead, nexus: Record<string, unknown>, labels: Readonly<Record<string, string>> = {}, sheetLanguage?: string | null): LiveContentRow[] {
  const etsy = live.source === 'etsy-listing'
  // The list above the table names the reason once; every row repeating it hid the table.
  const said = new Set(live.errors.map(error => error.reason))
  const all = spoken(live), many = new Set(all.map(s => s.language).filter(Boolean)).size > 1
  // The names of the sheet's fields, in whatever language it shows them.
  const anyLanguage = <V,>(record: Readonly<Record<string, V>>) => Object.fromEntries(Object.entries(record).map(([key, v]) => [key.replace(/@[^@]*$/, ''), v])), fields = anyLanguage(nexus), names = anyLanguage(labels)
  return all.map(({ id, field, language, value }) => {
    const mine = sheetValue(field, sheetIn(language, nexus, sheetLanguage).values, etsy), name = language ? languageLabel(language) : ''
    // The sheet has this field, only not in the language of this text.
    const elsewhere = mine === undefined && !!language && sheetValue(field, fields, etsy) !== undefined
    const state: LiveContentRow['state'] = value.state === 'unread' ? 'unread' : value.state === 'absent' ? 'absent'
      : mine === undefined || (etsy && ETSY_NOT_COMPARED.has(field)) ? 'not-compared' : sameValue(field, value.value, mine, etsy) ? 'same' : 'differs'
    const theirs = value.state === 'value' ? shown(field, value.value) : value.state === 'absent' && many && name ? `Nothing in ${name} on the channel` : value.state === 'unread' && said.has(value.reason) ? 'Not read' : formatLiveValue(value), ours = mine === undefined ? null : shown(field, mine)
    const row: LiveContentRow = { field: id, label: `${fieldLabel(field, fields, names)}${name && (many || elsewhere) ? ` · ${name}` : ''}`, live: theirs, nexus: ours, state,
      ...(elsewhere && value.state === 'value' ? { note: `This text is in ${name}. The sheet does not show ${name} now.` } : {}) }
    if (!isCode(theirs) && !isCode(ours)) return row
    return { ...row, live: isCode(theirs) ? buyerWords(theirs) : theirs, nexus: ours !== null && isCode(ours) ? buyerWords(ours) : ours, code: { live: value.state === 'value' ? theirs : null, nexus: ours },
      ...(value.state === 'value' && isWholePage(theirs) ? { note: IN_A_THEME } : {}) }
  })
}

/** One cell of the sheet and the value it would take. */
export interface TakeCell { colId: string; value: string | string[] | number | boolean | null }

/** Amazon wraps a value in a list of one object with its market and language; a plain value or a list of plain values comes out. Undefined: it has parts (a number and its unit), and a person types it. */
function plainValue(value: unknown): string | number | boolean | string[] | undefined {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) {
    const parts = value.map(plainValue)
    if (!parts.length || parts.some(part => part === undefined || Array.isArray(part))) return undefined
    return parts.map(String)
  }
  if (value && typeof value === 'object') {
    const parts = Object.entries(value as Record<string, unknown>).filter(([key, part]) => !WRAPPER_KEYS.has(key) && part != null)
    return parts.length === 1 && parts[0][0] === 'value' ? plainValue(parts[0][1]) : undefined
  }
  return undefined
}

/**
 * "Take over" (2026-12-24): the cells of the sheet that one different live field would fill, in the shape the sheet holds.
 * Empty: this field cannot be taken over here — photos go through Images, a number with a unit has two columns, and the sheet has
 * no column for it. Prices, stock and the variations are never taken over here: they have pages of their own.
 */
export function takeCells(live: LiveRead, id: string, sheet: Record<string, unknown>, sheetLanguage?: string | null): TakeCell[] {
  const one = spoken(live).find(s => s.id === id), etsy = live.source === 'etsy-listing'
  if (!one) return []
  const { field, value } = one, { values: nexus, columnOf } = sheetIn(one.language, sheet, sheetLanguage)
  return cellsOf(field, value, nexus, etsy).map(cell => ({ ...cell, colId: columnOf(cell.colId) }))
}
function cellsOf(field: string, value: LiveValue, nexus: Record<string, unknown>, etsy: boolean): TakeCell[] {
  if (value.state !== 'value' || field === 'pictures' || (etsy && ETSY_NOT_COMPARED.has(field))) return []
  const plain = plainValue(value.value), root = parseField(field).root, key = sheetKey(field, nexus, etsy)
  if (plain === undefined || key === 'imageUrls') return []
  // A whole page is the theme around the text: in the sheet it would get the theme a second time at the next Publish.
  if (typeof plain === 'string' && isWholePage(plain)) return []
  if (key === undefined) {
    if (root !== 'bullet_point') return []
    const slots = Object.keys(nexus).filter(k => BULLET.test(k)).sort((a, b) => Number(BULLET.exec(a)![1]) - Number(BULLET.exec(b)![1])), list = Array.isArray(plain) ? plain : [String(plain)]
    // More bullets than the sheet has places: taking some of them would change the listing at the next Publish.
    if (!slots.length || list.length > slots.length) return []
    return slots.map((colId, i) => ({ colId, value: list[i] ?? null })).filter(cell => text(cell.value).trim() !== text(nexus[cell.colId]).trim() && !(cell.value === null && !nexus[cell.colId]))
  }
  const mine = nexus[key]
  // Amazon's search keywords are one line of words; the sheet keeps a list.
  if (Array.isArray(mine) && root === 'generic_keyword') return [{ colId: key, value: [plain].flat().join(' ').split(/[\s,;]+/).filter(Boolean) }]
  if (Array.isArray(mine) && !Array.isArray(plain)) return [{ colId: key, value: String(plain).split(/\s*,\s*/).filter(Boolean) }]
  if (!Array.isArray(mine) && Array.isArray(plain)) return plain.length === 1 ? [{ colId: key, value: plain[0] }] : []
  return [{ colId: key, value: plain }]
}

/** One line over the whole comparison. It counts only what was really compared, so an empty comparison never reads "no differences". */
export function comparisonSummary(variants: readonly LiveVariantRow[], content: readonly LiveContentRow[]): string {
  const comparedVariants = variants.filter(v => v.state !== 'live' || v.cells.some(c => c.live != null && c.nexus != null))
  const comparedContent = content.filter(c => c.state === 'same' || c.state === 'differs')
  const compared = comparedVariants.length + comparedContent.length
  if (compared === 0) return 'Nothing could be compared with Nexus.'
  const differing = comparedVariants.filter(v => v.differs).length + comparedContent.filter(c => c.state === 'differs').length
  const parts = `${compared} ${compared === 1 ? 'part' : 'parts'} compared`
  return differing ? `${differing} ${differing === 1 ? 'difference' : 'differences'} from Nexus, in ${parts}.` : `No differences from Nexus, in ${parts}.`
}

/** Failed reads, one line per reason: many SKUs that failed the same way read as one line that still names them. */
export function errorGroups(errors: readonly LiveReadError[]): Array<{ label: string; reason: string; names: string[] }> {
  const groups = new Map<string, LiveReadError[]>()
  for (const error of errors) groups.set(`${error.scope}\u0000${error.reason}`, [...(groups.get(`${error.scope}\u0000${error.reason}`) ?? []), error])
  return [...groups.values()].map(group => {
    const [first] = group
    const names = group.map(e => e.sku ?? e.field).filter((n): n is string => !!n)
    const reason = readableReason(first.reason)
    if (group.length === 1) return { label: first.sku ?? first.field ?? 'Listing', reason, names: [] }
    const noun = first.scope === 'sku' ? 'variants' : first.scope === 'field' ? 'fields' : 'parts'
    return { label: `${group.length} ${noun}`, reason, names }
  })
}
