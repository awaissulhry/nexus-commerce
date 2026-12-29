/**
 * What a yes to goods held for credit covers, pure. The yes names the pieces that stood there when it was said: so many of a size of an order line.
 * A piece that is not on that list, or more of a size than the list has, needs a new yes; fewer, or the same again, do not. And whoever put pieces
 * there that no yes covers stands on the asking side: never says the yes to them.
 */

/** Pieces by order line and size (`pieceKeyOf`). */
export type Pieces = Readonly<Record<string, number>>

export interface Covers {
  /** The yes that stands: who said it (null: not known any more) and the check that wrote it down. */
  readonly yes: { readonly by: string | null; readonly checkId: string | null } | null
  /** The pieces it covers; empty without one. */
  readonly pieces: Pieces
  /** Who put pieces there that no yes covers, or asked about them, the newest last. */
  readonly since: readonly string[]
  /** Who put the covered ones there: on the asking side again when the yes ends. */
  readonly before: readonly string[]
  /** When pieces were last put there that no yes covers (ISO); null: not known, or none. */
  readonly putAt: string | null
  /** What its package was waiting for when the yes was said, and did not come yet: these go along, each once. */
  readonly waits: Pieces
  /** The question that somebody answered with no before these pieces came here from another shipment: the no comes along. */
  readonly no: string | null
}

export const NOTHING_COVERED: Covers = Object.freeze({ yes: null, pieces: {}, since: [], before: [], putAt: null, waits: {}, no: null })

export const pieceKeyOf = (line: { readonly salesOrderLineId: string; readonly size: string }): string => `${line.salesOrderLineId}|${line.size}`

export function piecesOf(lines: Iterable<{ readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }>): Pieces {
  const out: Record<string, number> = {}
  for (const line of lines) if (line.quantity > 0) out[pieceKeyOf(line)] = (out[pieceKeyOf(line)] ?? 0) + line.quantity
  return out
}

export const countOf = (pieces: Pieces): number => Object.values(pieces).reduce((sum, quantity) => sum + quantity, 0)

const each = (pieces: Pieces, of: (quantity: number, key: string) => number): Pieces =>
  Object.fromEntries(Object.entries(pieces).flatMap(([key, quantity]) => (of(quantity, key) > 0 ? [[key, of(quantity, key)] as const] : [])))

export const plus = (a: Pieces, b: Pieces): Pieces => each({ ...b, ...a }, (_, key) => (a[key] ?? 0) + (b[key] ?? 0))
/** Never below nothing. */
export const minus = (a: Pieces, b: Pieces): Pieces => each(a, (quantity, key) => quantity - (b[key] ?? 0))

/** The people of both, each once, the newest last. */
export const people = (...lists: readonly (readonly (string | null)[])[]): string[] => {
  const all = lists.flat().filter((id): id is string => id !== null)
  return all.filter((id, index) => all.lastIndexOf(id) === index)
}

/** The pieces that stand there now and that the yes does not cover; without a yes there is nothing to count. */
export const newPieces = (now: Pieces, covers: Covers): Pieces => (covers.yes ? minus(now, covers.pieces) : {})

/**
 * How pieces come onto it. HAND: a person puts them there. WAITED: the app does, for a package that waits for them. SAME: the same goods in the place of
 * covered ones that just came off (`takenOff` says how many). SWAP: in the place of ones that no yes covered: nothing new where no yes is, new to one.
 */
export type Comes = 'HAND' | 'WAITED' | 'SAME' | 'SWAP'

/** Pieces put on it, by `by`. What the package was waiting for when the yes was said goes along, each once; the rest is new to the yes. */
export function putOn(covers: Covers, added: Pieces, by: readonly (string | null)[], at: string, comes: Comes = 'HAND', /** The no that stood on them where they came from. */ no: string | null = null): Covers {
  if (countOf(added) === 0 || (!covers.yes && comes !== 'HAND')) return covers
  if (comes === 'SAME') return { ...covers, pieces: plus(covers.pieces, added) }
  const along = covers.yes ? each(added, (quantity, key) => Math.min(quantity, covers.waits[key] ?? 0)) : {}
  const next = countOf(along) === 0 ? covers : { ...covers, pieces: plus(covers.pieces, along), waits: minus(covers.waits, along) }
  return countOf(minus(added, along)) === 0 ? next : { ...next, since: people(next.since, by), putAt: at, no: no ?? next.no }
}

/** What went along on another shipment of the package is waited for no more. */
export const waitedElsewhere = (covers: Covers, came: Pieces): Covers => (countOf(covers.waits) === countOf(minus(covers.waits, came)) ? covers : { ...covers, waits: minus(covers.waits, came) })

