import { formatBareMoney, formatLegalMoney } from '../i18n/format'
import type { Locale } from '../i18n/locales'
import { decimalSumOf, type Unclear } from '../prices-sheet/decimal-sum'

/**
 * s4 (Owner round 2026-12-17, N28 · N29 · N30) — THE RETURNS SHEET's model, both doors (the customer's Returns & claims, the office's
 * Returns): what the sheet draws (`SheetRead`, made from either door's read by ./api.ts), its bands and columns, its rows, Same?, the
 * totals, what may change in words, and the acts a cell may do (`ReturnsActs`, carried out by ./use-returns-grid.ts). Pure: no
 * fetch, no React.
 *
 * MONEY: every amount is an INTEGER in minor units, as the server sends it, and is written only by the one money writer
 * (`amountText`, `diffText`), so the eye (N18) hides it. MONEY WALL: without the price right `money` is null on every row, the read's
 * `notEqual` is null and the money band does not exist (`bandsOf`). BRAND WALL: the portal's read holds its own party only; the
 * office's number, names and reasons never reach it.
 */

export type Door = 'portal' | 'office'

export interface Words {
  readonly en: string
  readonly it: string
}
export const say = (words: Words, locale: Locale): string => words[locale] ?? words.en

// ---- what the sheet draws -------------------------------------------------------------------------------------------------------

/** What the customer would like for ONE row; null = "Let us decide"; NOTICE_ONLY = "Only tell us" (no goods come back). */
export const WISHES = ['REPLACE', 'REPAIR', 'CREDIT', 'REMAKE', 'NOTICE_ONLY'] as const
export type Wish = (typeof WISHES)[number]

export interface CodeWords {
  readonly code: string
  readonly words: Words
}

/** Same? as the server works it out: factory − brand, on both doors. */
export type AmountMatch = 'EQUAL' | 'NOT_EQUAL' | 'AGREED' | 'NONE'

export interface RowMoney {
  readonly currency: string | null
  /** What the row's pieces are worth (net); null: not known (a free row). */
  readonly lineValue: number | null
  readonly brand: number | null
  readonly factory: number | null
  readonly match: AmountMatch
  /** Factory − brand; null while a side has no amount. */
  readonly diff: number | null
  readonly agreed: number | null
  readonly aboveValue: boolean
  /** What our credit notes that are out give back for the row (net); null or absent: none is out. */
  readonly credited?: number | null
  readonly creditNote?: string | null
}
/** The credit note gives another sum than the factory's amount: said beside it. Null: it gives the same, or none is out. */
export const creditedApart = (money: Pick<RowMoney, 'factory' | 'credited'>): number | null => (money.factory !== null && (money.credited ?? null) !== null && money.credited !== money.factory ? money.credited! : null)
/** The factory's amount as it is read: the one it named, else what its credit note gave back. */
export const factoryOf = (money: Pick<RowMoney, 'factory' | 'credited'>): number | null => money.factory ?? money.credited ?? null

export interface SheetPhoto {
  readonly id: string
  /** The small picture's presigned address (the pictures read, after the rows); null: not read yet, or no picture of it. */
  readonly url: string | null
  /** The office: whether the customer sees it (always true on the portal). */
  readonly shared: boolean
}

/** Why an act may not be done now, in words; null: it may. A held cell is never greyed silently: hover and focus say this. */
export type Held = Words | null

export interface RowMay {
  /** Item words (a free row), Pieces, Reason, You want. */
  readonly change: Held
  readonly takeOut: Held
  /** Only asked on a taken-out row. */
  readonly putBack: Held
  /** This door's own amount, and taking the other side's. */
  readonly amount: Held
  readonly photos: Held
}

export interface SheetLine {
  readonly id: string
  /** The row's place in its case, 1 to n (never the stored 10, 20, …). */
  readonly place: number
  readonly free: boolean
  readonly item: {
    /** A free row's own words; else what was sold, in words. */
    readonly description: string
    /** "Your order 13" on the portal (the customer's own number), the order's number in the office; null on a free row. */
    readonly order: { readonly id: string; readonly label: Words } | null
    readonly style: string | null
    readonly colourway: string | null
    readonly size: string | null
  }
  readonly pieces: number
  /** Pieces that came back; null on the portal (its read does not say). */
  readonly received: number | null
  readonly reason: CodeWords
  readonly reasonNote: string | null
  readonly wish: { readonly code: Wish | null; readonly words: Words }
  readonly state: Words
  readonly photos: readonly SheetPhoto[]
  /** The product's small picture, the row's picture while it has no photo. */
  readonly productUrl: string | null
  /** The office's decision in words; null before it and on the portal. */
  readonly decision: Words | null
  readonly money: RowMoney | null
  /** Set on a taken-out row (the fold at the foot): never in the rows. */
  readonly removed: { readonly at: string; readonly byYou: boolean; readonly reason: string | null } | null
  readonly may: RowMay
}

