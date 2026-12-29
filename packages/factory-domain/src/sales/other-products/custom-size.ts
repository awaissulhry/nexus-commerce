import type { Words } from '../change-requests/rules'
import { sizeShown } from '../../product/sizes/shown'

/**
 * s2-lines-tabs (session 2 PR 3, the lead's decision of 2026-12-17): a size of the scale that the product does not have in this colour (not in
 * its range, or with no SKU), on a line of an order made by a person who may not change products. Going on never changes the product: the size
 * stays on THAT line only, as a custom size — the line is made in the nearest size the product has, the size asked stays on it in words (its
 * `sizeText`, which the customer reads, and "Size asked: 58" in the note for the floor). Who manages the products goes on as before: the size
 * joins the product's range and its SKU is made (apps/factory-api sales/line-checks/target-overrides).
 *
 * The warning says it first, under its own code: what a person passed is never read as a change of the product. Pure, and of nothing else (every
 * page's "Do it anyway…" window reads it).
 */
export const SIZE_ON_LINE_ONLY = 'SIZE_ON_LINE_ONLY'
/** An order line keeps this many characters of size words. */
export const SIZE_WORDS_MAX = 100
/** A line's note holds this many characters (sales/quotes MAX_TEXT.note). */
const NOTE_MAX = 2000

/** A size asked, and the one its line is made in. */
export interface SizeMadeAs {
  readonly asked: string
  readonly madeAs: string
}

/** The nearest size the product has in this colour, by its place in the scale (two as near: the larger one); null: it has none. */
export function nearestSize(asked: string, offered: readonly string[], scale: readonly string[]): string | null {
  const at = scale.indexOf(asked)
  const places = offered.map((size) => ({ size, place: scale.indexOf(size) })).filter((entry) => entry.place >= 0)
  if (places.length === 0 || at < 0) return offered[0] ?? null
  return places.reduce((best, entry) => {
    const nearer = Math.abs(entry.place - at) - Math.abs(best.place - at)
    return nearer < 0 || (nearer === 0 && entry.place > best.place) ? entry : best
  }).size
}

export interface SizePieces {
  readonly size: string
  readonly quantity: number
}
export interface CustomSizeRow extends SizePieces {
  readonly unitPrice?: string | null | undefined
}
export interface CustomSizes<Row extends CustomSizeRow> {
  readonly sizes: readonly Row[]
  /** The sizes asked, as the line keeps them ("58"; of several sizes each with its pieces: "56 × 2, 58 × 1"). */
  readonly words: string
}

/**
 * A line's sizes with the custom ones made in their nearest size (two that become one size are added). Null: one of them would join a size
 * sold at another price on the same line — that size goes on a line of its own. `more`: the line has more pieces than these (the rest of its
 * sizes follow), so the words say the pieces too.
 */
export function withCustomSizes<Row extends CustomSizeRow>(rows: readonly Row[], made: readonly SizeMadeAs[], more = false): CustomSizes<Row> | null {
  const asOf = new Map(made.map((entry) => [entry.asked, entry.madeAs]))
  const out = new Map<string, Row>()
  for (const row of rows) {
    const size = asOf.get(row.size) ?? row.size
    const seen = out.get(size)
    if (seen && (seen.unitPrice ?? null) !== (row.unitPrice ?? null)) return null
    out.set(size, { ...(seen ?? row), size, quantity: (seen?.quantity ?? 0) + row.quantity })
  }
  const asked = rows.filter((row) => row.quantity > 0)
  return { sizes: [...out.values()], words: (asked.length === 1 && !more ? asked[0]!.size : asked.map((row) => `${sizeShown(row.size)} × ${row.quantity}`).join(', ')).slice(0, SIZE_WORDS_MAX) }
}

// ---- the warning ------------------------------------------------------------------------------------------------------------------