/**
 * Pieces taken off it, `now` what is left. `forget`: they left the list too (the package does not send them any more), the ones no yes covered first:
 * what of the list is left behind is `covers.pieces` less the answer's.
 */
export function takenOff(covers: Covers, now: Pieces, removed: Pieces, forget = false): Covers {
  if (!covers.yes) return covers
  const next = forget ? { ...covers, pieces: each(covers.pieces, (quantity, key) => (removed[key] ? Math.min(quantity, now[key] ?? 0) : quantity)) } : covers
  // Nothing is left that the yes does not cover: whoever had put it there asks for nothing any more.
  return countOf(newPieces(now, next)) === 0 && next.since.length > 0 ? { ...next, since: [], putAt: null } : next
}

/** `waits`: what its package was waiting for then. */
export const saidYes = (covers: Covers, now: Pieces, yes: NonNullable<Covers['yes']>, waits: Pieces = {}): Covers => ({ yes, pieces: now, since: [], before: people(covers.before, covers.since), putAt: null, waits, no: null })

/** The yes is past (taken back, or the credit let the goods go by itself): everybody who put something there asks again. */
export const yesEnds = (covers: Covers, at: string): Covers => ({ yes: null, pieces: {}, since: people(covers.before, covers.since), before: [], putAt: covers.putAt ?? at, waits: {}, no: null })

/**
 * Pieces leave for another shipment, `stays` what is left here: the yes stays with the pieces that stay as far as it reaches, and the rest of it goes
 * along. So no piece is covered twice, and none that was new becomes an old one.
 */
export function goesAlong(from: Covers, stays: Pieces, goes: Pieces): { readonly from: Covers; readonly covered: Pieces } {
  if (!from.yes) return { from, covered: {} }
  const kept = each(from.pieces, (quantity, key) => (goes[key] ? Math.min(quantity, stays[key] ?? 0) : quantity))
  const covered = each(goes, (quantity, key) => Math.min(quantity, (from.pieces[key] ?? 0) - (kept[key] ?? 0)))
  const next = { ...from, pieces: kept }
  return { from: countOf(newPieces(stays, next)) === 0 ? { ...next, since: [], putAt: null } : next, covered }
}

/** A new shipment made of pieces of another: `covered` of them under its yes. `from`: as it stood before they left. */
export function splitOff(from: Covers, goes: Pieces, covered: Pieces): Covers {
  if (!from.yes) return from
  const waits = countOf(minus(goes, covered)) > 0
  return { yes: from.yes, pieces: covered, since: waits ? from.since : [], before: from.before, putAt: waits ? from.putAt : null, waits: from.waits, no: waits ? from.no : null }
}

/** Pieces of `from` (as it stood before they left) put onto a shipment by `by`, `covered` of them under a yes of their own. */
export function joined(onto: Covers, from: Covers, goes: Pieces, covered: Pieces, by: string | null, at: string): Covers {
  if (onto.yes && countOf(minus(goes, covered)) === 0) return { ...onto, pieces: plus(onto.pieces, covered), before: people(from.before, onto.before) }
  // A yes of their own counts only beside another one: what waits, waits as a whole.
  const pieces = onto.yes ? plus(onto.pieces, covered) : onto.pieces
  return { ...onto, pieces, since: people(from.before, from.since, onto.since, [by]), putAt: at, no: from.no ?? onto.no }
}

/** The state as it is written down, and read back; anything else is nothing. */
export function coversFrom(value: unknown): Covers | null {
  if (!value || typeof value !== 'object') return null
  const row = value as { yes?: unknown; pieces?: unknown; since?: unknown; before?: unknown; putAt?: unknown; waits?: unknown; no?: unknown }
  const list = (entry: unknown): string[] => (Array.isArray(entry) ? entry.filter((id): id is string => typeof id === 'string') : [])
  const yes = row.yes && typeof row.yes === 'object' ? (row.yes as { by?: unknown; checkId?: unknown }) : null
  const counts = (entry: unknown): Pieces => (entry && typeof entry === 'object' ? Object.fromEntries(Object.entries(entry).filter((pair): pair is [string, number] => typeof pair[1] === 'number' && pair[1] > 0)) : {})
  return {
    yes: yes ? { by: typeof yes.by === 'string' ? yes.by : null, checkId: typeof yes.checkId === 'string' ? yes.checkId : null } : null,
    pieces: counts(row.pieces),
    since: list(row.since),
    before: list(row.before),
    putAt: typeof row.putAt === 'string' ? row.putAt : null,
    waits: counts(row.waits),
    no: typeof row.no === 'string' ? row.no : null,
  }
}

/** What a page showed, in short: the press sends it back, so that a yes never covers pieces nobody saw. */
export const seenOf = (pieces: Pieces): string => Object.entries(pieces).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, quantity]) => `${key}=${quantity}`).join(';')