export type CaseKind = 'RETURN' | 'COMPLAINT' | 'REPAIR'
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

export interface SheetCase {
  /** `<kind>:<id>`, the grid's row id. */
  readonly key: string
  readonly kind: CaseKind
  readonly id: string
  /** The customer's own number on the portal ("Case #7"), the office's series in the office ("R-2026-0041"). */
  readonly number: string
  readonly yourRef: string | null
  readonly customer: { readonly id: string; readonly name: string; readonly code: string } | null
  /** The office: how the case came. */
  readonly channel: string | null
  /** The customer's wish for the whole case and its message (cases sent before rows had their own). */
  readonly wish: Words | null
  readonly note: string | null
  readonly status: { readonly code: string; readonly words: Words; readonly tone: Tone }
  /** From the status only, never from the amounts. */
  readonly next: { readonly words: Words; readonly yours: boolean } | null
  readonly owner: string | null
  readonly late: boolean
  /** A complaint (portal) or a repair (office): one line of its own that opens its page. */
  readonly readOnly: boolean
  readonly href: string
  /** The version every write of its rows names. */
  readonly version: number
  /** When it was asked (a repair: made): the sheet's order, newest first. */
  readonly opened: string
  readonly lastUpdate: string
  readonly photos: readonly SheetPhoto[]
  /** The case's picture: its own first photo, else its first row's. */
  readonly pictureUrl: string | null
  /** The live rows, in order. */
  readonly lines: readonly SheetLine[]
  /** The rows taken out (never deleted): the fold at the foot, each with its "Put it back". */
  readonly out: readonly SheetLine[]
  readonly may: { readonly addRows: Held; readonly addPhotos: Held; readonly cancel: Held }
}

export const TABS: Readonly<Record<Door, readonly string[]>> = Object.freeze({
  portal: ['ALL', 'OPEN', 'WAITING', 'NOT_EQUAL', 'CLOSED'],
  office: ['ALL', 'OPEN', 'ASKED', 'NOT_EQUAL', 'CLOSED'],
})
export type Tab = 'ALL' | 'OPEN' | 'WAITING' | 'ASKED' | 'NOT_EQUAL' | 'CLOSED'
export const isTab = (door: Door, value: string | null | undefined): value is Tab => value != null && TABS[door].includes(value)

export interface SheetRead {
  readonly door: Door
  readonly tab: Tab
  /** "Amounts differ" is in the list only with the price right. */
  readonly tabs: ReadonlyArray<{ readonly id: Tab; readonly count: number }>
  readonly cases: readonly SheetCase[]
  readonly truncated: boolean
  readonly seesPrices: boolean
  /** Why this person may not ask a new return now; null: it may. */
  readonly mayRequest: Held
  readonly asOf: string
}

// ---- bands and columns ------------------------------------------------------------------------------------------------------------

export type ColumnId = 'case' | 'customer' | 'item' | 'pieces' | 'reason' | 'wish' | 'photos' | 'status' | 'next' | 'received' | 'decision' | 'owner' | 'brand' | 'same' | 'factory'
export type BandId = 'case' | 'customer' | 'what' | 'photos' | 'where' | 'office' | 'money'

export interface Band {
  readonly id: BandId
  readonly tone: string
  readonly columns: readonly ColumnId[]
  readonly pinned?: 'left'
}

/** The bands of each door, in order. Without the price right the money band does not exist at all. The acts column is no band: the
 * design system's actionsColumn after them, pinned right. The view pins the money band beside it where there is room (the approved design). */