/** What going on does, said first. One sentence for a size outside the range and for one with no SKU: for this person it is the same. */
export function sizeOnLineOnlyWords(code: string, made: readonly SizeMadeAs[]): Words {
  const asked = sizeShown(made.map((entry) => entry.asked).join(', '))
  const pairs = (as: string): string => sizeShown(made.map((entry) => `${entry.asked} ${as} ${entry.madeAs}`).join(', '))
  return made.length === 1
    ? {
        it: `${code} non ha la taglia ${asked} in questo colore. Andando avanti resta solo su questa riga, come taglia speciale (${pairs('si fa come')}, e la riga tiene la taglia chiesta). Le taglie del prodotto non cambiano.`,
        en: `${code} has no size ${asked} in this colour. Going on keeps it on this line only, as a custom size (${pairs('is made as')}, and the line keeps the size asked). The product’s sizes do not change.`,
      }
    : {
        it: `${code} non ha le taglie ${asked} in questo colore. Andando avanti restano solo su questa riga, come taglie speciali (${pairs('si fa come')}, e la riga tiene le taglie chieste). Le taglie del prodotto non cambiano.`,
        en: `${code} has no sizes ${asked} in this colour. Going on keeps them on this line only, as custom sizes (${pairs('is made as')}, and the line keeps the sizes asked). The product’s sizes do not change.`,
      }
}

const SAID = /(\S+) has no sizes? .+? in this colour\. Going on keeps (?:it|them) on this line only, as (?:a custom size|custom sizes) \((.+?), and the line keeps the sizes? asked\)\. The product’s sizes do not change\./g

/** The API says a warning in English (of several lines, one sentence each): the same in the reader's language; null: not this warning. */
export function sizeOnLineOnlyIn(words: string, locale: 'it' | 'en'): string | null {
  const said = [...words.matchAll(SAID)].map((found) => sizeOnLineOnlyWords(found[1]!, found[2]!.split(', ').flatMap((pair) => { const [asked, madeAs] = pair.split(' is made as '); return asked && madeAs ? [{ asked, madeAs }] : [] }))[locale])
  return said.length === 0 ? null : said.join(' ')
}

// ---- the size asked in the note for the floor ------------------------------------------------------------------------------------------

const ASKED = 'Size asked: '
const PARTS = ' · '

/** The line's note with the size asked in it (a note that says one already keeps it: the customer's fuller words); a very long note makes room. */
export function noteWithSizeAsked(note: string | null | undefined, words: string): string {
  const said = note?.trim() ?? ''
  if (sizeAskedIn(said) !== null) return said
  const asked = `${ASKED}${words}`
  return said === '' ? asked : `${said.slice(0, NOTE_MAX - asked.length - PARTS.length)}${PARTS}${asked}`
}
/** The size a note says was asked; null: none. */
export const sizeAskedIn = (note: string | null | undefined): string | null => (note ?? '').split(PARTS).find((part) => part.startsWith(ASKED))?.slice(ASKED.length).trim().slice(0, SIZE_WORDS_MAX) || null
/** The note once the line is made in another size than the one those words were said of. */
export const noteWithoutSizeAsked = (note: string | null): string | null => (note ?? '').split(PARTS).filter((part) => part.trim() !== '' && !part.startsWith(ASKED)).join(PARTS) || null

/**
 * The words of a size stay true of a line while its sizes do (and its pieces, when the words say pieces). `more`: the line had more pieces than
 * its sizes (the rest followed): filling the others in leaves what was said of these true, as long as none of them got fewer pieces.
 */
export function sizeWordsStay(words: string, before: readonly SizePieces[], after: readonly SizePieces[], more = false): boolean {
  const pieces = words.includes(' × ')
  if (more && pieces) return before.every((row) => row.quantity <= after.filter((now) => now.size === row.size).reduce((sum, now) => sum + now.quantity, 0))
  const face = (rows: readonly SizePieces[]): string => JSON.stringify(rows.filter((row) => row.quantity > 0).map((row) => (pieces ? [row.size, row.quantity] : [row.size])).sort())
  return face(before) === face(after)
}
