/**
 * Returns › Scan in — the decisions of the station without the screen: what a key means, what a scan means while a parcel lies on the
 * table, and what "Done" sends. Pure; `stationModel.vitest.test.ts` pins them.
 */
import { GRADES, placeOf, type CheckId, type CheckRequest, type FindAnswer, type GradeEffect, type GradeId, type OddId, type PlaceId, type ReturnPiece, type ReturnRow, type StationView } from '@nexus/shared/returns'

// ── Keys ────────────────────────────────────────────────────────────

/** Two keys of a scanner are never further apart; two keys of a person never nearer. */
export const BURST_MS = 60
/** So long after a key a person can still be typing the same number. */
const TYPING_MS = 1_200
export interface KeyRun { /** The digits that were taken as grades and may have been the start of a number. */ text: string; at: number; /** A letter came after them: the next key says who types. */ asks: boolean }
export const NO_RUN: KeyRun = { text: '', at: 0, asks: false }
export type KeyMeans =
  /** Leave the key alone. */
  | { do: 'pass'; run: KeyRun }
  /** A grade, unless the next key comes as fast as a scanner's. */
  | { do: 'grade'; grade: GradeId; run: KeyRun }
  /** A scanner: its first digit looked like a grade. Both letters go into the scan field. */
  | { do: 'type'; text: string; run: KeyRun }

/**
 * 1 to 5 pick the grade while the scan field is empty. A scanner types too, and its number can start with 4: when the next key comes as
 * fast as a scanner's, that digit was a number. A person who types a number by hand is slower: `readNext` sees it one key later.
 */
export function readKey(key: string, at: number, run: KeyRun): KeyMeans {
  const gap = at - run.at
  const grade = GRADES.find((g) => String(g.key) === key)
  // Only the key right before it belongs to the scanner: a grade that a person pressed a second ago stays a grade.
  if (run.text && gap < BURST_MS && key.length === 1) return { do: 'type', text: run.text.slice(-1) + key, run: NO_RUN }
  if (grade) return { do: 'grade', grade: grade.id, run: { text: gap < TYPING_MS ? run.text + key : key, at, asks: false } }
  if (key.length !== 1) return { do: 'pass', run }
  return { do: 'pass', run: run.text && gap < TYPING_MS ? { ...run, at, asks: true } : NO_RUN }
}
/** The key after such a letter, with that letter in the field: slow = a person types a number, and the digits before it (taken as grades) belong in front. */
export const readNext = (at: number, run: KeyRun): string | null => (run.asks && at - run.at >= BURST_MS && at - run.at < TYPING_MS ? run.text : null)

// ── What a scan means ───────────────────────────────────────────────