export function bandsOf(door: Door, seesPrices: boolean): Band[] {
  return [
    { id: 'case', tone: 'slate', columns: ['case'], pinned: 'left' },
    ...(door === 'office' ? [{ id: 'customer', tone: 'slate', columns: ['customer'] } as const] : []),
    { id: 'what', tone: 'blue', columns: ['item', 'pieces', 'reason', 'wish'] },
    { id: 'photos', tone: 'violet', columns: ['photos'] },
    { id: 'where', tone: 'cyan', columns: ['status', 'next'] },
    ...(door === 'office' ? [{ id: 'office', tone: 'indigo', columns: ['received', 'decision', 'owner'] } as const] : []),
    ...(seesPrices ? [{ id: 'money', tone: 'orange', columns: ['brand', 'same', 'factory'] } as const] : []),
  ]
}

/** The column whose amount this person types, and the other side's (a lock stands before it). */
export const ownColumn = (door: Door): 'brand' | 'factory' => (door === 'portal' ? 'brand' : 'factory')
export const theirColumn = (door: Door): 'brand' | 'factory' => (door === 'portal' ? 'factory' : 'brand')
export const NUMBER_COLUMNS: ReadonlySet<ColumnId> = new Set<ColumnId>(['pieces', 'brand', 'factory'])
/** The columns a person may hide in Customise: the case, the item, the status and the money always stay. */
export const OPTIONAL_COLUMNS: readonly ColumnId[] = ['customer', 'pieces', 'reason', 'wish', 'photos', 'next', 'received', 'decision', 'owner']

// ---- rows -------------------------------------------------------------------------------------------------------------------------

export type SheetRow =
  | { readonly key: string; readonly kind: 'P'; readonly item: SheetCase; readonly line: null }
  | { readonly key: string; readonly kind: 'C'; readonly item: SheetCase; readonly line: SheetLine }
  | { readonly key: 'totals'; readonly kind: 'T'; readonly item: null; readonly line: null }

export const TOTALS_ROW: SheetRow = Object.freeze({ key: 'totals', kind: 'T', item: null, line: null })
export const lineKey = (item: Pick<SheetCase, 'key'>, line: Pick<SheetLine, 'id'>): string => `${item.key}/${line.id}`

/** Each case (P) and, unless the person shut it, its rows (C) right under it; the read's order. */
export const rowsOf = (cases: readonly SheetCase[], shut: ReadonlySet<string>): SheetRow[] =>
  cases.flatMap((item): SheetRow[] => [{ key: item.key, kind: 'P', item, line: null }, ...(shut.has(item.key) || item.readOnly ? [] : item.lines.map((line): SheetRow => ({ key: lineKey(item, line), kind: 'C', item, line })))])

/** A row's picture: its main (first) photo, else the product's. */
export const linePicture = (line: Pick<SheetLine, 'photos' | 'productUrl'>): string | null => line.photos[0]?.url ?? line.productUrl

// ---- money: written by the one writer only ------------------------------------------------------------------------------------------

/** "€ 480.00" (a currency not known: the bare number, hidden by the eye too). Minor units in. */
export const amountText = (minor: number, currency: string | null, locale: Locale): string => (currency === null ? formatBareMoney(minor / 100, locale) : formatLegalMoney(minor / 100, currency, locale))

/** Same?'s difference, signed and with no currency mark: "+15.00" / "−40.00" (factory − brand, both doors). */
export const diffText = (diff: number, locale: Locale): string => `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${formatBareMoney(Math.abs(diff) / 100, locale)}`

export type Same =
  | { readonly kind: 'same' }
  | { readonly kind: 'agreed' }
  | { readonly kind: 'differs'; readonly diff: number; readonly rows: number; readonly of: number }
  | { readonly kind: 'noBrand' }
  | { readonly kind: 'noFactory' }
  | { readonly kind: 'none' }

export function sameOf(money: RowMoney | null): Same {
  if (money === null) return { kind: 'none' }
  if (money.match === 'EQUAL') return { kind: 'same' }
  if (money.match === 'AGREED') return { kind: 'agreed' }
  if (money.match === 'NOT_EQUAL') return { kind: 'differs', diff: money.diff ?? 0, rows: 1, of: 1 }
  // The credit note is out and the factory named no amount before: what was asked stands beside what the note gives.
  const credited = money.credited ?? null
  if (money.factory === null && credited !== null) return money.brand === null ? { kind: 'none' } : money.brand === credited ? { kind: 'same' } : { kind: 'differs', diff: credited - money.brand, rows: 1, of: 1 }
  if (money.brand === null && money.factory === null) return { kind: 'none' }
  return { kind: money.brand === null ? 'noBrand' : 'noFactory' }
}

