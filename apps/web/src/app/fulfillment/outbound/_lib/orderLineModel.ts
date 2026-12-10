/**
 * Outbound v2 — the words of an order line (P1-wave1 §1b, OrderLine). Pure: Node tests import it.
 *
 * Two forms (lead ruling 2026-12-10: each screen matches ITS board):
 *   'list'  (default; O18–O23, O33)  title = the first title;            sub = "SKU · variant · × qty · +n more"
 *   'queue' (O02 family)             title = the first title + " +n more"; sub = "SKU × qty · variant"
 *
 *   orderLineWords(lines, form)   the cell's words; lineSub(line, form) one line's sub; lineRest(line, form) the part after the SKU
 */

export type OrderLineForm = 'list' | 'queue'

export interface OrderLineItem {
  sku: string
  /** The product's title; missing → the SKU stands in. */
  title?: string | null
  variant?: string | null
  qty: number
  image?: string | null
}

export interface OrderLineWords {
  /** The first line's title (queue form: + " +n more" when the order has more lines). '—' for no line. */
  title: string
  /** The first line's title alone (for a `title` attribute). */
  firstTitle: string
  /** The first line's sub-line in the form's words (list: with " · +n more"); '' for no line. */
  sub: string
  /** Lines after the first. */
  more: number
  /** The first line's picture, or null. */
  image: string | null
}

/** list: "GALE-M · Black / M · × 2"; queue: "GALE-M × 2 · Black / M" (no variant → "GALE-M · × 2" / "GALE-M × 2"). */
export function lineSub(line: OrderLineItem, form: OrderLineForm = 'list'): string {
  return form === 'list' ? `${line.sku}${lineRest(line, form)}` : `${line.sku} ${lineRest(line, form)}`
}

/**
 * What follows the SKU (the screen draws the SKU in its own mono span): list " · Black / M · × 2" (the board's span
 * starts with its own " · "), queue "× 2 · Black / M".
 */
export function lineRest(line: OrderLineItem, form: OrderLineForm = 'list'): string {
  const variant = line.variant?.trim() || null
  if (form === 'list') return [ '', variant, `× ${line.qty}`].filter((p) => p !== null).join(' · ')
  return [`× ${line.qty}`, variant].filter(Boolean).join(' · ')
}

/** The title a line shows: its title, else its SKU. */
export function lineTitle(line: OrderLineItem): string {
  return line.title?.trim() || line.sku
}

/** " · +2 more" at the end of a list sub-line. */
export function moreWords(more: number): string {
  return more > 0 ? ` · +${more} more` : ''
}

export function orderLineWords(lines: readonly OrderLineItem[], form: OrderLineForm = 'list'): OrderLineWords {
  const first = lines[0]
  if (!first) return { title: '—', firstTitle: '—', sub: '', more: 0, image: null }
  const more = lines.length - 1
  const firstTitle = lineTitle(first)
  return {
    title: form === 'queue' && more > 0 ? `${firstTitle} +${more} more` : firstTitle,
    firstTitle,
    sub: form === 'list' ? `${lineSub(first, form)}${moreWords(more)}` : lineSub(first, form),
    more,
    image: first.image ?? null,
  }
}
