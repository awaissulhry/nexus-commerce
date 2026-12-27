/**
 * The words of one dot (red dot repair, 2026-12-24): how many products cannot go out, why, and which rows to open.
 *
 * One dot = the index rows of one family on one destination in one language. The state is the worst of its LISTED rows
 * (`summarizeReadinessIndex`); these words say the same thing in a sentence. The web draws them and rewords nothing.
 *
 *   Blocked     "1 of 21 products blocked: Brand is required by eBay Italy"   + the first products and their reason
 *   Warnings    "Will publish with 2 warnings"                                + what they are
 *   Ready       "Ready"
 *   No listing  "Not listed yet"                                              + what is still to fill
 *
 * Pure: the rows are read already.
 */
import { placeName, type ReadinessVerdict, type ReadinessVerdictItem } from '@nexus/shared/listing-readiness'
import { REQUIRED_EMPTY_REASON, SETUP_KINDS, type MissingReadinessField, type ReadinessCoordinate, type ScopeState } from './readiness-model.js'

export interface VerdictRow {
  productId: string
  /** The product's SKU, when the reader has it. */
  sku?: string
  channel?: string | null
  aliasId: string | null
  state: string
  standing?: string | null
  note: string | null
  missing: unknown
}

/** Products a card names; the others are counted. */
export const VERDICT_ITEMS = 3
/** Fields a "still to fill" sentence names; the others are counted. */
const TO_FILL = 6