/** Same? of many rows (a case, the totals): "≠" with the differing rows' difference; agreed only when every compared row is. */
export function sameOfRows(lines: readonly Pick<SheetLine, 'money'>[]): Same {
  const compared = lines.map((line) => sameOf(line.money)).filter((same) => same.kind === 'same' || same.kind === 'agreed' || same.kind === 'differs')
  if (compared.length === 0) return { kind: 'none' }
  const differ = compared.flatMap((same) => (same.kind === 'differs' ? [same.diff] : []))
  if (differ.length > 0) return { kind: 'differs', diff: differ.reduce((total, diff) => total + diff, 0), rows: differ.length, of: compared.length }
  return compared.every((same) => same.kind === 'agreed') ? { kind: 'agreed' } : { kind: 'same' }
}

export interface MoneySum {
  readonly currency: string | null
  readonly brand: number | null
  readonly factory: number | null
}

/** The two amount sums of some rows; null when none has an amount or the rows are in different currencies (never added up). */
export function sumOf(lines: readonly Pick<SheetLine, 'money'>[]): MoneySum | null {
  const held = lines.flatMap((line) => (line.money !== null && (line.money.brand !== null || factoryOf(line.money) !== null) ? [line.money] : []))
  if (held.length === 0 || new Set(held.map((money) => money.currency)).size > 1) return null
  const add = (values: readonly (number | null)[]): number | null => {
    const given = values.filter((value): value is number => value !== null)
    return given.length === 0 ? null : given.reduce((total, value) => total + value, 0)
  }
  return { currency: held[0]!.currency, brand: add(held.map((money) => money.brand)), factory: add(held.map(factoryOf)) }
}

export const piecesOf = (lines: readonly Pick<SheetLine, 'pieces'>[]): number => lines.reduce((total, line) => total + line.pieces, 0)

/** The one ✓ beside the amounts: take the other side's amount. Only while the two differ, or this side has none yet. */
export function takeOf(door: Door, line: Pick<SheetLine, 'money' | 'may'>): number | null {
  const money = line.money
  if (money === null || line.may.amount !== null || money.match === 'AGREED' || money.match === 'EQUAL') return null
  return door === 'portal' ? money.factory : money.brand
}

// ---- the acts a cell may do ---------------------------------------------------------------------------------------------------------

export interface RowAt {
  readonly caseId: string
  readonly lineId: string
}

/** Whose photos: a row's, or the whole case's (`lineId` null). */
export interface PhotosAt {
  readonly caseId: string
  readonly lineId: string | null
}
/** A photo as its window lists it: its name, who removed it and when, and why it may not be removed (a removed one: put back) now. */
export interface ListedPhoto {
  readonly id: string
  readonly name: string
  readonly contentType: string
  readonly sizeBytes: number
  /** The office: whether the customer sees it. */
  readonly shared: boolean
  /** The small picture's presigned address; null: no picture of it. */
  readonly url: string | null
  readonly removed: { readonly at: string; readonly by: { readonly side: 'CUSTOMER' | 'FACTORY'; readonly name: string } } | null
  readonly held: Held
  /** The office: whose photo it is, who sent it, and when. */
  readonly from?: { readonly side: 'CUSTOMER' | 'FACTORY'; readonly name: string; readonly at: string; /** Added here before the goods came. */ readonly beforeGoods?: boolean | undefined } | undefined
}
/** A photo that went up: `waits`: it is checked for viruses first and shows after that. */
export type PhotoAdded = { readonly ok: true; readonly id: string; readonly waits: boolean } | { readonly ok: false; readonly words: Words }

/** Where a photo goes among its row's: to the front (the main one), or one place. */
export type PhotoMove = 'main' | 'earlier' | 'later'
/** The photos' ids once `id` moved; null: nothing moves (it is there already, or it is not among them). */
export function movedPhoto(ids: readonly string[], id: string, move: PhotoMove): string[] | null {
  const at = ids.indexOf(id)
  const to = move === 'main' ? 0 : move === 'earlier' ? at - 1 : at + 1
  if (at < 0 || to === at || to < 0 || to >= ids.length) return null
  const rest = ids.filter((entry) => entry !== id)
  return [...rest.slice(0, to), id, ...rest.slice(to)]
}