const plain = (code: string) => code.trim().replace(/^\][A-Za-z]\d/, '').replace(/^#/, '').toLowerCase()
/** The bar code or the SKU of a piece of this return: it is the right item. A 12-digit UPC is the EAN with a 0 before it. */
export function pieceOf(code: string, pieces: readonly ReturnPiece[]): ReturnPiece | null {
  const c = plain(code), digits = c.replace(/\s/g, '')
  return pieces.find((p) => p.sku.toLowerCase() === c || (!!p.ean && (p.ean === digits || p.ean === `0${digits}` || `0${p.ean}` === digits))) ?? null
}
export type ScanMeans =
  | { kind: 'open'; row: ReturnRow }
  | { kind: 'finished'; row: ReturnRow }
  | { kind: 'choose'; answer: FindAnswer }
  /** Another product of ours lies in the box. */
  | { kind: 'other'; odd: Extract<OddId, 'OTHER_SIZE' | 'OTHER_PRODUCT'>; product: NonNullable<FindAnswer['product']> }
  | { kind: 'unknown'; answer: FindAnswer }
const family = (name: string) => name.trim().toLowerCase()
/** What the server found for a code that is not a piece of the return on the table (`current`). */
export function readScan(answer: FindAnswer, current: ReturnRow | null): ScanMeans {
  const open = answer.returns.filter((row) => row.step !== 'done' && row.step !== 'amazon')
  // A product scanned while a parcel lies open: the wrong thing is in the box. A number leads to its own return.
  if (current && answer.product) {
    const same = current.pieces.some((p) => family(p.name) === family(answer.product!.name) && (p.colour ?? '') === (answer.product!.colour ?? ''))
    return { kind: 'other', odd: same ? 'OTHER_SIZE' : 'OTHER_PRODUCT', product: answer.product }
  }
  if (open.length === 1 && !answer.product) return { kind: 'open', row: open[0] }
  // The product is known, the parcel is not: the name on the parcel decides, a person looks.
  if (open.length === 1 && answer.product && !answer.orders.length) return { kind: 'open', row: open[0] }
  if (open.length > 0) return { kind: 'choose', answer }
  if (answer.returns.length === 1 && !answer.orders.some((o) => !o.held)) return { kind: 'finished', row: answer.returns[0] }
  return answer.returns.length || answer.orders.length || answer.product ? { kind: 'choose', answer } : { kind: 'unknown', answer }
}

// ── The pieces, their answers and what Done sends ───────────────────

/** One look at one thing: a line of the return, or one piece of it when they are not the same. */
export interface Unit { key: string; itemId: string; count: number }
export interface Given { grade: GradeId | null; place: PlaceId | null; odd: OddId | null; found: { id: string; name: string; image: string | null } | null; note: string; checks: CheckId[]; why: string }
export const NOTHING_GIVEN: Given = { grade: null, place: null, odd: null, found: null, note: '', checks: [], why: '' }

export const unitsOf = (pieces: readonly ReturnPiece[]): Unit[] => pieces.map((p) => ({ key: p.id, itemId: p.id, count: p.quantity }))
/** "One by one": the line becomes as many looks as it has pieces. */
export const splitUnit = (units: readonly Unit[], key: string): Unit[] => units.flatMap((u) => (u.key === key && u.count > 1 ? Array.from({ length: u.count }, (_, i) => ({ key: `${u.itemId}#${i + 1}`, itemId: u.itemId, count: 1 })) : [u]))
export const joinUnit = (units: readonly Unit[], itemId: string): Unit[] => {
  const own = units.filter((u) => u.itemId === itemId)
  return units.flatMap((u) => (u.itemId !== itemId ? [u] : u === own[0] ? [{ key: itemId, itemId, count: own.reduce((n, x) => n + x.count, 0) }] : []))
}
/** The place of a grade: what the person picked, else what Rules says. */
export const placeFor = (given: Pick<Given, 'grade' | 'place'>, grades: readonly GradeEffect[]): PlaceId | null => given.place ?? grades.find((g) => g.grade === given.grade)?.place ?? null
/** Why this look is not finished; null = it is. */
export function missing(given: Given | undefined, grades: readonly GradeEffect[]): string | null {
  if (!given || (!given.grade && !given.odd)) return 'Pick a grade first: press 1 to 5.'
  if (!given.odd && placeFor(given, grades) === 'SCRAP' && !given.why.trim()) return 'Write why it is thrown away.'
  return null
}
/** A worn piece without a photo: the proof for a claim is missing. The page asks once; it is no must. */
export const noPhotoYet = (units: readonly Unit[], given: Readonly<Record<string, Given>>, view: Pick<StationView, 'grades'>, photos: Readonly<Record<string, readonly string[]>>): boolean =>
  units.some((u) => { const g = given[u.key]; return !!g && !g.odd && !!view.grades.find((one) => one.grade === g.grade)?.photoNeeded && !photos[u.itemId]?.length })
/** One grade for all of them, and nothing wrong in the box: the amount on the button is the amount for this return. */
export function oneGrade(given: ReadonlyArray<Given | undefined>): GradeId | null {
  const first = given[0]?.grade ?? null
  return first && given.every((g) => g && !g.odd && g.grade === first) ? first : null
}
export type PayChoice = 'yes' | 'later' | null
/** Does "Done" pay? Only with a press on "Yes, pay it" or where Rules says "by itself", for one grade, and when nothing holds it. */
export function paysNow(view: StationView, given: ReadonlyArray<Given | undefined>, pay: PayChoice): GradeEffect | null {
  if (view.pay.mode !== 'NOW' || view.pay.held || pay !== 'yes') return null
  const grade = oneGrade(given)
  const effect = view.grades.find((g) => g.grade === grade)
  return effect?.toPay && effect.toPay.cents > 0 ? effect : null
}
/** Enter ends a check. It pays only where Rules picked "Yes" before (`pay.picked`); a "Yes" of this moment wants the button. */
export const enterMayDo = (view: StationView, given: ReadonlyArray<Given | undefined>, pay: PayChoice): boolean => !paysNow(view, given, pay) || view.pay.picked

export function checkBody(units: readonly Unit[], given: Readonly<Record<string, Given>>, view: StationView, pay: PayChoice, note: boolean): CheckRequest {
  const list = units.map((u) => given[u.key])
  const paid = paysNow(view, list, pay)
  const grade = oneGrade(list)
  const off = view.grades.find((g) => g.grade === grade)?.offPercent
  return {
    pieces: units.map((u) => {
      const g = given[u.key]
      const place = placeFor(g, view.grades)
      return { itemId: u.itemId, pieces: u.count, ...(g.odd ? { odd: g.odd, foundProductId: g.found?.id ?? null } : { grade: g.grade!, ...(place ? { place } : {}) }), note: g.note.trim() || null, checks: g.checks, ...(place === 'SCRAP' && !g.odd ? { scrapReason: g.why.trim() } : {}) }
    }),
    ...(off !== undefined ? { offPercent: off } : {}), ...(paid ? { pay: 'NOW' as const, expect: paid.toPay!.cents } : {}), ...(note ? { sendNote: true } : {}),
  }
}
/** The words on the big button. */
export function doneWords(view: StationView, given: ReadonlyArray<Given | undefined>, pay: PayChoice): string {
  if (given.some((g) => g?.odd)) return pay === 'yes' && view.pay.mode === 'THERE' ? view.odd.done : view.odd.done.replace(/, open .*$/, '')
  const effect = view.grades.find((g) => g.grade === oneGrade(given))
  if (view.pay.mode === 'NOW') return paysNow(view, given, pay) ? effect!.done : effect?.toPay ? 'Done, pay later' : 'Done'
  if (view.pay.mode === 'THERE') return pay === 'yes' && effect ? effect.done : 'Done'
  return 'Done'
}
/** The line of the goods: the server's own for the place Rules says; plain words for another one. */
export function goodsLine(view: StationView, given: Given, single: boolean): { icon: GradeEffect['happens'][number]['icon']; words: string; sub: string } | null {
  const effect = view.grades.find((g) => g.grade === given.grade)
  if (!effect) return null
  const place = placeFor(given, view.grades)
  const own = view.grades.find((g) => g.place === place)?.happens[0]
  if (single && own) return own
  const p = placeOf(place)
  return p ? { icon: p.id === 'SELLABLE' ? 'stock' : p.id === 'SCRAP' ? 'no_stock' : 'shelf', words: p.id === 'SELLABLE' ? 'Goes into stock' : p.id === 'SCRAP' ? 'Is thrown away' : `Goes to ${p.name.toLowerCase()}`, sub: p.id === 'SELLABLE' ? 'It is for sale again soon' : 'Not in the stock' } : null
}
/** Where a grade may send a piece: only good goods go into the stock that is sold. */
export const placesFor = (grade: GradeId | null): PlaceId[] => (['SELLABLE', 'SECOND_QUALITY', 'REFURBISH', 'QUARANTINE', 'SCRAP'] as const).filter((id) => id !== 'SELLABLE' || grade === 'NEW' || grade === 'LIKE_NEW' || grade === 'GOOD')