const entriesOf = (row: VerdictRow) => (Array.isArray(row.missing) ? row.missing : []) as MissingReadinessField[]
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const sentence = (text: string) => /[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`
const bare = (text: string) => text.trim().replace(/[.]+$/, '')
const list = (words: string[], max: number) => words.length <= max ? words.join(', ') : `${words.slice(0, max).join(', ')} and ${words.length - max} more`
const isSetup = (entry: MissingReadinessField) => !!entry.kind && SETUP_KINDS.has(entry.kind)
/** A required field with no value. A translation that is missing has a value: its own sentence says so. */
const isEmpty = (entry: MissingReadinessField) => (entry.requiredEmpty === true || entry.rule === 'required') && entry.kind !== 'language-fallback' && !isSetup(entry)
const languageName = (code: string) => new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code

/** Who asks for a value here: "eBay Italy"; on the Shared product, the family or the shared record. */
function asks(entry: MissingReadinessField, place: string | null): string {
  if (place) return place
  const family = (entry.requiredBy ?? []).find(source => source.startsWith('Family: '))
  return family ? `the product family ${family.slice(8)}` : 'the shared product'
}
/** A set-up sentence, or one of the variation checks: it says itself what it is about. */
const isWhole = (entry: MissingReadinessField) => !!entry.kind && entry.kind !== 'language-fallback'
/** A check's sentence that does not name its field gets the name in front; a whole sentence does not. */
const named = (entry: MissingReadinessField, text: string) =>
  !entry.label || isWhole(entry) || !entry.field || text.toLowerCase().includes(entry.label.toLowerCase()) ? text : `${entry.label}: ${text}`

/** The fact of a set-up sentence, without what to do about it (the card says that): "No eBay category is chosen for eBay · DE". */
const fact = (text: string) => bare(text.split(/\. |, so /)[0])

/** Short, after "blocked:" — "Brand is required by eBay Italy", or the check's own sentence. */
const shortReason = (entry: MissingReadinessField, place: string | null) =>
  isEmpty(entry) ? `${entry.label} is required by ${asks(entry, place)}` : isSetup(entry) ? fact(entry.reason) : bare(named(entry, entry.reason))
/** In the card — "Brand is empty. eBay Italy requires it.", or the check's own sentence. */
const cardReason = (entry: MissingReadinessField, place: string | null, language: string) => {
  if (entry.kind === 'language-fallback') return /outdated/.test(entry.reason) ? `The ${languageName(language)} text of ${entry.label} is older than its source.` : `${entry.label} has no ${languageName(language)} text yet.`
  if (!isEmpty(entry) || !entry.blocks) return sentence(named(entry, entry.reason))
  const who = asks(entry, place)
  return `${entry.label} is empty. ${place ? who : who.charAt(0).toUpperCase() + who.slice(1)} requires it.`
}
/** One product's most telling entry: a set-up problem first (nothing else was checked), then an empty field, then the rest. */
const rank = (entry: MissingReadinessField) => isSetup(entry) ? 0 : isEmpty(entry) ? 1 : 2

/** The rows that count for a dot: the ones in a listing (every row on Shared); when none is, all of them (nothing is listed here). */
export function countedRows<T extends { state: string; channel?: string | null; standing?: string | null }>(rows: readonly T[]): T[] {
  const listed = rows.filter(row => row.standing === 'listed' || row.channel === null || (row.standing == null && row.state !== 'absent'))
  return listed.length ? listed : [...rows]
}

const notes = (rows: readonly VerdictRow[]) => [...new Set(rows.map(row => row.note?.trim()).filter((note): note is string => !!note).map(sentence))]

/** What the dot says. `rows`: every index row of the family there; `state`: the dot's own (`summarizeReadinessIndex`). */
export function scopeVerdict(rows: readonly VerdictRow[], coordinate: Pick<ReadinessCoordinate, 'channel' | 'market'>, state: ScopeState, language: string): ReadinessVerdict {
  const place = coordinate.channel ? placeName(coordinate.channel, coordinate.market) : null
  const counted = countedRows(rows)
  const products = new Map<string, VerdictRow[]>()
  for (const row of counted) products.set(row.productId, [...(products.get(row.productId) ?? []), row])
  const total = products.size
  const leftOut = new Set(rows.filter(row => row.standing === 'leftOut' && !products.has(row.productId)).map(row => row.productId)).size
  const out = leftOut ? [`${plural(leftOut, 'variant is', 'variants are')} not in this listing.`] : []
  const none = { items: [], more: 0, show: null }

  if (state === 'notComputed') return { summary: 'Not checked yet', headline: 'Nexus has not checked this yet.', details: [], ...none }
  if (state === 'absent') return { ...absentVerdict(rows, place), ...none }

  /** The counted products with an entry that blocks (or warns), each with its most telling one first. */
  const problems = (blocking: boolean) => [...products].flatMap(([productId, own]) => {
    const entries = own.flatMap(row => entriesOf(row).filter(entry => (entry.blocks === true) === blocking && entry.reason !== REQUIRED_EMPTY_REASON))
      .sort((a, b) => rank(a) - rank(b))
    return entries.length ? [{ productId, sku: own[0].sku ?? '', aliasId: own[0].aliasId, entry: entries[0], entries }] : []
  })
  const card = (found: ReturnType<typeof problems>): Pick<ReadinessVerdict, 'items' | 'more' | 'show'> => ({
    items: found.slice(0, VERDICT_ITEMS).map((p): ReadinessVerdictItem => ({ productId: p.productId, sku: p.sku, field: p.entry.field, label: p.entry.label, text: cardReason(p.entry, place, language), imageUrl: null })),
    more: Math.max(0, found.length - VERDICT_ITEMS),
    show: found.length ? { aliasId: found[0].aliasId, rows: found.filter(p => p.aliasId === found[0].aliasId)
      .map(p => ({ productId: p.productId, fields: [...new Set(p.entries.map(entry => entry.field).filter(Boolean))] })) } : null,
  })

  if (state === 'blocked') {
    const found = problems(true)
    // Rows whose problems were not recorded still count: the state says they are blocked.
    const n = found.length || [...products.values()].filter(own => own.some(row => row.state === 'blocked')).length
    // The reason most products share, the more telling kind first; the other reasons are counted.
    const reasons = new Map<string, { products: number; rank: number }>()
    for (const p of found) for (const reason of new Set(p.entries.map(entry => shortReason(entry, place)))) {
      const entry = p.entries.find(e => shortReason(e, place) === reason)!
      const at = reasons.get(reason)
      reasons.set(reason, { products: (at?.products ?? 0) + 1, rank: Math.min(at?.rank ?? 9, rank(entry)) })
    }
    const [first] = [...reasons].sort(([, a], [, b]) => a.rank - b.rank || b.products - a.products)
    const why = first ? `: ${first[0]}${reasons.size > 1 ? ` and ${plural(reasons.size - 1, 'more reason')}` : ''}` : ''
    return {
      summary: total === 1 ? `Blocked${why}` : `${n === total ? `All ${total}` : `${n} of ${total}`} products blocked${why}`,
      headline: total === 1 ? 'This product cannot go out.' : n === total ? `None of the ${total} products can go out.` : `${n} of ${total} products cannot go out.`,
      // Not "can go out now": on a new listing one product's problem holds back the whole listing.
      details: [...(total > n ? [total - n === 1 ? 'The other one has no blocking problem.' : `The other ${total - n} have no blocking problem.`] : []), ...out],
      ...card(found),
    }
  }
  if (state === 'warn') {
    const found = problems(false)
    // One warning = one thing to read, however many products share it.
    const n = new Set(found.flatMap(p => p.entries.map(entry => `${entry.field}\u0000${entry.kind === 'language-fallback' ? 'translation' : bare(entry.reason)}`))).size
    if (!n) return { summary: 'Not fully checked', headline: 'Nexus could not check every value.', details: [...notes(counted), ...out], ...none }
    return { summary: `Will publish with ${plural(n, 'warning')}`, headline: total === 1 ? 'This product can go out. Read this first.' : `All ${total} products can go out. Read this first.`, details: out, ...card(found) }
  }
  return { summary: 'Ready', headline: total === 1 ? 'This product can go out.' : `All ${total} products can go out.`, details: out, ...none }
}

/**
 * A family that is on sale on several accounts of one channel, and nobody chose one: the worst account is the dot, and every
 * account says its own answer. The rows to open belong to one account, so the card opens none.
 */
export function accountsVerdict(place: string, accounts: ReadonlyArray<{ name: string; verdict: ReadinessVerdict }>, worst: number): ReadinessVerdict {
  const { name, verdict } = accounts[worst]
  if (accounts.length === 1) return { ...verdict, summary: `${name}: ${verdict.summary}`, details: [...verdict.details, 'Choose an account at the top to work on it.'], show: null }
  const same = accounts.every(account => account.verdict.summary === verdict.summary)
  return { summary: same ? `${verdict.summary} on ${accounts.length} accounts` : `${name}: ${verdict.summary}`,
    headline: `On sale on ${accounts.length} accounts of ${place}.`,
    details: [...accounts.map(account => `${account.name}: ${sentence(account.verdict.summary)}`), 'Choose an account at the top to work on it.'],
    items: verdict.items, more: verdict.more, show: null }
}

/** Nothing here can block: nothing is listed yet (with what is still to fill), the listing is ended, or there is no place at all. */
function absentVerdict(rows: readonly VerdictRow[], place: string | null): Pick<ReadinessVerdict, 'summary' | 'headline' | 'details'> {
  if (!place) return { summary: 'Not set up', headline: 'The shared product is not set up.', details: notes(rows) }
  if (!rows.some(row => row.standing === 'notListed')) {
    return rows.some(row => row.standing === 'ended')
      ? { summary: 'Ended', headline: `The listing on ${place} is ended.`, details: notes(rows.filter(row => row.standing === 'ended')) }
      : { summary: 'Not set up', headline: `${place} is not set up.`, details: notes(rows) }
  }
  const entries = rows.filter(row => row.standing === 'notListed').flatMap(entriesOf)
  const setup = entries.filter(isSetup)
  const setupFields = new Set(setup.map(entry => entry.field))
  const toFill = [...new Set(entries.filter(entry => isEmpty(entry) && !setupFields.has(entry.field)).map(entry => entry.label))]
  return { summary: 'Not listed yet', headline: `Not listed on ${place} yet.`,
    details: [...new Set(setup.map(entry => sentence(entry.reason))), ...(toFill.length ? [`Still to fill: ${list(toFill, TO_FILL)}.`] : setup.length ? [] : ['No required field is empty.'])] }
}