/** One typed cell = ONE write of one row. */
export interface RowChange {
  readonly pieces?: number
  readonly reason?: { readonly code: string; readonly note: string | null }
  /** A free row's words. */
  readonly words?: string
  readonly wish?: Wish | null
}

/** Done (with the server's warnings, never a refusal), or refused in words; the typed value stays in the cell on a refusal. */
export type ActAnswer = { readonly ok: true; readonly warnings: readonly Words[] } | { readonly ok: false; readonly words: Words }

/** One amount of a row's history: by whom as a SIDE; a person's name only in the office and only of its own side. */
export interface AmountStep {
  readonly id: string
  readonly side: 'BRAND' | 'FACTORY'
  readonly person: string | null
  readonly amount: number
  readonly currency: string
  readonly at: string
  readonly takesTheOther: boolean
  readonly inForce: boolean
  readonly withdrawnAt: string | null
  readonly withdrawnWords: Words | null
  readonly note: string | null
}

/** A reason of the return list, for the Reason cell's picker. */
export interface ReasonOption extends CodeWords {
  /** The reason needs a note ("say what is wrong"). */
  readonly needsNote: boolean
}

export interface ReturnsActs {
  readonly changeRow: (at: RowAt, change: RowChange) => Promise<ActAnswer>
  readonly takeOut: (at: RowAt, reason: string | null) => Promise<ActAnswer>
  readonly putBack: (at: RowAt) => Promise<ActAnswer>
  /** This side's own amount in minor units; null takes it away. */
  readonly setAmount: (at: RowAt, amount: number | null) => Promise<ActAnswer>
  /** Take the other side's amount as read (`seen`); the office says why (3 to 500), the portal needs no words. */
  readonly takeTheirs: (at: RowAt, seen: number, why: string | null) => Promise<ActAnswer>
  readonly takeBack: (at: RowAt, why: string | null) => Promise<ActAnswer>
  /** The photos in a new order, each once; the first is the main one (the row's picture on both doors). */
  readonly orderPhotos: (at: PhotosAt, ids: readonly string[]) => Promise<ActAnswer>
  /** A photo full size: its address, for a minute; null: it does not open now. */
  readonly openPhoto: (id: string) => Promise<string | null>
  /** The photos with their names, the live ones in their order, then the removed ones; null: they cannot be read now. */
  readonly photoList: (at: PhotosAt) => Promise<readonly ListedPhoto[] | null>
  readonly addPhoto: (at: PhotosAt, file: File) => Promise<PhotoAdded>
  /** Removed, or put back: a photo is never deleted. */
  readonly changePhoto: (at: PhotosAt, id: string, act: 'remove' | 'put-back') => Promise<ActAnswer>
  /** A photo's address to save it from, for a minute; null: not now. */
  readonly savePhoto: (id: string) => Promise<string | null>
  readonly history: (at: RowAt) => Promise<readonly AmountStep[] | null>
  readonly reasons: () => Promise<readonly ReasonOption[]>
}

/** The office's reason for taking the brand's amount, or taking that back. */
export const WHY_MIN = 3
export const WHY_MAX = 500
/** The largest amount, minor units (the server's AMOUNT_LIMITS.amount). */
export const AMOUNT_MAX = 999_999_999

export type AmountTyped = { readonly kind: 'empty' } | { readonly kind: 'bad' } | { readonly kind: 'big' } | Unclear | { readonly kind: 'value'; readonly minor: number }

/** A typed amount (a number, or a sum like `=40+15`), as the Prices sheet reads one: empty takes it away; below 0 or not a number is "bad"; "1.200" is "unclear". */
export function amountTyped(text: string): AmountTyped {
  const sum = decimalSumOf(text)
  if (sum.kind !== 'value') return sum
  const minor = Math.round(Number(sum.value) * 100)
  if (!Number.isSafeInteger(minor) || minor < 0) return { kind: 'bad' }
  return minor > AMOUNT_MAX ? { kind: 'big' } : { kind: 'value', minor }
}

/** An amount as the editor opens it ("480.00"), read back by `amountTyped`. */
export const amountDraft = (minor: number | null): string => (minor === null ? '' : `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, '0')}`)
